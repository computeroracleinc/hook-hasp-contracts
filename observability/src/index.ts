/**
 * @hook-hasp/observability — public API surface.
 *
 * Import from this module in all backend services. Do not import from
 * sub-modules directly — the internal layout may change.
 *
 * Quick-start:
 *
 *   // 1. Initialise tracing at the top of your service entry point.
 *   import { initTracing, createLogger, registerCheck,
 *             requestMiddleware, metricsHandler,
 *             livenessHandler, readinessHandler } from '@hook-hasp/observability';
 *
 *   initTracing({ serviceName: 'latch-relayer', serviceVersion: '1.0.0' });
 *
 *   // 2. Create a logger.
 *   const log = createLogger({ service: 'latch-relayer' });
 *
 *   // 3. Register dependency health checks.
 *   registerCheck('postgres', async () => { await pool.query('SELECT 1'); });
 *   registerCheck('redis',    async () => { await redis.ping(); });
 *   registerCheck('soroban_rpc', async () => {
 *     const r = await fetch(`${RPC_URL}/health`);
 *     if (!r.ok) throw new Error(`${r.status}`);
 *   });
 *
 *   // 4. Mount middleware and probe endpoints.
 *   app.use(requestMiddleware());
 *   app.get('/metrics', metricsHandler());
 *   app.get('/healthz', livenessHandler());
 *   app.get('/readyz',  readinessHandler());
 */

// Tracing
export {
  initTracing,
  getTracer,
  withSpan,
  injectTraceHeaders,
  extractTraceContext,
  headerGetter,
  headerSetter,
  type TracingConfig,
} from './tracing.js';

// Logging
export {
  createLogger,
  logger,
  type LoggerConfig,
} from './logger.js';

// Redaction
export {
  redact,
  redactRequest,
} from './redact.js';

// Metrics
export {
  registry,
  metrics,
  httpRequestDuration,
  sorobanRpcCallDuration,
  relayerSubmissionsTotal,
  indexerLedgerLag,
  executorXlmBalance,
  feeForwarderCircuitBreakerPaused,
  metricsHandler,
} from './metrics.js';

// Health probes
export {
  registerCheck,
  unregisterCheck,
  clearChecks,
  livenessHandler,
  readinessHandler,
  type HealthCheck,
} from './health.js';

// Middleware
export {
  requestMiddleware,
  tracedRpcCall,
} from './middleware.js';
