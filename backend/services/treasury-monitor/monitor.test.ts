import test from "node:test";
import assert from "node:assert/strict";
import { TreasuryMonitor, DEFAULT_CONFIG, Snapshot, Alert, runwayHours } from "./monitor.ts";

const X = 10_000_000n;
function mk() {
  const sent: Alert[] = []; let snap: Snapshot;
  const m = new TreasuryMonitor(DEFAULT_CONFIG, { snapshot: async () => snap }, { send: async (a) => void sent.push(a) });
  return { m, sent, set: (s: Partial<Snapshot> & { at: number }) => (snap = { executors: [{ address: "E1", xlm: 1000n * X }], tokens: [{ token: "USDC", balance: 1n, hourlyOutflow: 0n, emergencyBudget: 100n, breakerPaused: false }], ...s }) };
}
test("breaker trip and >80% outflow alert immediately as CRITICAL", async () => {
  const { m, set } = mk();
  set({ at: 0, tokens: [{ token: "USDC", balance: 1n, hourlyOutflow: 81n, emergencyBudget: 100n, breakerPaused: true }] });
  const a = await m.tick();
  assert.deepEqual(a.map((x) => x.key).sort(), ["breaker:USDC", "outflow:USDC"]);
  assert.ok(a.every((x) => x.severity === "CRITICAL"));
});
test("dedup within cooldown, re-notify after, RESOLVED on recovery", async () => {
  const { m, sent, set } = mk();
  set({ at: 0, executors: [{ address: "E1", xlm: 50n * X }] }); await m.tick();
  set({ at: 30_000, executors: [{ address: "E1", xlm: 50n * X }] }); await m.tick();
  assert.equal(sent.length, 1);
  set({ at: 3600_001, executors: [{ address: "E1", xlm: 50n * X }] }); await m.tick();
  assert.equal(sent.length, 2);
  set({ at: 3700_000 }); await m.tick();
  assert.equal(sent.at(-1)!.severity, "RESOLVED");
});
test("WARN escalates to CRITICAL without waiting for cooldown", async () => {
  const { m, sent, set } = mk();
  set({ at: 0, executors: [{ address: "E1", xlm: 400n * X }] }); await m.tick();
  set({ at: 1000, executors: [{ address: "E1", xlm: 90n * X }] }); await m.tick();
  assert.deepEqual(sent.map((s) => s.severity), ["WARN", "CRITICAL"]);
});
test("runway from rolling burn ignores top-ups", () => {
  const h = [{ at: 0, xlm: 1000n }, { at: 3600_000, xlm: 900n }, { at: 7200_000, xlm: 2000n }, { at: 10800_000, xlm: 1900n }];
  assert.equal(runwayHours(h, 10800_000, 24 * 3600_000, 1900n), 1900 / (200 / 3));
});
