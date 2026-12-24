/**
 * Diagnostic payload builder for hook-hasp contract errors.
 *
 * Assembles a sanitized payload suitable for copying to the clipboard or
 * attaching to a GitHub issue / support ticket. The sanitizer NEVER includes
 * private keys, mnemonics, seeds, or signatures in the output.
 */

export interface DiagnosticPayload {
  /** Numeric contract error code. */
  errorCode: number;
  /** Transaction XDR hash (hex or base64), if available. */
  txHash?: string;
  /** Ledger sequence number at the time of the error, if available. */
  ledgerSequence?: number;
  /** ISO-8601 timestamp of when the error was captured. */
  timestamp: string;
}

/**
 * Keys whose presence in any object would indicate secrets. The sanitizer
 * strips any top-level key that matches one of these substrings
 * (case-insensitive).
 */
const SECRET_KEY_PATTERNS = [
  "key",
  "secret",
  "sig",
  "priv",
  "seed",
  "mnemonic",
  "password",
  "token",
  "auth",
  "credential",
  "wallet",
];

/**
 * Builds a diagnostic payload from the provided fields.
 *
 * @param opts.errorCode - The numeric error code from the parsed contract error.
 * @param opts.txHash - Optional transaction XDR hash for correlation.
 * @param opts.ledgerSequence - Optional ledger sequence number.
 */
export function buildDiagnosticPayload(opts: {
  errorCode: number;
  txHash?: string;
  ledgerSequence?: number;
}): DiagnosticPayload {
  return {
    errorCode: opts.errorCode,
    ...(opts.txHash !== undefined && { txHash: opts.txHash }),
    ...(opts.ledgerSequence !== undefined && { ledgerSequence: opts.ledgerSequence }),
    timestamp: new Date().toISOString(),
  };
}

/**
 * Serialises a `DiagnosticPayload` to a JSON string after stripping any field
 * whose key contains a secret-related substring.
 *
 * This is the ONLY serialisation function that should be used when writing
 * diagnostic data to the clipboard, logs, or issue trackers. Never call
 * `JSON.stringify` directly on payloads that may have been augmented with
 * extra fields.
 */
export function sanitizeDiagnosticPayload(payload: DiagnosticPayload): string {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
    if (isSecretKey(k)) continue;
    safe[k] = v;
  }
  return JSON.stringify(safe, null, 2);
}

/**
 * Copies a sanitized diagnostic payload to the system clipboard.
 *
 * Falls back gracefully when `navigator.clipboard` is unavailable (e.g.
 * non-HTTPS origins or Node.js environments used in tests).
 */
export async function copyDiagnosticsToClipboard(payload: DiagnosticPayload): Promise<void> {
  const text = sanitizeDiagnosticPayload(payload);
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    await navigator.clipboard.writeText(text);
  } else {
    // Non-browser environment — surface the text for the caller to handle.
    console.info("[diagnostics] Clipboard unavailable. Diagnostic payload:\n", text);
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SECRET_KEY_PATTERNS.some((pattern) => lower.includes(pattern));
}
