// Treasury & circuit-breaker monitor (#250): evaluation, dedup/cooldown/recovery, XLM runway, Prometheus text.
// Chain reads, alert channels and clock are ports. Never submits transactions; a tripped breaker only yields a proposed action.

export interface TokenState { token: string; balance: bigint; hourlyOutflow: bigint; emergencyBudget: bigint; breakerPaused: boolean }
export interface Snapshot { at: number; executors: Array<{ address: string; xlm: bigint }>; tokens: TokenState[] }
/** Port: reads executor balances and fee-forwarder views (get_hourly_outflow, get_circuit_breaker_paused). */
export interface TreasurySource { snapshot(): Promise<Snapshot> }
export type Severity = "WARN" | "CRITICAL" | "RESOLVED";
export interface Alert { key: string; severity: Severity; message: string; at: number; proposedAction?: { kind: "reset_circuit_breaker_review" | "top_up_executor"; target: string } }
/** Port: Slack / PagerDuty / Discord / webhook fan-out. */
export interface AlertSink { send(a: Alert): Promise<void> }

export interface MonitorConfig {
  xlmWarn: bigint; xlmCritical: bigint; outflowWarnPct: number; outflowCriticalPct: number; renotifyMs: number; burnWindowMs: number;
}
export const DEFAULT_CONFIG: MonitorConfig = { xlmWarn: 500_0000000n, xlmCritical: 100_0000000n, outflowWarnPct: 50, outflowCriticalPct: 80, renotifyMs: 3600_000, burnWindowMs: 24 * 3600_000 };

const rank: Record<string, number> = { WARN: 1, CRITICAL: 2 };
export function outflowPct(t: TokenState): number { return t.emergencyBudget > 0n ? Number((t.hourlyOutflow * 10000n) / t.emergencyBudget) / 100 : 0; }

/** Rolling 24h gas burn -> remaining hours. Top-ups (balance increases) are skipped, not counted as negative burn. */
export function runwayHours(history: Array<{ at: number; xlm: bigint }>, now: number, windowMs: number, current: bigint): number | null {
  const h = history.filter((p) => p.at >= now - windowMs).sort((a, b) => a.at - b.at);
  let burned = 0n;
  for (let i = 1; i < h.length; i++) if (h[i].xlm < h[i - 1].xlm) burned += h[i - 1].xlm - h[i].xlm;
  const spanMs = h.length > 1 ? h[h.length - 1].at - h[0].at : 0;
  if (burned <= 0n || spanMs <= 0) return null;
  const perHour = Number(burned) / (spanMs / 3600_000);
  return Number(current) / perHour;
}

export class TreasuryMonitor {
  private open = new Map<string, { sev: "WARN" | "CRITICAL"; lastSent: number }>();
  private hist = new Map<string, Array<{ at: number; xlm: bigint }>>();
  last?: Snapshot;
  constructor(private c: MonitorConfig, private src: TreasurySource, private sink: AlertSink) {}

  /** One poll cycle (schedule every 30s). */
  async tick(): Promise<Alert[]> {
    const s = await this.src.snapshot(); this.last = s;
    const want = new Map<string, { sev: "WARN" | "CRITICAL"; msg: string; action?: Alert["proposedAction"] }>();
    for (const e of s.executors) {
      const h = this.hist.get(e.address) ?? []; h.push({ at: s.at, xlm: e.xlm });
      this.hist.set(e.address, h.filter((p) => p.at >= s.at - this.c.burnWindowMs));
      const sev = e.xlm <= this.c.xlmCritical ? "CRITICAL" : e.xlm <= this.c.xlmWarn ? "WARN" : undefined;
      if (sev) want.set(`xlm:${e.address}`, { sev, msg: `executor ${e.address} XLM balance ${e.xlm} stroops (${sev})`, action: { kind: "top_up_executor", target: e.address } });
    }
    for (const t of s.tokens) {
      const pct = outflowPct(t);
      if (t.breakerPaused) want.set(`breaker:${t.token}`, { sev: "CRITICAL", msg: `circuit breaker tripped for ${t.token}`, action: { kind: "reset_circuit_breaker_review", target: t.token } });
      if (pct > this.c.outflowCriticalPct) want.set(`outflow:${t.token}`, { sev: "CRITICAL", msg: `hourly outflow ${pct}% of emergency budget for ${t.token}` });
      else if (pct >= this.c.outflowWarnPct) want.set(`outflow:${t.token}`, { sev: "WARN", msg: `hourly outflow ${pct}% of emergency budget for ${t.token}` });
    }
    const out: Alert[] = [];
    for (const [key, w] of want) {
      const o = this.open.get(key);
      const escalated = o && rank[w.sev] > rank[o.sev];
      if (!o || escalated || s.at - o.lastSent >= this.c.renotifyMs) {
        this.open.set(key, { sev: w.sev, lastSent: s.at });
        out.push({ key, severity: w.sev, message: w.msg, at: s.at, proposedAction: w.action });
      } else if (rank[w.sev] < rank[o.sev]) o.sev = w.sev; // de-escalation: quiet
    }
    for (const [key] of [...this.open]) if (!want.has(key)) { this.open.delete(key); out.push({ key, severity: "RESOLVED", message: `${key} recovered`, at: s.at }); }
    for (const a of out) await this.sink.send(a);
    return out;
  }

  /** Data for an authenticated ops endpoint (auth is the HTTP layer's job). */
  summary(now: number) {
    return (this.last?.executors ?? []).map((e) => ({ address: e.address, xlm: e.xlm.toString(), runwayHours: runwayHours(this.hist.get(e.address) ?? [], now, this.c.burnWindowMs, e.xlm) }));
  }

  /** Prometheus text exposition. */
  metrics(): string {
    const l: string[] = [];
    for (const e of this.last?.executors ?? []) l.push(`treasury_executor_xlm_stroops{address="${e.address}"} ${e.xlm}`);
    for (const t of this.last?.tokens ?? []) {
      l.push(`treasury_token_balance{token="${t.token}"} ${t.balance}`, `treasury_outflow_pct{token="${t.token}"} ${outflowPct(t)}`, `treasury_breaker_paused{token="${t.token}"} ${t.breakerPaused ? 1 : 0}`);
    }
    l.push(`treasury_open_incidents ${this.open.size}`);
    return l.join("\n") + "\n";
  }
}
