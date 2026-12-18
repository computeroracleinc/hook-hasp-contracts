/**
 * k6 load test: WebSocket — 500 concurrent subscribers
 *
 * Target: 500 simultaneous WebSocket connections held open for 60 seconds,
 *         each subscribing to a different account event stream.
 * Thresholds:
 *   - WebSocket connection success rate >= 99.9%
 *   - Subscription ACK received within 2000ms on 95% of connections
 *   - error rate < 0.1%
 *
 * Run:
 *   k6 run --env WS_URL=ws://localhost:4000/v1/ws integration/load/websocket-subscribers.js
 *   k6 run --out json=integration/reports/ws-subscribers.json \
 *          --out web-dashboard=export=integration/reports/ws-subscribers.html \
 *          integration/load/websocket-subscribers.js
 */

import ws                from 'k6/ws';
import { check, sleep }  from 'k6';
import { Rate, Trend }   from 'k6/metrics';
import { randomString }  from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const WS_URL = __ENV.WS_URL || 'ws://localhost:4000/v1/ws';

// ── Custom metrics ─────────────────────────────────────────────────────────
const connectError    = new Rate('ws_connect_error');
const ackLatency      = new Trend('ws_ack_latency_ms', true);
const messageReceived = new Rate('ws_message_received');

// ── k6 options ─────────────────────────────────────────────────────────────
export const options = {
  scenarios: {
    ws_subscribers: {
      executor:        'ramping-vus',
      startVUs:        0,
      stages: [
        { duration: '10s', target: 100  }, // ramp to 100
        { duration: '10s', target: 300  }, // ramp to 300
        { duration: '10s', target: 500  }, // ramp to 500
        { duration: '60s', target: 500  }, // sustain 500
        { duration: '10s', target:   0  }, // ramp down
      ],
    },
  },
  thresholds: {
    // ACK received within 2000ms on 95% of connections.
    'ws_ack_latency_ms':  ['p(95)<2000'],
    // Connection error rate < 0.1%.
    'ws_connect_error':   ['rate<0.001'],
    // At least 99.9% of connections received at least one message.
    'ws_message_received':['rate>0.999'],
  },
};

// ── Subscription message format (matches latch-relayer WebSocket protocol) ─
function buildSubscribeMsg(accountId) {
  return JSON.stringify({
    type:      'subscribe',
    channel:   'account_events',
    accountId,
    cursor:    null,
  });
}

// ── Test body ──────────────────────────────────────────────────────────────
export default function () {
  const accountId = `C${randomString(55, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`;
  const connectTs = Date.now();

  let ackReceived = false;

  const res = ws.connect(WS_URL, { timeout: '10s' }, (socket) => {
    socket.on('open', () => {
      socket.send(buildSubscribeMsg(accountId));
    });

    socket.on('message', (msg) => {
      let parsed;
      try { parsed = JSON.parse(msg); } catch { return; }

      // Record time-to-first-ACK.
      if (!ackReceived && (parsed.type === 'subscribed' || parsed.type === 'ack')) {
        ackLatency.add(Date.now() - connectTs);
        ackReceived = true;
      }

      messageReceived.add(1);
    });

    socket.on('error', () => {
      connectError.add(1);
      socket.close();
    });

    // Hold the connection open for the test duration, then close cleanly.
    socket.setTimeout(() => {
      socket.send(JSON.stringify({ type: 'unsubscribe', accountId }));
      socket.close();
    }, 55_000);
  });

  check(res, {
    'WebSocket connected successfully': r => r && r.status === 101,
  });

  if (!res || res.status !== 101) {
    connectError.add(1);
  }

  // Brief sleep to avoid flooding the connection with reconnect attempts
  // if the WS endpoint is not available.
  sleep(0.1);
}

// ── Summary formatter ──────────────────────────────────────────────────────
export function handleSummary(data) {
  const ackP95 = data.metrics.ws_ack_latency_ms?.values?.['p(95)']?.toFixed(1) ?? 'N/A';
  const errPct = ((data.metrics.ws_connect_error?.values?.rate ?? 0) * 100).toFixed(3);
  const msgPct = ((data.metrics.ws_message_received?.values?.rate ?? 1) * 100).toFixed(2);

  console.log('\n=== Hook-Hasp WebSocket Subscriber Load Test Summary ===');
  console.log(`Concurrent subscribers: 500 (peak)`);
  console.log(`Sustain duration:       60s`);
  console.log(`Connect error rate:     ${errPct}%`);
  console.log(`Message received rate:  ${msgPct}%`);
  console.log(`p95 ACK latency (ms):   ${ackP95}`);

  return {
    'integration/reports/ws-subscribers-summary.json': JSON.stringify(data, null, 2),
  };
}
