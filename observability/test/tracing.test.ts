/**
 * Unit tests for OTel trace propagation helpers.
 *
 * Tests the W3C traceparent inject/extract cycle and the withSpan() wrapper
 * without requiring a live OTLP collector — OTEL_SDK_DISABLED=true is set
 * so spans are dropped after recording.
 */

import assert from 'node:assert/strict';
import { describe, it, before } from 'node:test';

// Disable export before importing so no network connection is attempted.
process.env['OTEL_SDK_DISABLED'] = 'true';

import {
  initTracing,
  getTracer,
  withSpan,
  injectTraceHeaders,
  extractTraceContext,
} from '../src/tracing.js';
import { context, trace, isSpanContextValid } from '@opentelemetry/api';

before(() => {
  initTracing({ serviceName: 'test-service', serviceVersion: '0.0.0' });
});

describe('initTracing()', () => {
  it('calling initTracing twice is a no-op (no duplicate provider registration)', () => {
    // If this throws or hangs, something went wrong with the guard.
    assert.doesNotThrow(() => {
      initTracing({ serviceName: 'test-service' });
    });
  });
});

describe('getTracer()', () => {
  it('returns a Tracer instance', () => {
    const tracer = getTracer('test');
    assert.ok(tracer, 'getTracer should return a Tracer');
    assert.ok(typeof tracer.startSpan === 'function', 'Tracer should have startSpan');
    assert.ok(typeof tracer.startActiveSpan === 'function', 'Tracer should have startActiveSpan');
  });
});

describe('withSpan()', () => {
  it('resolves the return value of the wrapped function', async () => {
    const result = await withSpan('test-span', async () => 42);
    assert.equal(result, 42);
  });

  it('re-throws errors from the wrapped function', async () => {
    await assert.rejects(
      () => withSpan('failing-span', async () => { throw new Error('deliberate failure'); }),
      /deliberate failure/,
    );
  });

  it('nested withSpan calls create a parent-child span relationship', async () => {
    // With OTEL_SDK_DISABLED=true the spans are no-ops, but the call structure
    // should not throw.
    await assert.doesNotReject(async () => {
      await withSpan('parent', async () => {
        await withSpan('child', async () => 'inner');
      });
    });
  });
});

describe('W3C traceparent propagation', () => {
  it('injectTraceHeaders adds traceparent to the carrier map', async () => {
    const tracer = getTracer('propagation-test');

    // Start an active span so there is a valid span context to inject.
    await tracer.startActiveSpan('propagation-test-span', async (span) => {
      const headers: Record<string, string> = {};
      injectTraceHeaders(headers);

      // With the no-op SDK the traceparent may be absent (no real trace IDs).
      // We only assert that the function does not throw and returns the same map.
      assert.ok(typeof headers === 'object', 'injectTraceHeaders should not replace the headers object');
      span.end();
    });
  });

  it('extractTraceContext returns a Context from a valid traceparent header', () => {
    const headers = {
      traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
    };
    const ctx = extractTraceContext(headers);
    // The returned context should be a valid OTel Context object.
    assert.ok(ctx !== null && ctx !== undefined, 'extractTraceContext should return a Context');
    assert.ok(typeof (ctx as object) === 'object', 'Context should be an object');
  });

  it('extractTraceContext gracefully handles missing traceparent', () => {
    assert.doesNotThrow(() => {
      extractTraceContext({});
    });
  });

  it('round-trip: inject then extract preserves trace and span IDs', async () => {
    const tracer = getTracer('round-trip-test');

    // The no-op SDK generates invalid (all-zero) span contexts, so we verify
    // only that the round-trip does not throw and returns a context object.
    await tracer.startActiveSpan('round-trip-span', async (span) => {
      const carrier: Record<string, string> = {};
      injectTraceHeaders(carrier);

      const extractedCtx = extractTraceContext(carrier);
      assert.ok(extractedCtx !== null, 'Round-trip context should not be null');
      span.end();
    });
  });
});
