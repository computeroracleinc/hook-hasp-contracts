/**
 * Types for the Timelocked Signer Rotation Tracker (issue #229).
 *
 * Models SignerProposal, PendingTimelockDelay, and the UI state transitions
 * Pending → Ready → Executed / Cancelled that drive the queue component.
 */

// ── Proposal types ────────────────────────────────────────────────────────────

export type ProposalStatus = "Pending" | "Executed" | "Cancelled";

export type SignerActionKind = "Add" | "Remove";

export interface SignerProposal {
  id: number;
  contextRuleId: number;
  /** "Add" with signer details or "Remove" with signer ID. */
  action: { kind: "Add"; signerAddress: string; signerKind: string } | { kind: "Remove"; signerId: number };
  /** Unix timestamp (seconds) when the proposal becomes executable. */
  eta: number;
  status: ProposalStatus;
  proposer: string;
}

export interface PendingTimelockDelay {
  newDelay: number;  // seconds
  eta: number;       // Unix timestamp (seconds)
}

// ── UI state helpers ──────────────────────────────────────────────────────────

/**
 * Whether a Pending proposal has matured: current wall-clock seconds >= eta.
 */
export function isProposalReady(proposal: SignerProposal, nowSeconds: number): boolean {
  return proposal.status === "Pending" && nowSeconds >= proposal.eta;
}

/**
 * Seconds remaining until a Pending proposal matures.
 * Returns 0 when the proposal is already ready or has a non-Pending status.
 */
export function secondsUntilReady(proposal: SignerProposal, nowSeconds: number): number {
  if (proposal.status !== "Pending") return 0;
  return Math.max(0, proposal.eta - nowSeconds);
}

/**
 * Seconds remaining until a PendingTimelockDelay matures.
 */
export function delaySecondsUntilReady(delay: PendingTimelockDelay, nowSeconds: number): number {
  return Math.max(0, delay.eta - nowSeconds);
}

// ── Countdown formatting ──────────────────────────────────────────────────────

/**
 * Formats a number of seconds into a human-readable countdown string.
 * Examples: "2d 3h 15m", "45m 30s", "0s"
 */
export function formatCountdown(totalSeconds: number): string {
  if (totalSeconds <= 0) return "Ready";

  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (parts.length === 0 || seconds > 0) parts.push(`${seconds}s`);

  return parts.join(" ");
}

/**
 * Returns one of three lifecycle states for a proposal, used to drive
 * button enable/disable logic and badge styling.
 *
 *   "pending-waiting"  — Pending, eta has not passed yet
 *   "pending-ready"    — Pending, eta has passed (Execute button enabled)
 *   "terminal"         — Executed or Cancelled
 */
export type ProposalLifecycle = "pending-waiting" | "pending-ready" | "terminal";

export function proposalLifecycle(
  proposal: SignerProposal,
  nowSeconds: number,
): ProposalLifecycle {
  if (proposal.status !== "Pending") return "terminal";
  return nowSeconds >= proposal.eta ? "pending-ready" : "pending-waiting";
}

// ── Validation helpers ────────────────────────────────────────────────────────

export interface ProposalFormState {
  contextRuleId: number;
  action: SignerActionKind;
  signerAddress: string;
  signerKind: string;
  signerId: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateProposalForm(form: ProposalFormState): ValidationResult {
  const errors: string[] = [];

  if (form.contextRuleId < 0) {
    errors.push("Context rule ID must be a non-negative integer.");
  }

  if (form.action === "Add") {
    if (!form.signerAddress.trim()) {
      errors.push("Signer address is required for Add proposals.");
    }
    if (!form.signerKind.trim()) {
      errors.push("Signer kind is required for Add proposals.");
    }
  }

  if (form.action === "Remove" && form.signerId < 0) {
    errors.push("Signer ID must be a non-negative integer for Remove proposals.");
  }

  return { valid: errors.length === 0, errors };
}
