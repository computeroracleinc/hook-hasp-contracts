import test from "node:test";
import assert from "node:assert/strict";
import { Watchdog, memoryState, type Alert } from "./watchdog.ts";

const setup = () => {
  let t = 1000; const sent: Alert[] = [];
  const w = new Watchdog({ send: async (a) => void sent.push(a) }, memoryState(), "https://s.invalid", () => t);
  return { w, sent, at: (x: number) => (t = x) };
};
const created = { id: "e1", type: "SignerProposalCreated", account: "CACC", ledger: 5, proposalId: "p1", createdUnix: 1000, etaUnix: 2000 };

test("lifecycle Created -> 50% -> 90% -> Cancelled", async () => {
  const { w, sent, at } = setup();
  await w.handle(created);
  assert.equal(sent[0].kind, "initial"); assert.equal(sent[0].remainingSeconds, 1000);
  assert.match(sent[0].deepLink, /cancel\?proposal=p1/); assert.equal(sent[0].etaIso, new Date(2000_000).toISOString());
  at(1400); await w.tick(); assert.equal(sent.length, 1);
  at(1500); await w.tick(); await w.tick(); assert.deepEqual(sent.map((a) => a.kind), ["initial", "reminder_50"]);
  at(1900); await w.tick(); assert.equal(sent[2].kind, "reminder_90");
  await w.handle({ id: "e2", type: "SignerProposalCancelled", account: "CACC", ledger: 9, proposalId: "p1" });
  at(1950); await w.tick(); assert.equal(sent.length, 3);
});
test("dedupes replayed events", async () => {
  const { w, sent } = setup(); await w.handle(created); await w.handle(created); assert.equal(sent.length, 1);
});
test("detects all high-risk classes, ignores others", async () => {
  const { w, sent } = setup();
  for (const [i, type] of ["TimelockDelayReductionProposed", "AccountPaused", "AccountUnpaused", "RecoveryInitiated", "RecoveryExecuted", "AccountUpgraded", "ThresholdChanged", "SignerWeightUpdated", "Transfer"].entries())
    await w.handle({ id: `x${i}`, type, account: "C", ledger: 1 });
  assert.equal(sent.length, 8);
});
test("executed event stops reminders", async () => {
  const { w, sent, at } = setup(); await w.handle(created);
  await w.handle({ id: "e3", type: "SignerProposalExecuted", account: "CACC", ledger: 9, proposalId: "p1" });
  at(1950); await w.tick(); assert.equal(sent.length, 1);
});
