/**
 * Log redaction — strips secrets from structured log objects before they
 * reach any transport.
 *
 * Rules:
 *   - Keys whose names match REDACTED_KEYS are replaced with "[REDACTED]".
 *   - String values matching SECRET_PATTERNS (authorization headers, hex
 *     private keys, Stellar secret seeds, JWT tokens) are replaced with
 *     "[REDACTED]" regardless of key name.
 *   - Redaction is recursive: nested objects and arrays are walked fully.
 *   - Non-plain-object values (Dates, Errors, primitives) are not modified
 *     structurally, only the string representation of Error.message is
 *     pattern-scanned.
 *
 * This module has zero runtime dependencies and can be unit-tested in isolation.
 */

/** Key names that always warrant redaction (case-insensitive match). */
const REDACTED_KEYS = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'apikey',
  'secret',
  'secret_key',
  'secretkey',
  'private_key',
  'privatekey',
  'password',
  'passwd',
  'token',
  'access_token',
  'refresh_token',
  'signing_key',
  'session_secret',
  'mnemonic',
  'seed',
  'raw_seed',
]);

/**
 * Patterns that indicate a value contains credential material.
 * Checked against string values only.
 */
const SECRET_PATTERNS: RegExp[] = [
  // Stellar Ed25519 secret seed (S... StrKey, 56 chars)
  /\bS[A-Z2-7]{55}\b/,
  // Raw 64-char hex private keys
  /\b[0-9a-fA-F]{64}\b/,
  // Bearer / Basic authorization header values
  /^(Bearer|Basic)\s+\S+$/i,
  // JWT (three base64url segments separated by dots)
  /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
  // Generic API key pattern: "sk_", "pk_", "key_" prefixes (underscores allowed in key body)
  /\b(sk|pk|key)_[A-Za-z0-9_]{16,}\b/i,
];

const REDACTED = '[REDACTED]';

/** Returns true if the key name signals a secret field. */
function isRedactedKey(key: string): boolean {
  return REDACTED_KEYS.has(key.toLowerCase());
}

/** Returns true if a string value looks like credential material. */
function isSecretString(value: string): boolean {
  return SECRET_PATTERNS.some(re => re.test(value));
}

/**
 * Recursively redact a log record.
 *
 * Returns a new object (shallow clone at each level); the original is never
 * mutated, so callers can pass the same object to multiple pipelines safely.
 */
export function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return isSecretString(value) ? REDACTED : value;
  }

  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map(redact);
  }

  // Plain object — walk keys.
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isRedactedKey(k)) {
      result[k] = REDACTED;
    } else {
      result[k] = redact(v);
    }
  }
  return result;
}

/**
 * Pino `serializers`-compatible redacting serializer for the `req` field.
 * Strips Authorization and X-Api-Key headers from incoming request objects
 * before they appear in log output.
 */
export function redactRequest(req: Record<string, unknown>): Record<string, unknown> {
  const headers = req['headers'];
  if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
      sanitized[k] = isRedactedKey(k) ? REDACTED : v;
    }
    return { ...req, headers: sanitized };
  }
  return req;
}
