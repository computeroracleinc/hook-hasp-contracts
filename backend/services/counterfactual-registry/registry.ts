// Counterfactual account registry + signer reverse lookup (#257).
// Mirrors account-factory `normalize_params` / `compute_account_deploy_salt` (preimage "latch.factory.account.v2").
// Address derivation (deployer address from salt + factory + network id, strkey encoding) is a port: the
// authoritative check is the factory's `get_account_address` simulation, never a local guess.
import { createHash } from "node:crypto";

export type SignerKind = "delegated" | "ed25519" | "webauthn";
/** Delegated: keyData = hex of the Address XDR (as the contract hashes `address.to_xdr`). External: raw key bytes hex. */
export interface SignerDescriptor { kind: SignerKind; keyData: string }
export interface AccountInitParams { signers: SignerDescriptor[]; threshold?: number | null; accountSalt: string }
export type Status = "counterfactual" | "deployed";
export interface AccountRecord { address: string; params: AccountInitParams; status: Status; source: "indexed" | "counterfactual" }

/** Port: simulates account-factory::get_account_address(params) against RPC. */
export interface FactoryPort { getAccountAddress(params: AccountInitParams): Promise<string> }
/** Port: persistence (PostgreSQL `account_signers` + counterfactual table in production). */
export interface Store {
  getCounterfactual(address: string): Promise<AccountRecord | undefined>;
  putCounterfactual(r: AccountRecord): Promise<void>;
  markDeployed(address: string): Promise<boolean>;
  counterfactualBySigner(signerHash: string): Promise<AccountRecord[]>;
  indexedBySigner(signerHash: string): Promise<AccountRecord[]>; // read-only view of Event Indexer data
}

export class RegistryError extends Error { constructor(public code: string, m: string) { super(m); } }

const CODE: Record<SignerKind, number> = { delegated: 0, ed25519: 1, webauthn: 2 };
const hex = (s: string) => {
  if (!/^([0-9a-fA-F]{2})*$/.test(s) || s.length === 0) throw new RegistryError("invalid_key", "keyData must be non-empty hex");
  return Buffer.from(s, "hex");
};
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

function validateShape(s: SignerDescriptor): Buffer {
  const k = hex(s.keyData);
  if (!(s.kind in CODE)) throw new RegistryError("invalid_kind", `unknown signer kind ${s.kind}`);
  if (s.kind === "ed25519" && k.length !== 32) throw new RegistryError("invalid_key", "ed25519 key must be 32 bytes");
  return k;
}

function compare(a: SignerDescriptor, b: SignerDescriptor): number {
  return CODE[a.kind] - CODE[b.kind] || Buffer.compare(hex(a.keyData), hex(b.keyData));
}

/** Sorted, de-duplicated (duplicates rejected like the contract), lower-case hex, threshold resolved. */
export function canonicalize(p: AccountInitParams): { signers: SignerDescriptor[]; threshold: number; accountSalt: string } {
  if (!p.signers.length) throw new RegistryError("no_signers", "NoSigners");
  const signers = p.signers.map((s) => { validateShape(s); return { kind: s.kind, keyData: s.keyData.toLowerCase() }; }).sort(compare);
  for (let i = 1; i < signers.length; i++) if (compare(signers[i - 1], signers[i]) === 0) throw new RegistryError("duplicate_signer", "DuplicateSigner");
  const n = signers.length;
  let threshold: number;
  if (n === 1) {
    if (p.threshold != null && p.threshold !== 1) throw new RegistryError("invalid_threshold", "InvalidThreshold");
    threshold = 1;
  } else {
    if (p.threshold == null) throw new RegistryError("missing_threshold", "MissingThreshold");
    if (!Number.isInteger(p.threshold) || p.threshold < 1 || p.threshold > n) throw new RegistryError("invalid_threshold", "InvalidThreshold");
    threshold = p.threshold;
  }
  const salt = hex(p.accountSalt);
  if (salt.length !== 32) throw new RegistryError("invalid_salt", "account_salt must be 32 bytes");
  return { signers, threshold, accountSalt: p.accountSalt.toLowerCase() };
}

/** Exact mirror of compute_account_deploy_salt (u32 big-endian lengths, sha256). */
export function deploySalt(p: AccountInitParams): string {
  const c = canonicalize(p);
  const parts: Buffer[] = [Buffer.from("latch.factory.account.v2"), Buffer.from(c.accountSalt, "hex"), u32(c.signers.length)];
  for (const s of c.signers) {
    const k = Buffer.from(s.keyData, "hex");
    parts.push(Buffer.from([CODE[s.kind]]), u32(k.length), k);
  }
  parts.push(u32(c.threshold));
  return createHash("sha256").update(Buffer.concat(parts)).digest("hex");
}

/** Canonical per-signer hash used as the reverse-lookup key: sha256(kindCode || len || key). */
export function signerHash(s: SignerDescriptor): string {
  const k = validateShape(s);
  return createHash("sha256").update(Buffer.concat([Buffer.from([CODE[s.kind]]), u32(k.length), k])).digest("hex");
}

export class CounterfactualRegistry {
  private hits = new Map<string, number[]>();
  constructor(private factory: FactoryPort, private store: Store, private now: () => number = Date.now,
    private limit = { max: 10, windowMs: 60_000 }) {}

  private rateLimit(client: string) {
    const t = this.now();
    const h = (this.hits.get(client) ?? []).filter((x) => t - x < this.limit.windowMs);
    if (h.length >= this.limit.max) throw new RegistryError("rate_limited", "too many registrations");
    h.push(t); this.hits.set(client, h);
  }

  /** POST /v1/accounts/counterfactual */
  async register(client: string, claimedAddress: string, params: AccountInitParams): Promise<AccountRecord> {
    this.rateLimit(client);
    const c = canonicalize(params);
    const canonical: AccountInitParams = { signers: c.signers, threshold: c.threshold, accountSalt: c.accountSalt };
    const simulated = await this.factory.getAccountAddress(canonical);
    if (simulated !== claimedAddress) throw new RegistryError("address_mismatch", "claimed address does not match factory simulation");
    const existing = await this.store.getCounterfactual(simulated);
    if (existing) return existing; // idempotent
    const rec: AccountRecord = { address: simulated, params: canonical, status: "counterfactual", source: "counterfactual" };
    await this.store.putCounterfactual(rec);
    return rec;
  }

  /** POST /v1/accounts/discover: deployed (indexed) + verified counterfactual accounts for any of the signers. */
  async discover(signers: SignerDescriptor[]): Promise<AccountRecord[]> {
    const out = new Map<string, AccountRecord>();
    for (const s of signers) {
      const h = signerHash(s);
      for (const r of await this.store.counterfactualBySigner(h)) out.set(r.address, r);
      for (const r of await this.store.indexedBySigner(h)) out.set(r.address, { ...r, status: "deployed" }); // deployed wins
    }
    return [...out.values()];
  }

  /** Called by the indexer consumer on AccountCreated. */
  async onAccountCreated(address: string): Promise<boolean> { return this.store.markDeployed(address); }
}

/** In-memory adapter. */
export class MemoryStore implements Store {
  cf = new Map<string, AccountRecord>(); indexed: AccountRecord[] = [];
  async getCounterfactual(a: string) { return this.cf.get(a); }
  async putCounterfactual(r: AccountRecord) { this.cf.set(r.address, r); }
  async markDeployed(a: string) { const r = this.cf.get(a); if (!r) return false; r.status = "deployed"; return true; }
  async counterfactualBySigner(h: string) { return [...this.cf.values()].filter((r) => r.status === "counterfactual" && r.params.signers.some((s) => signerHash(s) === h)); }
  async indexedBySigner(h: string) {
    return [...this.indexed, ...[...this.cf.values()].filter((r) => r.status === "deployed")].filter((r) => r.params.signers.some((s) => signerHash(s) === h));
  }
}
