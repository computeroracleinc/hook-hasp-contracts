// SEP-41 token metadata + verified-asset registry cache (#260).
// Redis/PostgreSQL and Soroban simulation are ports; in-memory adapters included.

export type VerificationStatus = "VERIFIED" | "UNVERIFIED" | "UNVERIFIED_LOOKALIKE";
export interface TokenMetadata { contractId: string; name: string; symbol: string; decimals: number }
export interface TokenInfo extends TokenMetadata { verificationStatus: VerificationStatus; iconUrl?: string }
export interface VerifiedToken extends TokenMetadata { iconUrl?: string }
/** Port: read-only Soroban simulation of name()/symbol()/decimals(); return null when not SEP-41. */
export interface MetadataSource { fetchMetadata(contractId: string): Promise<TokenMetadata | null> }
/** Port: Redis (hot) + PostgreSQL (durable) cache with per-entry TTL. */
export interface CacheStore { get(k: string): Promise<string | undefined>; set(k: string, v: string, ttlMs: number): Promise<void> }

export const POSITIVE_TTL_MS = 24 * 3600_000;
export const NEGATIVE_TTL_MS = 5 * 60_000;
export const MAX_BATCH = 50;

export class MemoryCache implements CacheStore {
  m = new Map<string, { v: string; exp: number }>();
  constructor(private now = () => Date.now()) {}
  async get(k: string) { const e = this.m.get(k); if (!e) return; if (e.exp <= this.now()) { this.m.delete(k); return; } return e.v; }
  async set(k: string, v: string, ttl: number) { this.m.set(k, { v, exp: this.now() + ttl }); }
}

/** Soroban contract strkey: 'C' + 55 base32 chars (56 total). Checksum is not verified here. */
export const isContractId = (s: unknown): s is string => typeof s === "string" && /^C[A-Z2-7]{55}$/.test(s);

export class InvalidContractIdError extends Error {}

export class TokenRegistry {
  private verified = new Map<string, VerifiedToken>();
  constructor(verified: VerifiedToken[], private src: MetadataSource, private cache: CacheStore) {
    for (const t of verified) this.verified.set(t.contractId, t);
  }
  private lookalike(m: TokenMetadata): boolean {
    const sym = m.symbol.trim().toUpperCase();
    return [...this.verified.values()].some((v) => v.contractId !== m.contractId && v.symbol.toUpperCase() === sym);
  }
  /** Returns null when the address is not a SEP-41 token. Throws InvalidContractIdError on malformed ids. */
  async get(contractId: string): Promise<TokenInfo | null> {
    if (!isContractId(contractId)) throw new InvalidContractIdError(`malformed contract id: ${String(contractId).slice(0, 64)}`);
    const v = this.verified.get(contractId);
    if (v) return { ...v, verificationStatus: "VERIFIED" };
    const hit = await this.cache.get(contractId);
    if (hit !== undefined) return hit === "null" ? null : (JSON.parse(hit) as TokenInfo);
    const meta = await this.src.fetchMetadata(contractId);
    if (!meta || !Number.isInteger(meta.decimals) || meta.decimals < 0 || meta.decimals > 38) {
      await this.cache.set(contractId, "null", NEGATIVE_TTL_MS);
      return null;
    }
    const info: TokenInfo = { ...meta, contractId, verificationStatus: this.lookalike(meta) ? "UNVERIFIED_LOOKALIKE" : "UNVERIFIED" };
    await this.cache.set(contractId, JSON.stringify(info), POSITIVE_TTL_MS);
    return info;
  }
  /** Batch of at most 50 ids; per-id result keeps malformed ids from failing the whole call. */
  async batch(ids: string[]): Promise<Record<string, TokenInfo | null | { error: string }>> {
    if (ids.length > MAX_BATCH) throw new RangeError(`batch limited to ${MAX_BATCH} ids`);
    const out: Record<string, TokenInfo | null | { error: string }> = {};
    await Promise.all([...new Set(ids)].map(async (id) => {
      try { out[id] = await this.get(id); } catch (e) { out[id] = { error: (e as Error).message }; }
    }));
    return out;
  }
}
// HTTP layer (GET /v1/tokens/:contractId, POST /v1/tokens/batch) is a thin wrapper over get()/batch(); not included.
