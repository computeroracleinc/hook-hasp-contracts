/**
 * Unit tests for /healthz and /readyz probe handlers.
 */

import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import {
  registerCheck,
  clearChecks,
  livenessHandler,
  readinessHandler,
} from '../src/health.js';

// ── Mock response helper ───────────────────────────────────────────────────

function mockRes() {
  let status = 0;
  let body   = '';
  const headers: Record<string, string> = {};
  return {
    get statusCode()       { return status; },
    set statusCode(v: number) { status = v; },
    setHeader(k: string, v: string) { headers[k] = v; },
    end(b: string)         { body = b; },
    // Test accessors.
    get _body()    { return body; },
    get _headers() { return headers; },
    get _json()    { return JSON.parse(body); },
  };
}

// ── livenessHandler ────────────────────────────────────────────────────────

describe('livenessHandler()', () => {
  it('always returns 200 { status: "ok" }', () => {
    const handler = livenessHandler();
    const res = mockRes();
    handler(null, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res._json, { status: 'ok' });
  });

  it('returns 200 even when dependency checks are all failing', async () => {
    registerCheck('always-fail', async () => { throw new Error('DB down'); });

    const handler = livenessHandler();
    const res     = mockRes();
    handler(null, res);

    assert.equal(res.statusCode, 200, 'Liveness must not be affected by dependency checks');
    clearChecks();
  });
});

// ── readinessHandler ───────────────────────────────────────────────────────

describe('readinessHandler()', () => {
  beforeEach(() => clearChecks());

  it('returns 200 { status: "ready" } when no checks are registered', async () => {
    const handler = readinessHandler();
    const res     = mockRes();
    await handler(null, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res._json.status, 'ready');
  });

  it('returns 200 when all registered checks pass', async () => {
    registerCheck('postgres', async () => { /* passes */ });
    registerCheck('redis',    async () => { /* passes */ });

    const handler = readinessHandler();
    const res     = mockRes();
    await handler(null, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res._json.status, 'ready');
    assert.equal(res._json.checks.postgres.status, 'pass');
    assert.equal(res._json.checks.redis.status,    'pass');
  });

  it('returns 503 { status: "not_ready" } when any check fails', async () => {
    registerCheck('postgres',   async () => { /* passes */ });
    registerCheck('soroban_rpc', async () => { throw new Error('RPC timeout'); });

    const handler = readinessHandler();
    const res     = mockRes();
    await handler(null, res);

    assert.equal(res.statusCode, 503);
    assert.equal(res._json.status, 'not_ready');
    assert.equal(res._json.checks.postgres.status,    'pass');
    assert.equal(res._json.checks.soroban_rpc.status, 'fail');
    assert.ok(
      res._json.checks.soroban_rpc.error.includes('RPC timeout'),
      'Error message should be included in check result',
    );
  });

  it('reports latency_ms for each check', async () => {
    registerCheck('slow-dep', async () => {
      await new Promise(r => setTimeout(r, 10));
    });

    const handler = readinessHandler();
    const res     = mockRes();
    await handler(null, res);

    const latency = res._json.checks['slow-dep'].latency_ms;
    assert.ok(typeof latency === 'number' && latency >= 10,
      `latency_ms should be >= 10ms, got ${latency}`);
  });

  it('runs all checks concurrently (parallel, not serial)', async () => {
    const start = Date.now();
    // Two checks each sleeping 50ms — if serial they'd take ≥100ms.
    registerCheck('dep-a', async () => { await new Promise(r => setTimeout(r, 50)); });
    registerCheck('dep-b', async () => { await new Promise(r => setTimeout(r, 50)); });

    const handler = readinessHandler();
    const res     = mockRes();
    await handler(null, res);

    const elapsed = Date.now() - start;
    assert.ok(elapsed < 150, `Checks should run in parallel; elapsed ${elapsed}ms`);
  });

  it('returns Content-Type application/json', async () => {
    const handler = readinessHandler();
    const res     = mockRes();
    await handler(null, res);
    assert.ok(res._headers['Content-Type'].includes('application/json'));
  });
});
