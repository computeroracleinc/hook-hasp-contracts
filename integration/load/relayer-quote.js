/**
 * k6 load test: POST /v1/relay/quote @ 50 RPS
 *
 * Target: 50 requests/second sustained for 90 seconds.
 * Thresholds:
 *   - p95 response time < 500ms
 *   - error rate < 0.1%
 *
 * Run:
 *   k6 run --env RELAYER_URL=http://localhost:4000 integration/load/relayer-quote.js
 *   k6 run --out json=integration/reports/relayer-quote.json \
 *          --out web-dashboard=export=integration/reports/relayer-quote.html \
 *          integration/load/relayer-quote.js
 */

import http   from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { randomString } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

// ── Target URL ─────────────────────────────────────────────────────────────
const RELAYER_URL = __ENV.RELAYER_URL || 'http://localhost:4000';
const ENDPOINT    = `${RELAYER_URL}/v1/relay/quote`;

// ── Synthetic constants ─────────────────────────────────────────────────────
const USDC_TOKEN   = 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCVU';
const FEE_FORWARDER = 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBSC4';

// ── Custom metrics ─────────────────────────────────────────────────────────
const errorRate    = new Rate('error_rate');
const quoteLatency = new Trend('quote_latency_ms', true);

// ── k6 options ─────────────────────────────────────────────────────────────
export const options = {
  scenarios: {
    relayer_quote: {
      executor:        'constant-arrival-rate',
      rate:            50,          // 50 iterations/second = 50 RPS
      timeUnit:        '1s',
      duration:        '90s',
      preAllocatedVUs: 20,
      maxVUs:          100,
    },
  },
  thresholds: {
    // p95 response time must be under 500ms.
    'quote_latency_ms': ['p(95)<500'],
    // Less than 0.1% of requests may fail.
    'error_rate':       ['rate<0.001'],
    // Also gate on the built-in http_req_duration.
    'http_req_duration': ['p(95)<500'],
    'http_req_failed':   ['rate<0.001'],
  },
};

// ── Test body ──────────────────────────────────────────────────────────────
export default function () {
  // Generate a unique account ID per request to avoid cache effects.
  const accountId = `C${randomString(55, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`;

  const payload = JSON.stringify({
    accountId,
    feeToken:       USDC_TOKEN,
    targetContract: FEE_FORWARDER,
    targetFn:       'transfer',
    targetArgs:     { amount: String(Math.floor(Math.random() * 1_000_000) + 1) },
  });

  const startMs = Date.now();
  const res     = http.post(ENDPOINT, payload, {
    headers: { 'Content-Type': 'application/json' },
    timeout: '5s',
  });
  quoteLatency.add(Date.now() - startMs);

  const ok = check(res, {
    'status is 200':          r => r.status === 200,
    'has quoteId':            r => !!JSON.parse(r.body || '{}').quoteId,
    'has feeAmount':          r => !!JSON.parse(r.body || '{}').feeAmount,
    'response under 500ms':   r => r.timings.duration < 500,
  });

  errorRate.add(!ok);
}

// ── Summary formatter ──────────────────────────────────────────────────────
export function handleSummary(data) {
  const thresholdsPassed = Object.values(data.thresholds ?? {})
    .every(t => !t.ok === false);

  console.log('\n=== Hook-Hasp /v1/relay/quote Load Test Summary ===');
  console.log(`RPS target:          50`);
  console.log(`Duration:            90s`);
  console.log(`Total requests:      ${data.metrics.http_reqs?.values?.count ?? 'N/A'}`);
  console.log(`Error rate:          ${((data.metrics.http_req_failed?.values?.rate ?? 0) * 100).toFixed(3)}%`);
  console.log(`p95 latency (ms):    ${data.metrics.quote_latency_ms?.values?.['p(95)']?.toFixed(1) ?? 'N/A'}`);
  console.log(`p99 latency (ms):    ${data.metrics.quote_latency_ms?.values?.['p(99)']?.toFixed(1) ?? 'N/A'}`);
  console.log(`All thresholds pass: ${thresholdsPassed ? '✓' : '✗'}`);

  return {
    // Write machine-readable JSON for CI artifact collection.
    'integration/reports/relayer-quote-summary.json': JSON.stringify(data, null, 2),
  };
}
