// Security watchdog (#256): detects high-risk account mutations and escalates timelock reminders.
// Alert channels, clock and state are ports. Never submits transactions.

export type Severity = "critical" | "high";
export const HIGH_RISK = new Set([
  "SignerProposalCreated", "TimelockDelayReductionProposed", "AccountPaused", "AccountUnpaused",
  "RecoveryInitiated", "RecoveryExecuted", "AccountUpgraded", "ThresholdChanged", "SignerWeightUpdated",
]);
/** Events that open a cancellable timelock window (need `eta`). */
const TIMELOCKED = new Set(["SignerProposalCreated", "TimelockDelayReductionProposed", "RecoveryInitiated"]);
const CLOSERS = new Set(["SignerProposalCancelled", "SignerProposalExecuted", "TimelockDelayReductionCancelled",
  "TimelockDelayReductionExecuted", "RecoveryCancelled", "RecoveryExecuted", "ProposalAcknowledged"]);

export interface AccountEvent {
  id: string; type: string; account: string; ledger: number;
  proposalId?: string; etaUnix?: number; createdUnix?: number; // timelock window [createdUnix, etaUnix]
}
export interface Alert {
  kind: "initial" | "reminder_50" | "reminder_90" | "info"; account: string; eventType: string;
  proposalId?: string; etaIso?: string; remainingSeconds?: number; deepLink: string; severity: Severity; dedupeKey: string;
}
/** Port: delivers to subscribed channels (webhook/email/telegram/slack adapters live outside). */
export interface Notifier { send(alert: Alert): Promise<void> }
/** Port: dedupe + pending-proposal state. */
export interface WatchState {
  seen(key: string): boolean; markSeen(key: string): void;
  pending: Map<string, { ev: AccountEvent; sent: Set<string> }>;
}
export const memoryState = (): WatchState => { const s = new Set<string>(); return { seen: (k) => s.has(k), markSeen: (k) => void s.add(k), pending: new Map() }; };

export class Watchdog {
  constructor(private n: Notifier, private st: WatchState = memoryState(),
    private studioUrl = "https://studio.example.invalid", private now: () => number = () => Math.floor(Date.now() / 1000)) {}

  private link(ev: { account: string; proposalId?: string }) {
    return `${this.studioUrl}/accounts/${ev.account}/cancel${ev.proposalId ? `?proposal=${ev.proposalId}` : ""}`;
  }
  private key(ev: AccountEvent) { return ev.proposalId ? `${ev.account}:${ev.proposalId}` : ""; }

  async handle(ev: AccountEvent): Promise<void> {
    if (CLOSERS.has(ev.type)) {
      this.st.pending.delete(this.key(ev)); // stop reminders immediately
    }
    if (!HIGH_RISK.has(ev.type)) return;
    const dk = `evt:${ev.id}`;
    if (this.st.seen(dk)) return; // dedupe replays
    this.st.markSeen(dk);
    const timelocked = TIMELOCKED.has(ev.type) && ev.etaUnix !== undefined;
    const alert: Alert = {
      kind: "initial", account: ev.account, eventType: ev.type, proposalId: ev.proposalId, deepLink: this.link(ev),
      severity: ["AccountUpgraded", "RecoveryInitiated", "RecoveryExecuted", "SignerProposalCreated"].includes(ev.type) ? "critical" : "high",
      dedupeKey: dk,
      ...(timelocked ? { etaIso: new Date(ev.etaUnix! * 1000).toISOString(), remainingSeconds: Math.max(0, ev.etaUnix! - this.now()) } : {}),
    };
    await this.n.send(alert);
    if (timelocked && ev.proposalId && ev.type !== "RecoveryExecuted") {
      this.st.pending.set(this.key(ev), { ev: { ...ev, createdUnix: ev.createdUnix ?? this.now() }, sent: new Set() });
    }
  }

  /** Call on a timer (e.g. every ledger/5s). Emits 50% and 90% reminders once each; expired windows are dropped. */
  async tick(): Promise<void> {
    const t = this.now();
    for (const [k, p] of [...this.st.pending]) {
      const { createdUnix: c, etaUnix: eta } = p.ev as Required<Pick<AccountEvent, "createdUnix" | "etaUnix">> & AccountEvent;
      if (t >= eta) { this.st.pending.delete(k); continue; }
      const frac = (t - c) / Math.max(1, eta - c);
      for (const [thr, kind] of [[0.5, "reminder_50"], [0.9, "reminder_90"]] as const) {
        if (frac >= thr && !p.sent.has(kind)) {
          p.sent.add(kind);
          await this.n.send({ kind, account: p.ev.account, eventType: p.ev.type, proposalId: p.ev.proposalId,
            etaIso: new Date(eta * 1000).toISOString(), remainingSeconds: eta - t, deepLink: this.link(p.ev),
            severity: "critical", dedupeKey: `${k}:${kind}` });
        }
      }
    }
  }
}
