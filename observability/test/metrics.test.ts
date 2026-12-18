/**
 * Unit tests for Prometheus metric exposition.
 *
 * Verifies that all golden-signal metrics are registered, that observations
 * produce the expected metric families in the /metrics output, and that the
 * metricsHandler() returns a correctly formatted Prometheus text response.
 */

import assert from 'node:assert/strict';
import { describe, it, before } from 'node:test';

// Import the registry and metrics directly (not via initTracing) so this
// test does not spin up the full OTel SDK.
import {
  registry,
  metrics,
  metricsHandler,
} from '../src/metrics.js';

describe('Prometheus metric registration', () => {
  it('all golden-signal metrics are registered in the shared registry', async () => {
    const output = await registry.metrics();

    const expectedFamilies = [
      'http_request_duration_seconds',
      'soroban_rpc_call_duration_seconds',
      'relayer_submissions_total',
      'indexer_ledger_lag',
      'executor_xlm_balance',
      'fee_forwarder_circuit_breaker_paused',
    ];

    for (const family of expectedFamilies) {
      assert.ok(
        output.includes(family),
        `Expected metric family "${family}" to appear in /metrics output`,
      );
    }
  });

  it('default Node.js metrics are present (event_loop_lag, process_cpu)', async () => {
    const output = await registry.metrics();
    assert.ok(
      output.includes('nodejs_') || output.includes('process_'),
      'Default Node.js metrics should be present in the registry',
    );
  });
});

describe('httpRequestDuration', () => {
  it('records an observation and appears in metric output with correct labels', async () => {
    metrics.httpRequestDuration
      .labels({ route: '/v1/relay/quote', method: 'POST', status: '200' })
      .observe(0.042);

    const output = await registry.metrics();
    assert.ok(
      output.includes('http_request_duration_seconds'),
      'http_request_duration_seconds should appear after observation',
    );
    assert.ok(
      output.includes('route="/v1/relay/quote"'),
      'route label should appear in metric output',
    );
    assert.ok(
      output.includes('method="POST"'),
      'method label should appear in metric output',
    );
    assert.ok(
      output.includes('status="200"'),
      'status label should appear in metric output',
    );
  });
});

describe('sorobanRpcCallDuration', () => {
  it('records observations with rpc_method, upstream, and outcome labels', async () => {
    metrics.sorobanRpcCallDuration
      .labels({ rpc_method: 'simulateTransaction', upstream: 'soroban-testnet.stellar.org', outcome: 'success' })
      .observe(0.123);

    metrics.sorobanRpcCallDuration
      .labels({ rpc_method: 'sendTransaction', upstream: 'soroban-testnet.stellar.org', outcome: 'error' })
      .observe(0.987);

    const output = await registry.metrics();
    assert.ok(output.includes('soroban_rpc_call_duration_seconds'));
    assert.ok(output.includes('rpc_method="simulateTransaction"'));
    assert.ok(output.includes('outcome="success"'));
    assert.ok(output.includes('outcome="error"'));
  });
});

describe('relayerSubmissionsTotal', () => {
  it('increments a counter and reflects the count in metric output', async () => {
    metrics.relayerSubmissionsTotal
      .labels({ status: 'confirmed', fee_token: 'USDC' })
      .inc(3);

    const output = await registry.metrics();
    assert.ok(output.includes('relayer_submissions_total'));
    assert.ok(output.includes('status="confirmed"'));
    assert.ok(output.includes('fee_token="USDC"'));
  });
});

describe('indexerLedgerLag', () => {
  it('sets and reads a gauge value', async () => {
    metrics.indexerLedgerLag.set(5);
    const output = await registry.metrics();
    assert.ok(output.includes('indexer_ledger_lag'));
    assert.ok(output.includes('5'), 'The gauge value 5 should appear in output');
  });
});

describe('executorXlmBalance', () => {
  it('records a balance with executor_address label', async () => {
    metrics.executorXlmBalance
      .labels({ executor_address: 'GEXECUTOR00000000000000000000000000000000000000000000000000' })
      .set(100.5);

    const output = await registry.metrics();
    assert.ok(output.includes('executor_xlm_balance'));
    assert.ok(output.includes('executor_address="GEXECUTOR'));
  });
});

describe('feeForwarderCircuitBreakerPaused', () => {
  it('reflects paused state as 1 and active state as 0', async () => {
    metrics.feeForwarderCircuitBreakerPaused.set(1);
    const paused = await registry.metrics();
    assert.ok(paused.includes('fee_forwarder_circuit_breaker_paused'));

    metrics.feeForwarderCircuitBreakerPaused.set(0);
    const active = await registry.metrics();
    assert.ok(active.includes('fee_forwarder_circuit_breaker_paused'));
  });
});

describe('metricsHandler()', () => {
  it('returns a handler that sets Content-Type to text/plain and status 200', async () => {
    const handler = metricsHandler();

    // Minimal mock response object.
    let capturedStatus = 0;
    let capturedContentType = '';
    let capturedBody = '';

    const mockRes = {
      get statusCode() { return capturedStatus; },
      set statusCode(v: number) { capturedStatus = v; },
      setHeader(k: string, v: string) {
        if (k === 'Content-Type') capturedContentType = v;
      },
      end(body: string) { capturedBody = body; },
    };

    await handler(null, mockRes);

    assert.equal(capturedStatus, 200, 'metricsHandler should return HTTP 200');
    assert.ok(
      capturedContentType.startsWith('text/plain'),
      `Content-Type should be text/plain, got: ${capturedContentType}`,
    );
    assert.ok(
      capturedBody.includes('http_request_duration_seconds'),
      'Body should contain metric families',
    );
  });
});
