// TTL keeper (#254): finds ledger entries near expiry and proposes batched ExtendFootprintTtl renewals.
// RPC, submitter (signer lives behind it), spend store, alerts and clock are ports. No keys held here.

export type KeyKind = "instance" | "code" | "persistent";
export interface Target { key: string; kind: KeyKind; label?: string; critical?: boolean } // key = base64 LedgerKey XDR
export interface TtlConfig {
  minLedgersRemaining: number; extendToLedgers: number;
  maxKeysPerRpc: number;          // getLedgerEntries limit (200)
  maxFootprintKeys: number;       // Soroban footprint cap per tx (read-write entries; conservative default)
  dailyBudgetStroops: bigint; criticalAlertLedgers: number; // 7 days ~ 120960 ledgers at 5s
}
export const DEFAULT_CONFIG: TtlConfig = {
  minLedgersRemaining: 518_400, extendToLedgers: 3_110_400, maxKeysPerRpc: 200, maxFootprintKeys: 100,
  dailyBudgetStroops: 50n * 10_000_000n, criticalAlertLedgers: 120_960,
};
export interface EntryState { key: string; live: boolean; liveUntilLedgerSeq?: number }
/** Port: Soroban RPC. getLedgerEntries returns only found keys (missing => archived/expired). */
export interface Rpc { latestLedger(): Promise<number>; getEntries(keys: string[]): Promise<EntryState[]> }
export interface RenewalResult { hash: string; feeStroops: bigint }
/** Port: builds, signs (external signer) and submits ExtendFootprintTtl. `simulate` returns the rent estimate. */
export interface Submitter {
  estimate(keys: string[], extendTo: number): Promise<bigint>;
  extend(keys: string[], extendTo: number): Promise<RenewalResult>;
}
/** Port: per-UTC-day spend persistence (PostgreSQL in production). */
export interface SpendStore { spent(day: string): Promise<bigint>; record(day: string, amount: bigint, hash: string, keys: string[]): Promise<void> }
export interface OperatorAlert { severity: "warning" | "critical"; key: string; label?: string; reason: "near_archival" | "archived" | "budget_exhausted"; ledgersRemaining?: number }
export interface Alerter { alert(a: OperatorAlert): Promise<void> }

export const chunk = <T>(xs: T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < xs.length; i += n) o.push(xs.slice(i, i + n)); return o; };

export interface RunReport { checked: number; expiring: number; archived: string[]; renewed: { hash: string; keys: number; fee: bigint }[]; deferred: number; dryRun: boolean }

export class TtlKeeper {
  constructor(private rpc: Rpc, private sub: Submitter, private spend: SpendStore, private alerts: Alerter,
    private cfg: TtlConfig = DEFAULT_CONFIG, private now: () => Date = () => new Date(),
    private log: (m: string) => void = () => {}) {}

  async run(targets: Target[], dryRun = false): Promise<RunReport> {
    const rep: RunReport = { checked: targets.length, expiring: 0, archived: [], renewed: [], deferred: 0, dryRun };
    const ledger = await this.rpc.latestLedger();
    const byKey = new Map(targets.map((t) => [t.key, t]));
    const states = new Map<string, EntryState>();
    for (const c of chunk([...byKey.keys()], this.cfg.maxKeysPerRpc))
      for (const s of await this.rpc.getEntries(c)) states.set(s.key, s);

    const expiring: Target[] = [];
    for (const t of byKey.values()) {
      const s = states.get(t.key);
      if (!s || !s.live || s.liveUntilLedgerSeq === undefined || s.liveUntilLedgerSeq < ledger) {
        // Already archived: ExtendFootprintTtl cannot help; needs RestoreFootprint (docs/ARCHIVE_RESTORATION.md).
        rep.archived.push(t.key);
        await this.alerts.alert({ severity: "critical", key: t.key, label: t.label, reason: "archived" });
        continue;
      }
      const remaining = s.liveUntilLedgerSeq - ledger;
      if (t.critical && remaining <= this.cfg.criticalAlertLedgers)
        await this.alerts.alert({ severity: "critical", key: t.key, label: t.label, reason: "near_archival", ledgersRemaining: remaining });
      if (remaining < this.cfg.minLedgersRemaining) expiring.push(t);
    }
    rep.expiring = expiring.length;
    // Most urgent first so a budget cap defers the least urgent entries.
    expiring.sort((a, b) => states.get(a.key)!.liveUntilLedgerSeq! - states.get(b.key)!.liveUntilLedgerSeq!);

    const day = this.now().toISOString().slice(0, 10);
    let spent = await this.spend.spent(day);
    for (const batch of chunk(expiring.map((t) => t.key), this.cfg.maxFootprintKeys)) {
      const est = await this.sub.estimate(batch, this.cfg.extendToLedgers);
      if (spent + est > this.cfg.dailyBudgetStroops) {
        rep.deferred += batch.length;
        await this.alerts.alert({ severity: "warning", key: batch[0], reason: "budget_exhausted" });
        continue;
      }
      if (dryRun) { this.log(`dry-run: would extend ${batch.length} keys (~${est} stroops)`); spent += est; continue; }
      const r = await this.sub.extend(batch, this.cfg.extendToLedgers);
      spent += r.feeStroops;
      await this.spend.record(day, r.feeStroops, r.hash, batch);
      this.log(`renewed ${batch.length} keys tx=${r.hash} fee=${r.feeStroops}`);
      rep.renewed.push({ hash: r.hash, keys: batch.length, fee: r.feeStroops });
    }
    return rep;
  }
}

/** Merge deployments/ttl-targets.json contract ids / wasm hashes with DB subscriptions (key encoding is the caller's job). */
export const dedupeTargets = (xs: Target[]) => [...new Map(xs.map((t) => [t.key, t])).values()];

export class MemorySpend implements SpendStore {
  days = new Map<string, bigint>(); log: { day: string; hash: string; keys: string[] }[] = [];
  async spent(d: string) { return this.days.get(d) ?? 0n; }
  async record(d: string, a: bigint, hash: string, keys: string[]) { this.days.set(d, (this.days.get(d) ?? 0n) + a); this.log.push({ day: d, hash, keys }); }
}
