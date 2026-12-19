import test from "node:test";
import assert from "node:assert/strict";
import { ExecutorPool, MemoryLeaseStore, MemoryIdempotencyStore, ChainPort, PoolConfig, SubmitResult } from "./pool.ts";

const cfg = (n: number): PoolConfig => ({ executors: Array.from({ length: n }, (_, i) => `E${i}`), leaseTtlMs: 60_000, stuckAfterLedgers: 2,
  baseFee: 100n, feeCap: 1000n, feeBumpFactorPct: 200, maxBadSeqRetries: 2, pollMs: 1, maxPolls: 50, acquireRetryMs: 1, acquireMaxWaitMs: 100 });

class MockChain implements ChainPort {
  ledger = 10; seqs = new Map<string, bigint>(); submits: Array<{ ex: string; seq: bigint; payload: string }> = [];
  badSeqOnce = new Set<string>(); surge = false; confirmed = new Set<string>(); bumpedFee = 0n; concurrent = new Map<string, number>(); overlap = false;
  async accountSequence(e: string) { return this.seqs.get(e) ?? 0n; }
  async submit(ex: string, seq: bigint, payload: string): Promise<SubmitResult> {
    const c = (this.concurrent.get(ex) ?? 0) + 1; this.concurrent.set(ex, c); if (c > 1) this.overlap = true;
    await new Promise((r) => setTimeout(r, 2)); this.concurrent.set(ex, c - 1);
    if (this.badSeqOnce.delete(ex)) { this.seqs.set(ex, seq + 5n); return { ok: false, code: "tx_bad_seq" }; }
    if (seq !== (this.seqs.get(ex) ?? 0n) + 1n) return { ok: false, code: "tx_bad_seq" };
    this.seqs.set(ex, seq); this.submits.push({ ex, seq, payload });
    const hash = `h${this.submits.length}`; if (!this.surge) this.confirmed.add(hash); return { ok: true, hash };
  }
  async feeBump(_e: string, hash: string, fee: bigint): Promise<SubmitResult> { this.bumpedFee = fee; this.confirmed.add(hash + "b"); return { ok: true, hash: hash + "b" }; }
  async status(h: string) { if (this.surge) this.ledger++; return this.confirmed.has(h) ? "confirmed" : "pending"; }
  async currentLedger() { return this.ledger; }
}
const mk = (n: number, chain = new MockChain()) => ({ chain, pool: new ExecutorPool(cfg(n), new MemoryLeaseStore(), chain, new MemoryIdempotencyStore()) });

test("parallel relays use distinct executors without bad_seq", async () => {
  const { pool, chain } = mk(3);
  const r = await Promise.all([1, 2, 3].map((i) => pool.relay(`r${i}`, "p")));
  assert.ok(r.every((x) => x.status === "confirmed"));
  assert.equal(new Set(r.map((x) => x.executor)).size, 3);
  assert.equal(chain.overlap, false);
});
test("same relayId never submits twice under parallel calls", async () => {
  const { pool, chain } = mk(2);
  const res = await Promise.allSettled(Array.from({ length: 5 }, () => pool.relay("dup", "p")));
  assert.equal(chain.submits.length, 1);
  assert.ok(res.some((x) => x.status === "fulfilled"));
});
test("resyncs sequence on tx_bad_seq", async () => {
  const chain = new MockChain(); chain.badSeqOnce.add("E0");
  const { pool } = mk(1, chain);
  assert.equal((await pool.relay("a", "p")).status, "confirmed");
});
test("fee-bump during surge, capped", async () => {
  const chain = new MockChain(); chain.surge = true;
  const { pool } = mk(1, chain);
  const r = await pool.relay("s", "p");
  assert.equal(r.status, "confirmed"); assert.ok(r.feeBumps >= 1); assert.ok(chain.bumpedFee <= 1000n);
});
