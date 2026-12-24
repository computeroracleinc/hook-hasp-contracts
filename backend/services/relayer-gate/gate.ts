// Anti-griefing gate for latch-relayer (#253): structural pre-checks (zero RPC),
// tiered sliding-window rate limits, failure-penalty cooldowns. Redis and clock are ports.

export type Route = "quote" | "submit";
export interface RelayRequest {
  ip: string; apiKey?: string; smartAccount: string; route: Route;
  xdr: string; feeToken: string; signatureExpirationLedger: number; maxFee: bigint;
}
export interface GateConfig {
  maxPayloadSize: number; enabledFeeTokens: Set<string>; currentLedger: () => number;
  limits: Record<"ip" | "account" | "apiKey", Record<Route, { limit: number; windowMs: number }>>;
  cooldownBaseMs: number; cooldownMaxMs: number; failuresBeforeCooldown: number; minSamplesForRatio: number; maxFailRatio: number;
}
/** Port: sliding-window counter (Redis ZSET in production). */
export interface WindowStore { hit(key: string, windowMs: number, nowMs: number): Promise<{ count: number; oldestMs: number }> }
/** Port: structured audit sink. */
export interface AuditLog { write(event: Record<string, unknown>): void }

export type Decision =
  | { ok: true }
  | { ok: false; status: 400 | 429; reason: string; headers?: Record<string, string> };

export class MemoryWindowStore implements WindowStore {
  private m = new Map<string, number[]>();
  async hit(key: string, windowMs: number, nowMs: number) {
    const a = (this.m.get(key) ?? []).filter((t) => t > nowMs - windowMs);
    a.push(nowMs); this.m.set(key, a);
    return { count: a.length, oldestMs: a[0] };
  }
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function crc16xmodem(b: number[]): number {
  let crc = 0;
  for (const x of b) { crc ^= x << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return crc;
}
/** Validates a G/C strkey: charset, length 56, version byte and CRC16 checksum. */
export function isValidStrkey(s: unknown): boolean {
  if (typeof s !== "string" || !/^[GC][A-Z2-7]{55}$/.test(s)) return false;
  let bits = 0, val = 0; const out: number[] = [];
  for (const ch of s) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { bits -= 8; out.push((val >> bits) & 0xff); } }
  if (out.length !== 35) return false;
  const data = out.slice(0, 33), crc = out[33] | (out[34] << 8);
  return crc16xmodem(data) === crc && data[0] === (s[0] === "G" ? 6 << 3 : 2 << 3);
}

/** Structural checks only: no RPC, no I/O. */
export function validateStructure(r: RelayRequest, c: GateConfig): string | null {
  if (typeof r.xdr !== "string" || r.xdr.length === 0) return "empty_xdr";
  if (r.xdr.length > c.maxPayloadSize) return "payload_too_large";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(r.xdr)) return "xdr_not_base64";
  if (!isValidStrkey(r.smartAccount)) return "bad_smart_account";
  if (!c.enabledFeeTokens.has(r.feeToken)) return "fee_token_disabled";
  if (!Number.isInteger(r.signatureExpirationLedger) || r.signatureExpirationLedger <= c.currentLedger()) return "signature_expired";
  if (typeof r.maxFee !== "bigint" || r.maxFee <= 0n) return "non_positive_fee_cap";
  return null;
}

interface FailState { total: number; failed: number; streak: number; cooldownUntil: number; level: number }

export class RelayerGate {
  private fails = new Map<string, FailState>();
  constructor(private c: GateConfig, private store: WindowStore, private now: () => number, private audit: AuditLog) {}

  async check(r: RelayRequest): Promise<Decision> {
    const bad = validateStructure(r, this.c);
    if (bad) { this.audit.write({ event: "reject_structural", reason: bad, ip: r.ip, account: r.smartAccount }); return { ok: false, status: 400, reason: bad }; }
    const now = this.now();
    for (const k of [`ip:${r.ip}`, `account:${r.smartAccount}`]) {
      const f = this.fails.get(k);
      if (f && f.cooldownUntil > now) return this.limited("cooldown", Math.ceil((f.cooldownUntil - now) / 1000), 0, f.cooldownUntil, k);
    }
    const tiers: Array<["ip" | "account" | "apiKey", string | undefined]> = [["ip", r.ip], ["account", r.smartAccount], ["apiKey", r.apiKey]];
    for (const [tier, id] of tiers) {
      if (!id) continue;
      const { limit, windowMs } = this.c.limits[tier][r.route];
      const { count, oldestMs } = await this.store.hit(`rl:${tier}:${r.route}:${id}`, windowMs, now);
      if (count > limit) return this.limited(`rate_limit_${tier}`, Math.max(1, Math.ceil((oldestMs + windowMs - now) / 1000)), limit, oldestMs + windowMs, `${tier}:${id}`);
    }
    return { ok: true };
  }

  /** Call after the (expensive) simulation completes. Reverts escalate exponential cooldowns. */
  recordSimulation(r: Pick<RelayRequest, "ip" | "smartAccount">, success: boolean): void {
    const now = this.now();
    for (const k of [`ip:${r.ip}`, `account:${r.smartAccount}`]) {
      const f = this.fails.get(k) ?? { total: 0, failed: 0, streak: 0, cooldownUntil: 0, level: 0 };
      f.total++;
      if (success) f.streak = 0; else { f.failed++; f.streak++; }
      const ratioBad = f.total >= this.c.minSamplesForRatio && f.failed / f.total > this.c.maxFailRatio;
      if (!success && (f.streak >= this.c.failuresBeforeCooldown || ratioBad)) {
        const ms = Math.min(this.c.cooldownBaseMs * 2 ** f.level, this.c.cooldownMaxMs);
        f.level++; f.cooldownUntil = now + ms; f.streak = 0;
        this.audit.write({ event: "cooldown_applied", key: k, durationMs: ms, level: f.level, failed: f.failed, total: f.total });
      }
      this.fails.set(k, f);
    }
  }

  private limited(reason: string, retryAfter: number, limit: number, resetMs: number, key: string): Decision {
    this.audit.write({ event: "rate_limited", reason, key });
    return { ok: false, status: 429, reason, headers: {
      "Retry-After": String(retryAfter), "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(Math.ceil(resetMs / 1000)) } };
  }
}
