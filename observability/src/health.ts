/**
 * Standardised /healthz and /readyz probe handlers.
 *
 * /healthz — liveness probe.
 *   Always returns 200 { status: "ok" }. If the process is alive and not in
 *   a deadlocked state, the process can respond. Kubernetes uses this to
 *   decide whether to restart the pod.
 *
 * /readyz — readiness probe.
 *   Runs the registered dependency checks (PostgreSQL, Redis, Soroban RPC)
 *   and returns 200 { status: "ready", checks: {...} } when all pass,
 *   or 503 { status: "not_ready", checks: {...} } when any fail.
 *   Kubernetes uses this to decide whether to send traffic to the pod.
 *
 * Usage:
 *   import { livenessHandler, readinessHandler, registerCheck } from '@hook-hasp/observability';
 *
 *   // Register service-specific dependency checks once at startup:
 *   registerCheck('postgres', async () => {
 *     await pool.query('SELECT 1');
 *   });
 *   registerCheck('redis', async () => {
 *     await redis.ping();
 *   });
 *   registerCheck('soroban_rpc', async () => {
 *     const res = await fetch(`${RPC_URL}/health`);
 *     if (!res.ok) throw new Error(`RPC unhealthy: ${res.status}`);
 *     const { status } = await res.json();
 *     if (status !== 'healthy') throw new Error(`RPC status: ${status}`);
 *   });
 *
 *   // Wire handlers:
 *   app.get('/healthz', livenessHandler());
 *   app.get('/readyz',  readinessHandler());
 */

export type HealthCheck = () => Promise<void>;

interface CheckResult {
  status:  'pass' | 'fail';
  error?:  string;
  latency_ms?: number;
}

const checks = new Map<string, HealthCheck>();

/**
 * Register a named dependency check.
 * The function should throw on failure and resolve on success.
 * Re-registering the same name replaces the previous check.
 */
export function registerCheck(name: string, fn: HealthCheck): void {
  checks.set(name, fn);
}

/** Remove a previously registered check (useful in tests). */
export function unregisterCheck(name: string): void {
  checks.delete(name);
}

/** Clear all registered checks (test helper). */
export function clearChecks(): void {
  checks.clear();
}

/**
 * Run all registered checks in parallel and return a results map.
 * Individual check failures are caught and do not throw.
 */
async function runChecks(): Promise<Record<string, CheckResult>> {
  const entries = [...checks.entries()];
  const results = await Promise.all(
    entries.map(async ([name, fn]) => {
      const t0 = Date.now();
      try {
        await fn();
        return [name, { status: 'pass' as const, latency_ms: Date.now() - t0 }] as const;
      } catch (err) {
        return [
          name,
          {
            status:     'fail' as const,
            error:      err instanceof Error ? err.message : String(err),
            latency_ms: Date.now() - t0,
          },
        ] as const;
      }
    }),
  );
  return Object.fromEntries(results);
}

// ── Handler factories ──────────────────────────────────────────────────────

type SimpleResponse = {
  statusCode: number;
  setHeader(k: string, v: string): void;
  end(body: string): void;
};

/**
 * Returns a liveness handler: always 200.
 * Mount at GET /healthz.
 */
export function livenessHandler() {
  return (_req: unknown, res: SimpleResponse): void => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: 'ok' }));
  };
}

/**
 * Returns a readiness handler: 200 when all checks pass, 503 when any fail.
 * Mount at GET /readyz.
 */
export function readinessHandler() {
  return async (_req: unknown, res: SimpleResponse): Promise<void> => {
    const checkResults = await runChecks();
    const allPass = Object.values(checkResults).every(r => r.status === 'pass');

    res.statusCode = allPass ? 200 : 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        status: allPass ? 'ready' : 'not_ready',
        checks: checkResults,
      }),
    );
  };
}
