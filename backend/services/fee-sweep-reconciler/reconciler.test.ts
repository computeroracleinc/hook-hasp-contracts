import test from "node:test";
import assert from "node:assert/strict";
import { reconcileEvent, recordFailedCost, MemoryAccountingStore, summarize, toCsv, sweepProposals, FeeSource, HorizonFee } from "./reconciler.ts";

const fees = (m: Record<string, HorizonFee>): FeeSource => ({ getFee: async (h) => m[h] ?? null });
const ev = (h: string) => ({ txHash: h, sponsor: "S", relayer: "R", feeToken: "USDC", feeAmount: 5_000_000n, ts: 10 });

test("fee-bump uses fee source charged amount; duplicate event ignored", async () => {
  const s = new MemoryAccountingStore();
  const f = fees({ a: { txHash: "a", feeChargedStroops: 100n, successful: true, feeBump: { feeSourceCharged: 300n } } });
  assert.equal((await reconcileEvent(ev("a"), f, s))!.xlmSpentStroops, 300n);
  assert.equal(await reconcileEvent(ev("a"), f, s), null);
});
test("failed tx cost is attributed with zero revenue", async () => {
  const s = new MemoryAccountingStore();
  await recordFailedCost("b", 11, fees({ b: { txHash: "b", feeChargedStroops: 70n, successful: false } }), s);
  const sum = summarize(await s.all(), 0, 100, { xlmUsdMicroPerStroop: 0n, tokenUsdMicroPerUnit: {} });
  assert.equal(sum.totalXlmSpentStroops, 70n); assert.equal(sum.avgGasPerCallStroops, 70n);
});
test("CSV integer totals reconcile exactly; summary margin is integer", async () => {
  const s = new MemoryAccountingStore();
  await reconcileEvent(ev("a"), fees({ a: { txHash: "a", feeChargedStroops: 123n, successful: true } }), s);
  const csv = toCsv(await s.all()); assert.match(csv, /a,10,USDC,5000000,123,true/);
  const sum = summarize(await s.all(), 0, 100, { xlmUsdMicroPerStroop: 2n, tokenUsdMicroPerUnit: { USDC: 1n } });
  assert.equal(sum.netMarginUsdMicro, 5_000_000n - 246n);
});
test("sweep proposal only when threshold crossed", async () => {
  const bal = { balanceOf: async (t: string) => (t === "USDC" ? 1000n : 5n) };
  const p = await sweepProposals(["USDC", "EURC"], { USDC: 1000n, EURC: 100n }, bal, "T", "OP");
  assert.deepEqual(p.map((x) => x.args.token), ["USDC"]);
});
