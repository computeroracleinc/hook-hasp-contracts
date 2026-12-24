/**
 * Types for the Smart Account Self-Upgrade Wizard (issue #230).
 *
 * Covers version detection, hash comparison, dry-run simulation state,
 * and the 3-step upgrade flow.
 */

// ── WASM hash ─────────────────────────────────────────────────────────────────

/** A 32-byte WASM hash as a lowercase hex string (64 chars). */
export type WasmHashHex = string;

// ── Release manifest ──────────────────────────────────────────────────────────

export interface ReleaseEntry {
  /** Semver version string, e.g. "1.2.0". */
  version: string;
  /** 32-byte WASM hash (hex) for this release. */
  wasmHashHex: WasmHashHex;
  /** Short human-readable changelog summary. */
  changelogSummary: string;
  /** URL to the full audit report or badge. */
  auditBadgeUrl?: string;
  /** URL to the reproducible build verification page. */
  reproducibleBuildUrl?: string;
  /** ISO-8601 release date. */
  releasedAt: string;
}

// ── Version comparison ────────────────────────────────────────────────────────

export type VersionCompareResult =
  | { status: "up-to-date"; current: ReleaseEntry }
  | { status: "upgrade-available"; current: ReleaseEntry; latest: ReleaseEntry }
  | { status: "unknown-hash"; currentHashHex: WasmHashHex };

/**
 * Compares the live deployed WASM hash against a release manifest to
 * determine if an upgrade is available.
 *
 * Returns "up-to-date" when the deployed hash matches the latest release,
 * "upgrade-available" when a newer vetted release exists, and "unknown-hash"
 * when the deployed hash does not appear in the manifest at all (e.g. a dev
 * deployment or unvetted hash).
 */
export function compareVersions(
  deployedHashHex: WasmHashHex,
  manifest: ReleaseEntry[],
): VersionCompareResult {
  if (manifest.length === 0) {
    return { status: "unknown-hash", currentHashHex: deployedHashHex };
  }

  // Manifest is ordered oldest → newest; latest is the last entry.
  const latest = manifest[manifest.length - 1];
  const current = manifest.find(
    (r) => r.wasmHashHex.toLowerCase() === deployedHashHex.toLowerCase(),
  );

  if (!current) {
    return { status: "unknown-hash", currentHashHex: deployedHashHex };
  }

  if (current.wasmHashHex.toLowerCase() === latest.wasmHashHex.toLowerCase()) {
    return { status: "up-to-date", current };
  }

  return { status: "upgrade-available", current, latest };
}

// ── Simulation result ─────────────────────────────────────────────────────────

export type SimulationStatus = "idle" | "running" | "success" | "failed";

export interface SimulationResult {
  status: SimulationStatus;
  /** Human-readable description of auth requirements found in the simulation. */
  authRequirements?: string;
  /** Whether the post-upgrade validation hook passed. */
  validationHookPassed?: boolean;
  /** Raw simulation error message, if status === 'failed'. */
  errorMessage?: string;
}

// ── Upgrade wizard state ──────────────────────────────────────────────────────

export type WizardStep = "diff" | "simulation" | "sign";

export interface UpgradeWizardState {
  currentStep: WizardStep;
  /** The hash currently deployed on-chain. */
  deployedHashHex: WasmHashHex;
  /** The target hash from the vetted release manifest. */
  targetHashHex: WasmHashHex;
  targetRelease: ReleaseEntry;
  simulation: SimulationResult;
  /** True when Advanced Developer Mode is explicitly enabled. */
  advancedMode: boolean;
  /** Custom hash entered by the user in advanced mode. */
  customHashHex?: WasmHashHex;
}

// ── Validation helpers ────────────────────────────────────────────────────────

export interface HashValidationResult {
  valid: boolean;
  error?: string;
}

/** Validates that a string is a well-formed 64-char lowercase hex hash. */
export function validateWasmHash(hex: string): HashValidationResult {
  const cleaned = hex.trim().toLowerCase();
  if (cleaned.length !== 64) {
    return { valid: false, error: `Expected 64 hex characters, got ${cleaned.length}.` };
  }
  if (!/^[0-9a-f]{64}$/.test(cleaned)) {
    return { valid: false, error: "Hash must contain only hex characters (0-9, a-f)." };
  }
  return { valid: true };
}

/**
 * Returns a short truncated display form of a 64-char hex hash:
 * "abcd1234…ef567890".
 */
export function truncateHash(hex: WasmHashHex, prefixLen = 8, suffixLen = 8): string {
  if (hex.length <= prefixLen + suffixLen) return hex;
  return `${hex.slice(0, prefixLen)}…${hex.slice(-suffixLen)}`;
}
