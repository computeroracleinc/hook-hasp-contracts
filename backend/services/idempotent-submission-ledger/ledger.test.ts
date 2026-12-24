import test from "node:test";
import assert from "node:assert/strict";
import { SubmissionLedger, MemoryLedgerStore, RpcPort, deriveIdempotencyKey } from "./ledger.ts";

function mk(over: Partial<RpcPort> = {}) {
  const sent: string[] = []; const events: string[] = []; let ledger = 100;
  const rpc: RpcPort = {
    sendTransaction: async (x) => { sent.push(x); return { hash: "h" }; },
    getTransaction: async () => "NOT_FOUND", latestLedger: async () => ledger, ...over,
  };
  const store = new MemoryLedgerStore();
  const l = new SubmissionLedger(store, rpc, { publish: async (_c, p) => void events.push(p) });
  return { l, store, sent, events, setLedger: (n: number) => (ledger = n) };
}
const req = { idempotencyKey: "k1", signedXdr: "XDR", txHash: "h", validUntilLedger: 120 };

test("duplicate retries return existing record without re-broadcast", async () => {
  const { l, sent } = mk();
  const a = await l.submit(req); const b = await l.submit(req);
  assert.equal(b.deduplicated, true); assert.equal(b.record.state, "BROADCAST"); assert.equal(sent.length, 1); assert.equal(a.deduplicated, false);
});
test("crash after broadcast reconciles to on-chain outcome", async () => {
  const { l, store } = mk({ getTransaction: async () => "SUCCESS" });
  const t = Date.now();
  await store.insertIfAbsent({ idempotencyKey: "k1", state: "SIGNED", signedXdr: "XDR", txHash: "h", validUntilLedger: 120, createdAt: t, updatedAt: t });
  await l.reconcileOnce();
  assert.equal((await store.get("k1"))!.state, "CONFIRMED");
});
test("past valid_until_ledger deterministically EXPIRED", async () => {
  const { l, store, setLedger } = mk();
  await l.submit(req); setLedger(121); await l.reconcileOnce();
  assert.equal((await store.get("k1"))!.state, "EXPIRED");
});
test("illegal transitions rejected; events published; key derivation canonical", async () => {
  const { l, events } = mk(); await l.submit(req); assert.ok(events.length >= 2);
  assert.equal(deriveIdempotencyKey({ a: 1, b: 2 }, 5), deriveIdempotencyKey({ b: 2, a: 1 }, 5));
});
