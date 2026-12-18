/**
 * k6 load test: GET /v1/accounts/:id/events @ 100 RPS
 *
 * Target: 100 requests/second sustained for 90 seconds.
 * Thresholds:
 *   - p95 response time < 300ms
 *   - error rate < 0.1%
 *
 * Run:
 *   k6 run --env INDEXER_URL=http://localhost:3000 integration/load/account-events.js
 *   k6 run --out json=integration/reports/account-events.json \
 *          --out web-dashboard=export=integration/reports/account-events.html \
 *          integration/load/account-events.js
 */

import http from 'k6/http';
import { check } from 'k6';
import { Rate, Trend } from 'k6/metrics';
import { randomItem } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const INDEXER_URL = __ENV.INDEXER_URL || 'http://localhost:3000';

// Pre-generate a pool of synthetic account IDs to distribute load
// (simulating a real workload reading events for many different accounts).
const ACCOUNT_POOL = Array.from(
  { length: 200 },
  (_, i) => `C${String(i).padStart(55, 'A')}`,
);

// ── Custom metrics ─────────────────────────────────────────────────────────
const errorRate     = new Rate('error_rate');
const eventsLatency = new Trend('events_latency_ms', true);

// ── k6 options ─────────────────────────────────────────────────────────────
export const options = {
  scenarios: {
    account_events: {
      executor:        'constant-arrival-rate',
      rate:            100,
      timeUnit:        '1s',
      duration:        '90s',
      preAllocatedVUs: 30,
      maxVUs:          200,
    },
  },
  thresholds: {
    'events_latency_ms': ['p(95)<300'],
    'error_rate':        ['rate<0.001'],
    'http_req_duration': ['p(95)<300'],
    'http_req_failed':   ['rate<0.001'],
  },
};

// ── Test body ──────────────────────────────────────────────────────────────
export default function () {
  const accountId = randomItem(ACCOUNT_POOL);
  const url       = `${INDEXER_URL}/v1/accounts/${accountId}/events?limit=20&cursor=`;

  const startMs = Date.now();
  const res     = http.get(url, { timeout: '5s' });
  eventsLatency.add(Date.now() - startMs);

  const ok = check(res, {
    'status is 200 or 404':   r => r.status === 200 || r.status === 404,
    'response under 300ms':   r => r.timings.duration < 300,
    'valid JSON body':        r => {
      try { JSON.parse(r.body || ''); return true; } catch { return false; }
    },
  });

  errorRate.add(res.status >= 500);
}

// ── Summary formatter ──────────────────────────────────────────────────────
export function handleSummary(data) {
  console.log('\n=== Hook-Hasp /v1/accounts/:id/events Load Test Summary ===');
  console.log(`RPS target:          100`);
  console.log(`Duration:            90s`);
  console.log(`Total requests:      ${data.metrics.http_reqs?.values?.count ?? 'N/A'}`);
  console.log(`Error rate (5xx):    ${((data.metrics.error_rate?.values?.rate ?? 0) * 100).toFixed(3)}%`);
  console.log(`p95 latency (ms):    ${data.metrics.events_latency_ms?.values?.['p(95)']?.toFixed(1) ?? 'N/A'}`);
  console.log(`p99 latency (ms):    ${data.metrics.events_latency_ms?.values?.['p(99)']?.toFixed(1) ?? 'N/A'}`);

  return {
    'integration/reports/account-events-summary.json': JSON.stringify(data, null, 2),
  };
}
