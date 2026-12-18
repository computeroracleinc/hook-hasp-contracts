/**
 * OpenTelemetry tracing bootstrap for Hook-Hasp backend services.
 *
 * Call initTracing() once, as early as possible in the service entry point
 * (before any other imports that make network calls), to register the global
 * TracerProvider and start exporting spans.
 *
 * Propagation:
 *   - W3C TraceContext (traceparent / tracestate) over HTTP.
 *   - W3C Baggage.
 *   - Propagators are set globally so any downstream HTTP client or Redis
 *     client that injects/extracts from carrier maps will interoperate.
 *
 * Export:
 *   - OTLP/HTTP to OTEL_EXPORTER_OTLP_ENDPOINT (default: http://localhost:4318).
 *   - Falls back to a no-op exporter when OTEL_SDK_DISABLED=true (useful
 *     for unit tests that don't want side-effects).
 *
 * Usage:
 *   // service entry point — must be first
 *   import { initTracing } from '@hook-hasp/observability';
 *   initTracing({ serviceName: 'latch-relayer', serviceVersion: '1.0.0' });
 *
 *   // anywhere in the codebase
 *   import { getTracer } from '@hook-hasp/observability';
 *   const tracer = getTracer('relay-quote');
 *   const span   = tracer.startSpan('simulate_transaction');
 *   // ... work ...
 *   span.end();
 */

import {
  trace,
  context,
  propagation,
  SpanStatusCode,
  type Tracer,
  type Span,
  type Context,
  type TextMapGetter,
  type TextMapSetter,
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { CompositePropagator, W3CBaggagePropagator } from '@opentelemetry/core';
import { NodeSDK }                   from '@opentelemetry/sdk-node';
import { OTLPTraceExporter }         from '@opentelemetry/exporter-trace-otlp-http';
import { Resource }                  from '@opentelemetry/resources';
import {
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import {
  ConsoleSpanExporter,
  InMemorySpanExporter,
} from '@opentelemetry/sdk-trace-base';

export interface TracingConfig {
  serviceName:    string;
  serviceVersion?: string;
  /** OTLP endpoint. Defaults to OTEL_EXPORTER_OTLP_ENDPOINT or http://localhost:4318. */
  otlpEndpoint?:  string;
  /** Use ConsoleSpanExporter instead of OTLP (local debugging). */
  consoleExport?: boolean;
}

let sdk: NodeSDK | null = null;

/**
 * Initialise the OTel SDK and register the global TracerProvider.
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export function initTracing(config: TracingConfig): void {
  if (sdk) return; // already initialised

  const disabled = process.env['OTEL_SDK_DISABLED'] === 'true';

  const resource = new Resource({
    [SEMRESATTRS_SERVICE_NAME]:    config.serviceName,
    [SEMRESATTRS_SERVICE_VERSION]: config.serviceVersion ?? '0.0.0',
  });

  // Register W3C TraceContext + Baggage propagators globally.
  propagation.setGlobalPropagator(
    new CompositePropagator({
      propagators: [
        new W3CTraceContextPropagator(),
        new W3CBaggagePropagator(),
      ],
    }),
  );

  let exporter;
  if (disabled) {
    exporter = new InMemorySpanExporter(); // collects spans in memory, never exports
  } else if (config.consoleExport) {
    exporter = new ConsoleSpanExporter();
  } else {
    const endpoint =
      config.otlpEndpoint ??
      process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] ??
      'http://localhost:4318';
    exporter = new OTLPTraceExporter({ url: `${endpoint}/v1/traces` });
  }

  // Use BatchSpanProcessor in production, SimpleSpanProcessor for console/disabled.
  // We configure the exporter directly on the SDK to avoid the duplicate-package
  // type conflict between sdk-node's bundled sdk-trace-base and the top-level one.
  sdk = new NodeSDK({
    resource,
    traceExporter: exporter,
    ...(disabled || config.consoleExport ? {} : {
      spanProcessors: undefined, // let NodeSDK build a BatchSpanProcessor from traceExporter
    }),
  });
  sdk.start();

  // Flush and shutdown on process exit.
  process.on('SIGTERM', async () => { await sdk?.shutdown(); });
  process.on('SIGINT',  async () => { await sdk?.shutdown(); });
}

/**
 * Returns a named Tracer from the global provider.
 * Always safe to call even before initTracing — returns a no-op tracer.
 */
export function getTracer(name: string): Tracer {
  return trace.getTracer(name);
}

/**
 * Wraps an async function in a span, recording its result status and any
 * thrown error on the span before re-throwing.
 *
 * Example:
 *   const result = await withSpan('simulate_transaction', async (span) => {
 *     span.setAttributes({ 'rpc.method': 'simulateTransaction' });
 *     return await rpcClient.simulate(tx);
 *   });
 */
export async function withSpan<T>(
  name:        string,
  fn:          (span: Span) => Promise<T>,
  tracerName?: string,
): Promise<T> {
  const tracer = getTracer(tracerName ?? 'hook-hasp');
  return tracer.startActiveSpan(name, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({
        code:    SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : String(err),
      });
      span.recordException(err instanceof Error ? err : new Error(String(err)));
      throw err;
    } finally {
      span.end();
    }
  });
}

// ── Propagation helpers ────────────────────────────────────────────────────

/** Standard getter for W3C traceparent injection/extraction from plain headers. */
export const headerGetter: TextMapGetter<Record<string, string | string[] | undefined>> = {
  get(carrier, key) {
    const val = carrier[key.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  },
  keys(carrier) {
    return Object.keys(carrier);
  },
};

export const headerSetter: TextMapSetter<Record<string, string>> = {
  set(carrier, key, value) {
    carrier[key.toLowerCase()] = value;
  },
};

/**
 * Inject the active span context into an outbound HTTP header map.
 * Call before every outbound fetch / RPC call to propagate traceparent.
 *
 * Example:
 *   const headers: Record<string, string> = { 'Content-Type': 'application/json' };
 *   injectTraceHeaders(headers);
 *   await fetch(url, { headers });
 */
export function injectTraceHeaders(headers: Record<string, string>): void {
  propagation.inject(context.active(), headers, headerSetter);
}

/**
 * Extract a trace context from inbound HTTP headers and return the
 * resulting OTel Context to run downstream work inside.
 *
 * Example (Express middleware):
 *   app.use((req, res, next) => {
 *     const ctx = extractTraceContext(req.headers as Record<string, string>);
 *     context.with(ctx, next);
 *   });
 */
export function extractTraceContext(
  headers: Record<string, string | string[] | undefined>,
): Context {
  return propagation.extract(context.active(), headers, headerGetter);
}
