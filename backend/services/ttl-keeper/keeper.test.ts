import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, MemorySpend, TtlKeeper, chunk, type OperatorAlert, type Target } from "./keeper.ts";

const cfg = { ...DEFAULT_CONFIG, minLedgersRemaining: 1000, maxFootprintKeys: 3, maxKeysPerRpc: 4, dailyBudgetStroops: 250n };
const setup = (live: Record<string, number | undefined>) => {
  const rpcCalls: number[] = []; const extended: string[][] = []; const alerts: OperatorAlert[] = [];
  const rpc = { latestLedger: async () => 10_000, getEntries: async (ks: string[]) => { rpcCalls.push(ks.length);
    return ks.filter((k) => live[k] !== undefined).map((k) => ({ key: k, live: true, liveUntilLedgerSeq: live[k] })); } };
  const sub = { estimate: async () => 100n, extend: async (ks: string[]) => { extended.push(ks); return { hash: "h" + extended.length, feeStroops: 100n }; } };
  const spend = new MemorySpend();
  const k = new TtlKeeper(rpc, sub, spend, { alert: async (a) => void alerts.push(a) }, cfg, () => new Date("2026-01-01T00:00:00Z"));
  return { k, rpcCalls, extended, alerts, spend };
};
const T = (keys: string[], critical = false): Target[] => keys.map((key) => ({ key, kind: "persistent", critical }));

test("chunk", () => assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]));
test("batches RPC reads and footprint, renews only expiring, logs hashes", async () => {
  const live: Record<string, number> = {}; const keys = Array.from({ length: 9 }, (_, i) => "k" + i);
  keys.forEach((k, i) => (live[k] = i < 4 ? 10_500 : 90_000)); // 4 expiring
  const s = setup(live); const r = await s.k.run(T(keys), false);
  assert.deepEqual(s.rpcCalls, [4, 4, 1]);
  assert.deepEqual(s.extended.map((b) => b.length), [3, 1]);
  assert.equal(r.renewed.length, 2); assert.equal(s.spend.log[0].hash, "h1");
});
test("daily budget cap defers remaining batches and alerts", async () => {
  const keys = ["a", "b", "c", "d", "e", "f", "g"]; const s = setup(Object.fromEntries(keys.map((k) => [k, 10_100])));
  const r = await s.k.run(T(keys));
  assert.equal(r.renewed.length, 2); assert.equal(r.deferred, 1); // 3+3 keys fit (200 <= 250), third batch 300 > 250
  assert.ok(s.alerts.some((a) => a.reason === "budget_exhausted"));
  const again = await s.k.run(T(keys)); assert.equal(again.renewed.length, 0); // spend persisted for the day
});
test("already archived entries alert and are not extended; critical near-archival alerts", async () => {
  const s = setup({ live1: 10_050, crit: 10_000 + 100_000 - 90_000 + 0 });
  const r = await s.k.run([{ key: "gone", kind: "code" }, { key: "live1", kind: "instance", critical: true }]);
  assert.deepEqual(r.archived, ["gone"]);
  assert.ok(s.alerts.some((a) => a.reason === "archived" && a.severity === "critical"));
  assert.ok(s.alerts.some((a) => a.reason === "near_archival"));
  assert.deepEqual(s.extended, [["live1"]]);
});
test("dry run submits nothing", async () => {
  const s = setup({ a: 10_100 }); const r = await s.k.run(T(["a"]), true);
  assert.equal(s.extended.length, 0); assert.equal(r.dryRun, true);
});
