import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateRates, FeeQuoteEngine, InMemoryQuoteCache, QuoteError, StaticPriceFeed, stroopsToToken, tieredRefund, QuoteConfig } from './fee-quote';

const NOW = 1_000_000;
const obs = (source: string, num: bigint, den: bigint, at = NOW) => ({ source, rate: { num, den }, observedAt: at });
const sim = { simulate: async () => ({ minResourceFee: 100_000n, inclusionFee: 100n, cpuInstructions: 5_000_000n, readBytes: 10, writeBytes: 5 }) };
const cfg = (o: Partial<QuoteConfig> = {}): QuoteConfig => ({ marginBps: 500n, volatilityBufferBps: 200n, capMultiplierBps: 15_000n, ttlLedgers: 10, ledgerMs: 5000, hmacKey: Buffer.from('test-hmac-key'),
  tokens: { USDC: { decimals: 7, enabled: true }, OFF: { decimals: 7, enabled: false } }, ...o });
const mk = (feeds: StaticPriceFeed[], c = cfg()) => new FeeQuoteEngine(sim, feeds, new InMemoryQuoteCache(() => NOW), c, async () => 500, () => NOW);

test('decimal conversion rounds up for 6/7/18 decimals', () => {
  // 1 XLM = 1e7 stroops = 0.1 token -> token units per stroop = 10^(d-7) * 0.1 / 1 = 10^d / 1e8
  for (const d of [6, 7, 18]) {
    const r = { num: 10n ** BigInt(d), den: 10n ** 8n };
    assert.equal(stroopsToToken(10n ** 8n, r), 10n ** BigInt(d));
  }
  assert.equal(stroopsToToken(1n, { num: 1n, den: 100n }), 1n); // ceil
});
test('median of three, failover on thrown feed', async () => {
  assert.deepEqual(aggregateRates([obs('a', 100n, 1n), obs('b', 101n, 1n), obs('c', 102n, 1n)], NOW), { num: 101n, den: 1n });
  const e = mk([new StaticPriceFeed('a', new Error('down')), new StaticPriceFeed('b', obs('b', 100n, 1n)), new StaticPriceFeed('c', obs('c', 101n, 1n))]);
  assert.ok((await e.quote('xdr', 'USDC')).feeAmount > 0n);
});
test('stale and diverging feeds fail safe with 503', async () => {
  assert.throws(() => aggregateRates([obs('a', 100n, 1n, NOW - 61_000), obs('b', 100n, 1n)], NOW), (e: QuoteError) => e.status === 503);
  assert.throws(() => aggregateRates([obs('a', 100n, 1n), obs('b', 104n, 1n)], NOW), (e: QuoteError) => e.code === 'PRICE_FEEDS_DIVERGED');
  assert.doesNotThrow(() => aggregateRates([obs('a', 100n, 1n), obs('b', 103n, 1n)], NOW));
  await assert.rejects(mk([new StaticPriceFeed('a', obs('a', 1n, 1n))]).quote('x', 'USDC'), (e: QuoteError) => e.status === 503);
});
test('tiered refund matches contract formula', () => {
  const c = { baseFee: 10n, tierThresholds: [0n, 1000n, 5000n], tierMultipliers: [1n, 2n, 4n] };
  assert.equal(tieredRefund(c, 999n), 10n);           // 999*1/1000 = 0
  assert.equal(tieredRefund(c, 6000n), 10n + 24n);
  assert.equal(tieredRefund(undefined, 6000n), 0n);
});
test('quote amount, MAC verification and tamper rejection', async () => {
  const e = mk([new StaticPriceFeed('a', obs('a', 1n, 10n)), new StaticPriceFeed('b', obs('b', 1n, 10n))]);
  const q = await e.quote('xdr', 'USDC');
  // base 100100 stroops * 1.07 = 107107 (ceil) ; rate 1/10 -> ceil(10710.7) = 10711
  assert.equal(q.feeAmount, 10_711n);
  assert.equal(q.recommendedMaxFeeCap, 16_067n);
  assert.deepEqual(await e.verify(q), q);
  await assert.rejects(e.verify({ ...q, feeAmount: 1n }), (x: QuoteError) => x.code === 'QUOTE_INVALID');
  await assert.rejects(mk([]).quote('x', 'OFF'), (x: QuoteError) => x.code === 'FEE_TOKEN_DISABLED');
});
