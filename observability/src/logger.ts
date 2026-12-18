/**
 * Structured JSON logger for Hook-Hasp backend services.
 *
 * Built on Pino. Features:
 *   - JSON output by default; pretty-print when LOG_PRETTY=true.
 *   - Automatic secret redaction via the redact module.
 *   - Injects the active OpenTelemetry trace_id and span_id into every log
 *     record so logs are co-searchable with traces in Jaeger / Grafana Tempo.
 *   - Log level driven by LOG_LEVEL env var (default: 'info').
 *   - Service name and version injected from SERVICE_NAME / SERVICE_VERSION
 *     env vars (or passed explicitly to createLogger).
 *
 * Usage:
 *   import { createLogger } from '@hook-hasp/observability';
 *   const log = createLogger({ service: 'latch-relayer' });
 *   log.info({ quoteId }, 'Quote created');
 *   log.error({ err }, 'RPC call failed');
 */

import pino, { type Logger, type LoggerOptions } from 'pino';
import { context, trace, isSpanContextValid } from '@opentelemetry/api';
import { redact, redactRequest } from './redact.js';

export interface LoggerConfig {
  /** Service name injected into every log record. */
  service?:  string;
  /** Semantic version string. */
  version?:  string;
  /** Pino log level. Overrides LOG_LEVEL env var when provided. */
  level?:    string;
  /** Override the output stream (useful for testing). */
  stream?:   NodeJS.WritableStream;
}

/**
 * Mixin added to every log record by Pino's `mixin` option.
 * Injects the active OTel trace/span IDs when inside a traced context.
 */
function otelMixin(): Record<string, string> {
  const span     = trace.getActiveSpan();
  const spanCtx  = span?.spanContext();
  if (spanCtx && isSpanContextValid(spanCtx)) {
    return {
      trace_id: spanCtx.traceId,
      span_id:  spanCtx.spanId,
    };
  }
  return {};
}

/**
 * Create a Pino logger instance for a backend service.
 * Call once at service startup and export the returned instance.
 */
export function createLogger(config: LoggerConfig = {}): Logger {
  const level    = config.level ?? process.env['LOG_LEVEL'] ?? 'info';
  const service  = config.service  ?? process.env['SERVICE_NAME']    ?? 'hook-hasp';
  const version  = config.version  ?? process.env['SERVICE_VERSION'] ?? '0.0.0';
  const pretty   = process.env['LOG_PRETTY'] === 'true';

  const options: LoggerOptions = {
    level,
    base:      { service, version },
    timestamp: pino.stdTimeFunctions.isoTime,
    mixin:     otelMixin,

    // Pino-level redaction for the most common secret field names.
    // The `redact` module provides deeper recursive scanning applied
    // via the custom serializers below.
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-api-key"]',
        'req.headers["x-secret"]',
        '*.password',
        '*.secret',
        '*.private_key',
        '*.signing_key',
        '*.seed',
        '*.mnemonic',
        '*.access_token',
        '*.refresh_token',
      ],
      censor: '[REDACTED]',
    },

    serializers: {
      // Apply deep recursive redaction to arbitrary log objects.
      obj:  (v: unknown) => redact(v),
      // Redact request headers.
      req:  (r: Record<string, unknown>) => redactRequest(r),
      // Serialize Error instances with stack trace.
      err:  pino.stdSerializers.err,
    },
  };

  // Pretty-print for local development; never in production (breaks log
  // aggregators that parse JSON).
  if (pretty) {
    options.transport = {
      target:  'pino-pretty',
      options: { colorize: true, translateTime: 'SYS:standard' },
    };
  }

  return pino(options, config.stream as pino.DestinationStream | undefined);
}

/** Default logger — services can import this directly or call createLogger. */
export const logger = createLogger();
