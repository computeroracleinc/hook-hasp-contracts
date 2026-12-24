// Executor account pool with lease locks, sequence tracking, fee-bump retry and relayId idempotency (#252).
// Redis locks, chain RPC and signing are ports; in-memory adapters included.

/** Port: Redis `SET NX PX` style lease. */
export interface LeaseStore {
  acquire(key: string, owner: string, ttlMs: number): Promise<boolean>;
  release(key: string, owner: string): Promise<void>;
}
export type TxStatus = "pending" | "confirmed" | "failed";
export type SubmitResult = { ok: true; hash: string } | { ok: false; code: "tx_bad_seq" | "other"; message?: string };
/** Port: chain access. Signing (including fee-bump envelopes) stays behind it so no keys live here. */
export interface ChainPort {
  accountSequence(executor: string): Promise<bigint>;
  submit(executor: string, sequence: bigint, payload: string, maxFee: bigint): Promise<SubmitResult>;
  feeBump(executor: string, hash: string, newMaxFee: bigint): Promise<SubmitResult>;
  status(hash: string): Promise<TxStatus>;
  currentLedger(): Promise<number>;
}
/** Port: durable relayId -> outcome map. */
export interface IdempotencyStore {
  begin(relayId: string): Promise<{ created: true } | { created: false; result?: RelayOutcome }>;
  finish(relayId: string, r: RelayOutcome): Promise<void>;
}
export interface RelayOutcome { relayId: string; hash?: string; executor?: string; status: "confirmed" | "failed"; feeBumps: number; error?: string }

export class MemoryLeaseStore implements LeaseStore {
  private m = new Map<string, { owner: string; exp: number }>();
  constructor(private now: () => number = Date.now) {}
  async acquire(k: string, owner: string, ttl: number) { const e = this.m.get(k); if (e && e.exp > this.now()) return false; this.m.set(k, { owner, exp: this.now() + ttl }); return true; }
  async release(k: string, owner: string) { if (this.m.get(k)?.owner === owner) this.m.delete(k); }
}
export class MemoryIdempotencyStore implements IdempotencyStore {
  private m = new Map<string, RelayOutcome | null>();
  async begin(id: string) { if (this.m.has(id)) return { created: false as const, result: this.m.get(id) ?? undefined }; this.m.set(id, null); return { created: true as const }; }
  async finish(id: string, r: RelayOutcome) { this.m.set(id, r); }
}

export interface PoolConfig {
  executors: string[]; leaseTtlMs: number; stuckAfterLedgers: number; baseFee: bigint; feeCap: bigint; feeBumpFactorPct: number;
  maxBadSeqRetries: number; pollMs: number; maxPolls: number; acquireRetryMs: number; acquireMaxWaitMs: number;
}
export class PoolExhaustedError extends Error {}

export class ExecutorPool {
  private seq = new Map<string, bigint>();
  private lastUsed = new Map<string, number>();
  private n = 0;
  constructor(private c: PoolConfig, private leases: LeaseStore, private chain: ChainPort, private idem: IdempotencyStore,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    c.executors.forEach((e, i) => this.lastUsed.set(e, -c.executors.length + i));
  }

  /** Least-recently-used idle executor, or undefined when all are leased. */
  private async lease(owner: string): Promise<string | undefined> {
    const order = [...this.c.executors].sort((a, b) => this.lastUsed.get(a)! - this.lastUsed.get(b)!);
    for (const e of order) if (await this.leases.acquire(`executor:${e}`, owner, this.c.leaseTtlMs)) { this.lastUsed.set(e, ++this.n); return e; }
    return undefined;
  }
  private async acquire(owner: string): Promise<string> {
    let waited = 0;
    for (;;) {
      const e = await this.lease(owner); if (e) return e;
      if (waited >= this.c.acquireMaxWaitMs) throw new PoolExhaustedError("no idle executor");
      await this.sleep(this.c.acquireRetryMs); waited += this.c.acquireRetryMs;
    }
  }

  /** Idempotent per relayId: a repeat call returns the stored outcome (or rejects while in flight). */
  async relay(relayId: string, payload: string): Promise<RelayOutcome> {
    const b = await this.idem.begin(relayId);
    if (!b.created) { if (b.result) return b.result; throw new Error(`relay ${relayId} already in flight`); }
    const owner = `${relayId}`;
    const executor = await this.acquire(owner).catch(async (e) => { await this.idem.finish(relayId, { relayId, status: "failed", feeBumps: 0, error: String(e.message) }); throw e; });
    let out: RelayOutcome;
    try { out = await this.run(relayId, executor, payload); }
    catch (e: any) { out = { relayId, executor, status: "failed", feeBumps: 0, error: String(e?.message ?? e) }; }
    finally { await this.leases.release(`executor:${executor}`, owner); }
    await this.idem.finish(relayId, out);
    return out;
  }

  private async run(relayId: string, executor: string, payload: string): Promise<RelayOutcome> {
    let fee = this.c.baseFee, res: SubmitResult | undefined;
    for (let attempt = 0; attempt <= this.c.maxBadSeqRetries; attempt++) {
      // Always resync after a restart (no cached value) or after tx_bad_seq.
      if (!this.seq.has(executor)) this.seq.set(executor, await this.chain.accountSequence(executor));
      const next = this.seq.get(executor)! + 1n;
      res = await this.chain.submit(executor, next, payload, fee);
      if (res.ok) { this.seq.set(executor, next); break; }
      if (res.code === "tx_bad_seq") { this.seq.delete(executor); continue; }
      return { relayId, executor, status: "failed", feeBumps: 0, error: res.message ?? res.code };
    }
    if (!res || !res.ok) return { relayId, executor, status: "failed", feeBumps: 0, error: "tx_bad_seq retries exhausted" };
    const startLedger = await this.chain.currentLedger();
    let bumps = 0;
    for (let i = 0; i < this.c.maxPolls; i++) {
      const s = await this.chain.status(res.hash);
      if (s === "confirmed") return { relayId, executor, hash: res.hash, status: "confirmed", feeBumps: bumps };
      if (s === "failed") return { relayId, executor, hash: res.hash, status: "failed", feeBumps: bumps, error: "tx failed" };
      if ((await this.chain.currentLedger()) - startLedger >= this.c.stuckAfterLedgers * (bumps + 1) && fee < this.c.feeCap) {
        fee = fee * BigInt(this.c.feeBumpFactorPct) / 100n; if (fee > this.c.feeCap) fee = this.c.feeCap;
        const b = await this.chain.feeBump(executor, res.hash, fee);
        if (b.ok) { res = { ok: true, hash: b.hash }; bumps++; }
      }
      await this.sleep(this.c.pollMs);
    }
    return { relayId, executor, hash: res.hash, status: "failed", feeBumps: bumps, error: "confirmation timeout" };
  }
}
