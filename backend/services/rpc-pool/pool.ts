// Soroban RPC pool (#251): health probing, ledger-lag demotion, weighted round-robin, one retry, short-TTL read cache.
// HTTP transport and clock are ports.

/** Port: JSON-RPC transport. Must reject on timeout / network failure; HTTP errors reject with .status. */
export interface Transport { call(upstream: string, method: string, params: unknown, timeoutMs: number): Promise<unknown> }
export interface Upstream { url: string; weight: number }
export interface RpcPoolConfig {
  upstreams: Upstream[]; maxLag: number; timeoutMs: number; cacheTtlMs: number; cacheMax: number;
  errorWindow: number; maxErrorRate: number; demoteMs: number;
}
export const READ_METHODS = new Set(["getLedgerEntries", "simulateTransaction", "getEvents", "getLatestLedger", "getHealth"]);
const CACHEABLE = new Set(["getLedgerEntries", "simulateTransaction"]);
const isTransient = (e: any) => !e?.status || e.status >= 500 || e.status === 429;

interface UpState { ledger: number; healthy: boolean; downUntil: number; results: boolean[]; latencies: number[]; errors: number; failovers: number; credit: number }

export class RpcPool {
  private st = new Map<string, UpState>();
  private cache = new Map<string, { v: unknown; exp: number }>();
  constructor(private c: RpcPoolConfig, private t: Transport, private now: () => number = Date.now) {
    for (const u of c.upstreams) this.st.set(u.url, { ledger: 0, healthy: true, downUntil: 0, results: [], latencies: [], errors: 0, failovers: 0, credit: 0 });
  }

  /** Probe all upstreams (call every few seconds from a timer). */
  async probe(): Promise<void> {
    await Promise.all(this.c.upstreams.map(async (u) => {
      const s = this.st.get(u.url)!;
      try {
        await this.t.call(u.url, "getHealth", {}, this.c.timeoutMs);
        const r: any = await this.t.call(u.url, "getLatestLedger", {}, this.c.timeoutMs);
        s.ledger = Number(r.sequence); s.healthy = true;
      } catch { s.healthy = false; s.downUntil = this.now() + this.c.demoteMs; }
    }));
    const tip = Math.max(0, ...[...this.st.values()].filter((s) => s.healthy).map((s) => s.ledger));
    for (const s of this.st.values()) if (s.healthy && tip - s.ledger > this.c.maxLag) s.healthy = false;
  }

  private candidates(): Upstream[] {
    const t = this.now();
    const ok = this.c.upstreams.filter((u) => { const s = this.st.get(u.url)!; return s.healthy && s.downUntil <= t; });
    // smooth weighted round-robin ordering: highest credit first
    for (const u of ok) this.st.get(u.url)!.credit += u.weight;
    ok.sort((a, b) => this.st.get(b.url)!.credit - this.st.get(a.url)!.credit);
    if (ok[0]) this.st.get(ok[0].url)!.credit -= ok.reduce((n, u) => n + u.weight, 0);
    // unhealthy ones last as a final resort
    return [...ok, ...this.c.upstreams.filter((u) => !ok.includes(u))];
  }

  private record(u: string, ok: boolean, ms: number) {
    const s = this.st.get(u)!;
    s.latencies.push(ms); if (s.latencies.length > 200) s.latencies.shift();
    s.results.push(ok); if (s.results.length > this.c.errorWindow) s.results.shift();
    if (!ok) { s.errors++; if (s.results.length >= this.c.errorWindow && s.results.filter((x) => !x).length / s.results.length > this.c.maxErrorRate) { s.healthy = false; s.downUntil = this.now() + this.c.demoteMs; s.results = []; } }
  }

  /** Read-only call with failover. Rejects mutating methods (sendTransaction) here and never caches them. */
  async read(method: string, params: unknown, ctx: { ledger?: number } = {}): Promise<unknown> {
    if (!READ_METHODS.has(method)) throw new Error(`method not allowed through read path: ${method}`);
    const key = CACHEABLE.has(method) && ctx.ledger !== undefined ? `${method}|${ctx.ledger}|${JSON.stringify(params)}` : undefined;
    if (key) { const h = this.cache.get(key); if (h && h.exp > this.now()) return h.v; this.cache.delete(key); }
    const v = await this.dispatch(method, params, 2);
    if (key) { if (this.cache.size >= this.c.cacheMax) this.cache.delete(this.cache.keys().next().value!); this.cache.set(key, { v, exp: this.now() + this.c.cacheTtlMs }); }
    return v;
  }

  /** Writes go to the best upstream with no retry fan-out and no caching (caller owns idempotency). */
  async send(params: unknown): Promise<unknown> {
    const u = this.candidates()[0]; if (!u) throw new Error("no upstream");
    const t0 = this.now();
    try { const r = await this.t.call(u.url, "sendTransaction", params, this.c.timeoutMs); this.record(u.url, true, this.now() - t0); return r; }
    catch (e) { this.record(u.url, false, this.now() - t0); throw e; }
  }

  private async dispatch(method: string, params: unknown, attempts: number): Promise<unknown> {
    const tried = new Set<string>(); let last: unknown;
    for (const u of this.candidates()) {
      if (tried.size >= attempts) break; tried.add(u.url);
      const t0 = this.now();
      try { const r = await this.t.call(u.url, method, params, this.c.timeoutMs); this.record(u.url, true, this.now() - t0); return r; }
      catch (e) {
        this.record(u.url, false, this.now() - t0); last = e;
        if (!isTransient(e)) throw e;
        this.st.get(u.url)!.failovers++;
      }
    }
    throw last ?? new Error("no upstream available");
  }

  /** Per-upstream metrics: error rate, failovers, latency p50/p95. */
  metrics() {
    return this.c.upstreams.map((u) => {
      const s = this.st.get(u.url)!, l = [...s.latencies].sort((a, b) => a - b), q = (p: number) => (l.length ? l[Math.min(l.length - 1, Math.floor(p * l.length))] : 0);
      return { url: u.url, healthy: s.healthy, ledger: s.ledger, errors: s.errors, failovers: s.failovers, p50: q(0.5), p95: q(0.95) };
    });
  }
}
