// Idempotent transaction submission ledger + ledger-expiry reconciler (#261).
// Storage (PostgreSQL), RPC (Soroban getTransaction) and pub/sub (Redis) are ports;
// in-memory adapters are provided for tests. Nothing here talks to real infra.
import { createHash } from "node:crypto";

export type TxState = "QUEUED" | "SIGNED" | "BROADCAST" | "CONFIRMED" | "FAILED" | "EXPIRED";
const NEXT: Record<TxState, TxState[]> = {
  QUEUED: ["SIGNED", "FAILED"],
  SIGNED: ["BROADCAST", "FAILED", "EXPIRED"],
  BROADCAST: ["CONFIRMED", "FAILED", "EXPIRED"],
  CONFIRMED: [], FAILED: [], EXPIRED: [],
};
export interface TxRecord {
  idempotencyKey: string; state: TxState; signedXdr?: string; txHash?: string;
  validUntilLedger: number; createdAt: number; updatedAt: number; error?: string;
}
/** Port: PostgreSQL table with UNIQUE(idempotency_key). insertIfAbsent must be atomic. */
export interface LedgerStore {
  insertIfAbsent(r: TxRecord): Promise<{ record: TxRecord; created: boolean }>;
  get(key: string): Promise<TxRecord | undefined>;
  update(r: TxRecord): Promise<void>;
  listByState(s: TxState): Promise<TxRecord[]>;
}
export type RpcStatus = "SUCCESS" | "FAILED" | "NOT_FOUND";
export interface RpcPort {
  sendTransaction(xdr: string): Promise<{ hash: string }>;
  getTransaction(hash: string): Promise<RpcStatus>;
  latestLedger(): Promise<number>;
}
/** Port: Redis Pub/Sub publisher. */
export interface EventBus { publish(channel: string, payload: string): Promise<void> }

export class MemoryLedgerStore implements LedgerStore {
  m = new Map<string, TxRecord>();
  async insertIfAbsent(r: TxRecord) {
    const e = this.m.get(r.idempotencyKey);
    if (e) return { record: { ...e }, created: false };
    this.m.set(r.idempotencyKey, { ...r });
    return { record: { ...r }, created: true };
  }
  async get(k: string) { const r = this.m.get(k); return r && { ...r }; }
  async update(r: TxRecord) { this.m.set(r.idempotencyKey, { ...r }); }
  async listByState(s: TxState) { return [...this.m.values()].filter((r) => r.state === s).map((r) => ({ ...r })); }
}

/** Default key: SHA-256 over canonical (sorted-key) auth payload JSON + nonce. */
export function deriveIdempotencyKey(authPayload: unknown, nonce: string | number): string {
  const canon = (v: unknown): string =>
    Array.isArray(v) ? `[${v.map(canon).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(",")}}`
      : JSON.stringify(v);
  return createHash("sha256").update(`${canon(authPayload)}|${nonce}`).digest("hex");
}

export class SubmissionLedger {
  constructor(private store: LedgerStore, private rpc: RpcPort, private bus: EventBus, private now = () => Date.now()) {}

  private async transition(r: TxRecord, to: TxState, patch: Partial<TxRecord> = {}): Promise<TxRecord> {
    if (!NEXT[r.state].includes(to)) throw new Error(`illegal transition ${r.state} -> ${to}`);
    const n = { ...r, ...patch, state: to, updatedAt: this.now() };
    await this.store.update(n);
    await this.bus.publish(`tx:${r.idempotencyKey}`, JSON.stringify({ key: n.idempotencyKey, from: r.state, to, txHash: n.txHash }));
    return n;
  }

  /** Persist (unique key) BEFORE broadcasting; a retry returns the existing record untouched. */
  async submit(req: { idempotencyKey: string; signedXdr: string; txHash: string; validUntilLedger: number }): Promise<{ record: TxRecord; deduplicated: boolean }> {
    const t = this.now();
    const { record, created } = await this.store.insertIfAbsent({
      idempotencyKey: req.idempotencyKey, state: "QUEUED", validUntilLedger: req.validUntilLedger, createdAt: t, updatedAt: t,
    });
    if (!created) return { record, deduplicated: true };
    let r = await this.transition(record, "SIGNED", { signedXdr: req.signedXdr, txHash: req.txHash });
    // State is durably SIGNED with its hash before send: a crash after sendTransaction is recoverable by the reconciler.
    try {
      await this.rpc.sendTransaction(req.signedXdr);
      r = await this.transition(r, "BROADCAST");
    } catch (e) {
      // Ambiguous send failure: keep SIGNED; reconciler resolves by hash.
      r = { ...r, error: String(e) }; await this.store.update(r);
    }
    return { record: r, deduplicated: false };
  }

  /** One reconciler pass (run every 5s). Covers BROADCAST and crash-orphaned SIGNED records. */
  async reconcileOnce(): Promise<number> {
    const ledger = await this.rpc.latestLedger();
    let resolved = 0;
    for (const state of ["BROADCAST", "SIGNED"] as TxState[]) {
      for (const r of await this.store.listByState(state)) {
        const st = r.txHash ? await this.rpc.getTransaction(r.txHash) : "NOT_FOUND";
        if (st === "SUCCESS" || st === "FAILED") {
          let c = r;
          if (c.state === "SIGNED") c = await this.transition(c, "BROADCAST"); // it did reach the network
          await this.transition(c, st === "SUCCESS" ? "CONFIRMED" : "FAILED"); resolved++;
        } else if (ledger > r.validUntilLedger) {
          await this.transition(r, "EXPIRED"); resolved++;
        } else if (state === "SIGNED" && r.signedXdr) {
          // Not on chain yet and still valid: re-send is safe (same hash, network dedups) then track.
          try { await this.rpc.sendTransaction(r.signedXdr); await this.transition(r, "BROADCAST"); } catch { /* retry next pass */ }
        }
      }
    }
    return resolved;
  }

  start(intervalMs = 5000) { const h = setInterval(() => void this.reconcileOnce().catch(() => {}), intervalMs); return () => clearInterval(h); }
}
