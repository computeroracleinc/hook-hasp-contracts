/**
 * Express-compatible observability middleware.
 *
 * requestMiddleware() wraps every inbound HTTP request in an OTel span,
 * extracts W3C traceparent from inbound headers, records the
 * http_request_duration_seconds metric, and injects trace_id into the
 * response as X-Trace-Id so API clients can correlate errors with traces.
 *
 * Usage (Express):
 *   import { requestMiddleware } from '@hook-hasp/observability';
 *   app.use(requestMiddleware());
 *
 * The middleware is framework-agnostic at the type level — it only uses
 * the intersection of Express and Node's http.IncomingMessage /
 * http.ServerResponse shapes, so it also works with Fastify's
 * compatibility layer.
 */

import { context, trace, SpanStatusCode, SpanKind, isSpanContextValid } from '@opentelemetry/api';
import { getTracer, extractTraceContext, injectTraceHeaders }            from './tracing.js';
import { httpRequestDuration }                                            from './metrics.js';

type Req = {
  method?:  string;
  url?:     string;
  path?:    string;
  route?:   { path?: string };
  headers:  Record<string, string | string[] | undefined>;
};

type Res = {
  statusCode:  number;
  setHeader(k: string, v: string): void;
  on(event: string, fn: () => void): void;
};

type NextFn = () => void;

/**
 * Returns Express-compatible observability middleware.
 *
 * Options:
 *   ignorePaths — list of URL prefixes to skip tracing/metrics for
 *                 (default: ['/healthz', '/readyz', '/metrics']).
 */
export function requestMiddleware(options: { ignorePaths?: string[] } = {}) {
  const ignore = options.ignorePaths ?? ['/healthz', '/readyz', '/metrics'];

  return function observabilityMiddleware(req: Req, res: Res, next: NextFn): void {
    const url = req.url ?? '/';

    // Skip probe and metrics endpoints — they'd inflate latency histograms.
    if (ignore.some(p => url.startsWith(p))) {
      next();
      return;
    }

    const tracer  = getTracer('http-server');
    const inboundCtx = extractTraceContext(req.headers);
    const method  = (req.method ?? 'GET').toUpperCase();

    // Normalise the route for the metric label — use Express's matched route
    // pattern when available (e.g. /v1/accounts/:id) rather than the raw URL
    // (which would create unbounded label cardinality).
    const route = req.route?.path ?? req.path ?? url.split('?')[0];

    const spanName = `${method} ${route}`;

    context.with(inboundCtx, () => {
      tracer.startActiveSpan(
        spanName,
        {
          kind: SpanKind.SERVER,
          attributes: {
            'http.method': method,
            'http.route':  route,
            'http.url':    url,
          },
        },
        (span) => {
          const startMs = Date.now();

          // Inject trace ID into response so clients can correlate.
          const spanCtx = span.spanContext();
          if (isSpanContextValid(spanCtx)) {
            res.setHeader('X-Trace-Id', spanCtx.traceId);
          }

          res.on('finish', () => {
            const status     = String(res.statusCode);
            const durationSec = (Date.now() - startMs) / 1000;

            span.setAttribute('http.status_code', res.statusCode);

            if (res.statusCode >= 500) {
              span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${res.statusCode}` });
            } else {
              span.setStatus({ code: SpanStatusCode.OK });
            }

            span.end();

            httpRequestDuration
              .labels({ route, method, status })
              .observe(durationSec);
          });

          next();
        },
      );
    });
  };
}

/**
 * Wraps an outbound Soroban RPC fetch call with a client span and records
 * the soroban_rpc_call_duration_seconds metric.
 *
 * Usage:
 *   const result = await tracedRpcCall('simulateTransaction', upstream, () =>
 *     fetch(rpcUrl, { method: 'POST', headers, body }),
 *   );
 */
export async function tracedRpcCall<T>(
  rpcMethod: string,
  upstream:  string,
  fn:        (headers: Record<string, string>) => Promise<T>,
): Promise<T> {
  const { sorobanRpcCallDuration } = await import('./metrics.js');
  const tracer = getTracer('soroban-rpc-client');

  return tracer.startActiveSpan(
    `rpc.${rpcMethod}`,
    { kind: SpanKind.CLIENT, attributes: { 'rpc.method': rpcMethod, 'rpc.upstream': upstream } },
    async (span) => {
      const headers: Record<string, string> = {};
      injectTraceHeaders(headers);
      const startMs = Date.now();
      let outcome = 'success';

      try {
        const result = await fn(headers);
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      } catch (err) {
        outcome = 'error';
        span.setStatus({
          code:    SpanStatusCode.ERROR,
          message: err instanceof Error ? err.message : String(err),
        });
        span.recordException(err instanceof Error ? err : new Error(String(err)));
        throw err;
      } finally {
        const durationSec = (Date.now() - startMs) / 1000;
        sorobanRpcCallDuration.labels({ rpc_method: rpcMethod, upstream, outcome }).observe(durationSec);
        span.end();
      }
    },
  );
}
