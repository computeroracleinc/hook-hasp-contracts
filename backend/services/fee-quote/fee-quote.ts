import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_DEVIATION_BPS = 300n; // 3%
export const MAX_STALENESS_MS = 60_000;
const BPS = 10_000n;

/** Exact rational: fee-token base units per 1 stroop. No floats anywhere. */
export interface Rate { num: bigint; den: bigint }
export interface PriceObservation { source: string; rate: Rate; observedAt: number }
export interface PriceFeed { name: string; fetch(token: string): Promise<PriceObservation> }
export class StaticPriceFeed implements PriceFeed {
  constructor(public name: string, public obs: PriceObservation | Error) {}
  async fetch(): Promise<PriceObservation> { if (this.obs instanceof Error) throw this.obs; return this.obs; }
}
/** Port: Soroban `simulateTransaction` result for the candidate call. */
export interface SimulationResult { minResourceFee: bigint; inclusionFee: bigint; cpuInstructions: bigint; readBytes: number; writeBytes: number }
export interface Simulator { simulate(callXdr: string): Promise<SimulationResult> }
/** Port: Redis-compatible quote cache. */
export interface QuoteCache { set(id: string, q: QuoteToken, ttlMs: number): Promise<void>; get(id: string): Promise<QuoteToken | undefined>; delete(id: string): Promise<void> }
export class InMemoryQuoteCache implements QuoteCache {
  m = new Map<string, { q: QuoteToken; exp: number }>();
  constructor(private now: () => number = Date.now) {}
  async set(id: string, q: QuoteToken, ttl: number) { this.m.set(id, { q, exp: this.now() + ttl }); }
  async get(id: string) { const e = this.m.get(id); return e && e.exp > this.now() ? e.q : undefined; }
  async delete(id: string) { this.m.delete(id); }
}

/** Mirrors fee-forwarder GasTierConfig: base_fee + gas*multiplier/1000 using the highest tier with threshold <= gas. */
export interface GasTierConfig { baseFee: bigint; tierThresholds: bigint[]; tierMultipliers: bigint[] }
export function tieredRefund(c: GasTierConfig | undefined, gasUsed: bigint): bigint {
  if (!c) return 0n;
  let m = c.tierMultipliers[0] ?? 0n;
  c.tierThresholds.forEach((t, i) => { if (gasUsed >= t) m = c.tierMultipliers[i] ?? m; });
  return c.baseFee + (gasUsed * m) / 1000n;
}

export class QuoteError extends Error { constructor(public status: 400 | 404 | 409 | 503, public code: string, m: string) { super(m); } }

export const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Return the median rate after staleness + divergence checks. Fails safe with 503. */
export function aggregateRates(obs: PriceObservation[], now: number, maxDevBps = MAX_DEVIATION_BPS, maxStaleMs = MAX_STALENESS_MS): Rate {
  const fresh = obs.filter(o => now - o.observedAt <= maxStaleMs && o.rate.num > 0n && o.rate.den > 0n);
  if (fresh.length < 2) throw new QuoteError(503, 'PRICE_FEEDS_UNAVAILABLE', 'fewer than two fresh price sources');
  const cmp = (a: Rate, b: Rate) => { const l = a.num * b.den, r = b.num * a.den; return l < r ? -1 : l > r ? 1 : 0; };
  const sorted = [...fresh].sort((a, b) => cmp(a.rate, b.rate)).map(o => o.rate);
  const lo = sorted[0], hi = sorted[sorted.length - 1];
  // (hi - lo) / lo > maxDev  <=>  (hi*lo.den - lo*hi.den) * BPS > maxDev * lo.num*hi.den
  if ((hi.num * lo.den - lo.num * hi.den) * BPS > maxDevBps * lo.num * hi.den) throw new QuoteError(503, 'PRICE_FEEDS_DIVERGED', 'price sources diverge beyond threshold');
  const n = sorted.length;
  if (n % 2) return sorted[(n - 1) / 2];
  const a = sorted[n / 2 - 1], b = sorted[n / 2];
  return { num: a.num * b.den + b.num * a.den, den: 2n * a.den * b.den };
}
/** Convert stroops to token base units, rounding UP (never undercharge). Token decimals are encoded in the rate itself. */
export const stroopsToToken = (stroops: bigint, r: Rate) => ceilDiv(stroops * r.num, r.den);

export interface QuoteToken { quoteId: string; feeToken: string; feeAmount: bigint; recommendedMaxFeeCap: bigint; expiresAtLedger: number; mac: string }
export interface QuoteConfig { marginBps: bigint; volatilityBufferBps: bigint; capMultiplierBps: bigint; ttlLedgers: number; ledgerMs: number; hmacKey: Buffer; tokens: Record<string, { decimals: number; enabled: boolean }>; gasTier?: GasTierConfig }

const macOf = (k: Buffer, q: Omit<QuoteToken, 'mac'>) => createHmac('sha256', k).update(`${q.quoteId}|${q.feeToken}|${q.feeAmount}|${q.recommendedMaxFeeCap}|${q.expiresAtLedger}`).digest('hex');

export class FeeQuoteEngine {
  private n = 0;
  constructor(private sim: Simulator, private feeds: PriceFeed[], private cache: QuoteCache, private cfg: QuoteConfig,
    private ledger: () => Promise<number>, private now: () => number = Date.now) {}

  async quote(callXdr: string, feeToken: string): Promise<QuoteToken> {
    const t = this.cfg.tokens[feeToken];
    if (!t || !t.enabled) throw new QuoteError(400, 'FEE_TOKEN_DISABLED', 'fee token not approved');
    const s = await this.sim.simulate(callXdr);
    const obs: PriceObservation[] = [];
    for (const f of this.feeds) { try { obs.push(await f.fetch(feeToken)); } catch { /* failover: skip a failing source */ } }
    const rate = aggregateRates(obs, this.now());
    // Stroops owed by the relayer, minus nothing: tier refund is added on top as the contract's gas-based component.
    const base = s.minResourceFee + s.inclusionFee + tieredRefund(this.cfg.gasTier, s.cpuInstructions);
    const withMargin = ceilDiv(base * (BPS + this.cfg.marginBps + this.cfg.volatilityBufferBps), BPS);
    const feeAmount = stroopsToToken(withMargin, rate);
    const recommendedMaxFeeCap = ceilDiv(feeAmount * this.cfg.capMultiplierBps, BPS);
    const quoteId = `q-${this.now()}-${++this.n}`;
    const expiresAtLedger = (await this.ledger()) + this.cfg.ttlLedgers;
    const body = { quoteId, feeToken, feeAmount, recommendedMaxFeeCap, expiresAtLedger };
    const q: QuoteToken = { ...body, mac: macOf(this.cfg.hmacKey, body) };
    await this.cache.set(quoteId, q, this.cfg.ttlLedgers * this.cfg.ledgerMs);
    return q;
  }
  /** Used by /v1/relay/submit: MAC must match, quote must be cached, unexpired, and fee token/amount unchanged. */
  async verify(q: QuoteToken): Promise<QuoteToken> {
    const exp = Buffer.from(macOf(this.cfg.hmacKey, q)), got = Buffer.from(q.mac);
    if (exp.length !== got.length || !timingSafeEqual(exp, got)) throw new QuoteError(400, 'QUOTE_INVALID', 'bad quote signature');
    const cached = await this.cache.get(q.quoteId);
    if (!cached) throw new QuoteError(409, 'QUOTE_EXPIRED', 'quote unknown or expired');
    if ((await this.ledger()) > cached.expiresAtLedger) throw new QuoteError(409, 'QUOTE_EXPIRED', 'quote expired');
    return cached;
  }
}
