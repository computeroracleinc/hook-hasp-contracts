/**
 * Prometheus golden-signal metrics for Hook-Hasp backend services.
 *
 * Uses prom-client. A single shared Registry is created here and exported;
 * all services register their own counters/histograms against it, then call
 * the express/HTTP handler returned by metricsHandler() to expose /metrics.
 *
 * Golden signals defined here:
 *   http_request_duration_seconds   — by route, method, status
 *   soroban_rpc_call_duration_seconds — by rpc_method, upstream, outcome
 *   relayer_submissions_total        — by status, fee_token
 *   indexer_ledger_lag               — chain tip minus last indexed ledger
 *   executor_xlm_balance             — executor account XLM balance (lumens)
 *   fee_forwarder_circuit_breaker_paused — 1 when paused, 0 when active
 *
 * Usage:
 *   import { metrics, metricsHandler } from '@hook-hasp/observability';
 *
 *   // Record an HTTP request:
 *   metrics.httpRequestDuration
 *     .labels({ route: '/v1/relay/quote', method: 'POST', status: '200' })
 *     .observe(durationSeconds);
 *
 *   // Expose /metrics:
 *   app.get('/metrics', metricsHandler());
 */

import {
  Registry,
  Histogram,
  Counter,
  Gauge,
  collectDefaultMetrics,
} from 'prom-client';

// ── Shared registry ────────────────────────────────────────────────────────

export const registry = new Registry();

// Collect Node.js default metrics (event loop lag, GC, heap, etc.) into our
// registry so they appear alongside service-specific metrics.
collectDefaultMetrics({ register: registry });

// ── http_request_duration_seconds ──────────────────────────────────────────

export const httpRequestDuration = new Histogram({
  name:    'http_request_duration_seconds',
  help:    'HTTP request latency in seconds, broken down by route, method, and status code.',
  labelNames: ['route', 'method', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

// ── soroban_rpc_call_duration_seconds ──────────────────────────────────────

export const sorobanRpcCallDuration = new Histogram({
  name:    'soroban_rpc_call_duration_seconds',
  help:    'Soroban RPC call latency in seconds, broken down by JSON-RPC method, upstream host, and outcome.',
  labelNames: ['rpc_method', 'upstream', 'outcome'],  // outcome: success | error | timeout
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});

// ── relayer_submissions_total ─────────────────────────────────────────────

export const relayerSubmissionsTotal = new Counter({
  name:    'relayer_submissions_total',
  help:    'Total gasless transaction forward submissions, by final status and fee token.',
  labelNames: ['status', 'fee_token'],  // status: submitted | confirmed | failed
  registers: [registry],
});

// ── indexer_ledger_lag ────────────────────────────────────────────────────

export const indexerLedgerLag = new Gauge({
  name:    'indexer_ledger_lag',
  help:    'Number of ledgers the event indexer is behind the current chain tip. 0 = fully caught up.',
  registers: [registry],
});

// ── executor_xlm_balance ─────────────────────────────────────────────────

export const executorXlmBalance = new Gauge({
  name:    'executor_xlm_balance',
  help:    'XLM balance of the gasless executor account in lumens. Alert when below minimum reserve.',
  labelNames: ['executor_address'],
  registers: [registry],
});

// ── fee_forwarder_circuit_breaker_paused ──────────────────────────────────

export const feeForwarderCircuitBreakerPaused = new Gauge({
  name:    'fee_forwarder_circuit_breaker_paused',
  help:    '1 when the fee forwarder circuit breaker is paused (halted), 0 when active.',
  registers: [registry],
});

// ── Convenience bundle ────────────────────────────────────────────────────

/** All golden-signal metrics in one object for easy import. */
export const metrics = {
  httpRequestDuration,
  sorobanRpcCallDuration,
  relayerSubmissionsTotal,
  indexerLedgerLag,
  executorXlmBalance,
  feeForwarderCircuitBreakerPaused,
} as const;

// ── /metrics handler ──────────────────────────────────────────────────────

/**
 * Returns a minimal async request handler compatible with Express, Fastify,
 * and Node's raw http.IncomingMessage / http.ServerResponse.
 *
 * Express usage:
 *   app.get('/metrics', metricsHandler());
 *
 * Raw http.Server usage:
 *   const handler = metricsHandler();
 *   http.createServer((req, res) => {
 *     if (req.url === '/metrics') { handler(req, res); return; }
 *   });
 */
export function metricsHandler() {
  return async (
    _req: unknown,
    res: { setHeader(k: string, v: string): void; end(body: string): void; statusCode: number },
  ): Promise<void> => {
    const output = await registry.metrics();
    res.statusCode = 200;
    res.setHeader('Content-Type', registry.contentType);
    res.end(output);
  };
}
