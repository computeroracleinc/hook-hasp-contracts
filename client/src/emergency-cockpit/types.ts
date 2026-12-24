/**
 * Types for the Emergency Security & Recovery Cockpit (issue #231).
 *
 * Covers the emergency freeze/pause mechanism and guardian fallback recovery
 * system exposed by latch-smart-account (RecoveryConfig, ProposalStatus, etc.).
 */

// ── Signer types ──────────────────────────────────────────────────────────────

export type SignerKind = "Ed25519" | "Passkey" | "HardwareWallet" | "Delegated";

export interface Guardian {
  /** Stellar/Soroban public key or verifier address. */
  address: string;
  kind: SignerKind;
  /** Human-readable label (optional, stored client-side only). */
  label?: string;
}

// ── Recovery configuration ────────────────────────────────────────────────────

export const MAX_RECOVERY_SIGNERS = 20;
export const DEFAULT_INACTIVITY_DELAY_LEDGERS = 241_920; // 14 days × 17 280 ledgers/day
export const LEDGERS_PER_DAY = 17_280;
export const LEDGERS_PER_HOUR = 720; // 17 280 / 24

export interface RecoveryConfig {
  /** Up to MAX_RECOVERY_SIGNERS guardian signers. */
  recovery_signers: Guardian[];
  /** Minimum signatures required (1 ≤ threshold ≤ recovery_signers.length). */
  threshold: number;
  /** Inactivity delay in ledgers before recovery becomes eligible. */
  inactivity_delay_ledgers: number;
}

// ── Freeze / pause state ──────────────────────────────────────────────────────

export type FreezeStatus = "Active" | "FROZEN";

export interface AccountFreezeState {
  status: FreezeStatus;
  /** Ledger sequence when the account was frozen, if applicable. */
  frozenAtLedger?: number;
}

// ── Inactivity state ──────────────────────────────────────────────────────────

export interface InactivityState {
  lastActiveLedger: number;
  currentLedger: number;
  requiredDelayLedgers: number;
  /** Ledgers elapsed since last activity. */
  elapsedLedgers: number;
  /** Ledgers remaining before recovery is eligible (0 = eligible now). */
  remainingLedgers: number;
  isEligible: boolean;
}

// ── Guardian recovery session ─────────────────────────────────────────────────

export interface GuardianSignature {
  guardian: Guardian;
  signatureBase64: string;
  signedAt: Date;
}

export interface RecoverySession {
  /** The smart account being recovered. */
  smartAccountAddress: string;
  contextRuleId: number;
  /** Digest guardians must sign (hex-encoded 32-byte hash). */
  recoveryDigestHex: string;
  /** Recovery nonce (anti-replay). */
  nonce: number;
  /** Proposed replacement signer set. */
  newSigners: Guardian[];
  collectedSignatures: GuardianSignature[];
  /** Current inactivity state at session creation. */
  inactivityState: InactivityState;
}

// ── Validation helpers ────────────────────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validates a RecoveryConfig against the smart contract constraints:
 * - 1 ≤ recovery_signers.length ≤ MAX_RECOVERY_SIGNERS
 * - 1 ≤ threshold ≤ recovery_signers.length
 * - No duplicate guardian addresses
 */
export function validateRecoveryConfig(config: RecoveryConfig): ValidationResult {
  const errors: string[] = [];

  if (config.recovery_signers.length === 0) {
    errors.push("At least one guardian is required.");
  }
  if (config.recovery_signers.length > MAX_RECOVERY_SIGNERS) {
    errors.push(`Maximum ${MAX_RECOVERY_SIGNERS} guardians allowed.`);
  }
  if (config.threshold < 1) {
    errors.push("Threshold must be at least 1.");
  }
  if (config.threshold > config.recovery_signers.length) {
    errors.push("Threshold cannot exceed the number of guardians.");
  }

  const seen = new Set<string>();
  for (const g of config.recovery_signers) {
    if (seen.has(g.address)) {
      errors.push(`Duplicate guardian address: ${g.address}`);
    }
    seen.add(g.address);
  }

  if (config.inactivity_delay_ledgers < 1) {
    errors.push("Inactivity delay must be at least 1 ledger.");
  }

  return { valid: errors.length === 0, errors };
}

// ── Formatting helpers ────────────────────────────────────────────────────────

/**
 * Converts a ledger count to a human-readable string such as "14 days 2 hr".
 * Uses approximate values (17 280 ledgers/day, 720 ledgers/hour).
 */
export function formatLedgersHuman(ledgers: number): string {
  if (ledgers <= 0) return "0 ledgers";
  const days = Math.floor(ledgers / LEDGERS_PER_DAY);
  const remainingAfterDays = ledgers % LEDGERS_PER_DAY;
  const hours = Math.floor(remainingAfterDays / LEDGERS_PER_HOUR);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} day${days !== 1 ? "s" : ""}`);
  if (hours > 0) parts.push(`${hours} hr`);
  if (parts.length === 0) parts.push(`${ledgers} ledger${ledgers !== 1 ? "s" : ""}`);

  return parts.join(" ");
}

/**
 * Converts human-readable days + hours to a ledger count.
 */
export function humanToLedgers(days: number, hours: number): number {
  return Math.round(days * LEDGERS_PER_DAY + hours * LEDGERS_PER_HOUR);
}

/**
 * Computes a live InactivityState snapshot from raw ledger values.
 */
export function computeInactivityState(
  lastActiveLedger: number,
  currentLedger: number,
  requiredDelayLedgers: number,
): InactivityState {
  const elapsedLedgers = Math.max(0, currentLedger - lastActiveLedger);
  const remainingLedgers = Math.max(0, requiredDelayLedgers - elapsedLedgers);
  return {
    lastActiveLedger,
    currentLedger,
    requiredDelayLedgers,
    elapsedLedgers,
    remainingLedgers,
    isEligible: elapsedLedgers >= requiredDelayLedgers,
  };
}
