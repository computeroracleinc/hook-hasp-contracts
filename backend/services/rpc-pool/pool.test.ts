import test from "node:test";
import assert from "node:assert/strict";
import { RpcPool, Transport, RpcPoolConfig } from "./pool.ts";

const cfg: RpcPoolConfig = { upstreams: [{ url: "A", weight: 1 }, { url: "B", weight: 1 }], maxLag: 5, timeoutMs: 1000, cacheTtlMs: 5000, cacheMax: 10, errorWindow: 4, maxErrorRate: 0.5, demoteMs: 10_000 };
function mk() {
  let t = 0; const calls: string[] = [];
  const behaviour: Record<string, (m: string) => any> = { A: () => ({ sequence: 100 }), B: () => ({ sequence: 100 }) };
  const tr: Transport = { call: async (u, m) => { calls.push(`${u}:${m}`); const r = behaviour[u](m); if (r instanceof Error) throw r; return r; } };
  return { pool: new RpcPool(cfg, tr, () => t), calls, behaviour, adv: (n: number) => (t += n) };
}
const http = (status: number) => Object.assign(new Error("http"), { status });

test("fails over on 5xx and 429 once", async () => {
  const { pool, behaviour, calls } = mk();
  behaviour.A = () => http(502); behaviour.B = () => "ok";
  assert.equal(await pool.read("getLedgerEntries", { k: 1 }), "ok");
  assert.ok(calls.some((c) => c.startsWith("B:")));
  assert.ok(pool.metrics().find((m) => m.url === "A")!.failovers >= 1);
});
test("lagging node is demoted and recovers", async () => {
  const { pool, behaviour } = mk();
  behaviour.A = () => ({ sequence: 90 }); await pool.probe();
  assert.equal(pool.metrics().find((m) => m.url === "A")!.healthy, false);
  behaviour.A = () => ({ sequence: 100 }); await pool.probe();
  assert.equal(pool.metrics().find((m) => m.url === "A")!.healthy, true);
});
test("caches ledger-scoped reads, never sendTransaction", async () => {
  const { pool, calls, behaviour } = mk(); behaviour.A = behaviour.B = () => "v";
  await pool.read("getLedgerEntries", { k: 1 }, { ledger: 5 }); await pool.read("getLedgerEntries", { k: 1 }, { ledger: 5 });
  assert.equal(calls.length, 1);
  await assert.rejects(pool.read("sendTransaction", {}));
  await pool.send({}); await pool.send({});
  assert.equal(calls.filter((c) => c.endsWith("sendTransaction")).length, 2);
});
test("non-transient errors are not retried", async () => {
  const { pool, behaviour, calls } = mk(); behaviour.A = behaviour.B = () => http(400);
  await assert.rejects(pool.read("simulateTransaction", {}));
  assert.equal(calls.length, 1);
});
