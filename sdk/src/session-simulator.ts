import { rpc, Transaction } from "@stellar/stellar-sdk";
import type {
  ClassifiedAccountSigner,
  ContextRule,
  CreateSessionValidationInput,
  CreateSessionValidationResult,
  ExpiredSessionsBannerState,
  SandboxBadgeView,
  SessionCountdownInfo,
  SessionDurationPreset,
  SessionDurationPresetId,
  SessionPolicyRule,
  SessionSimulationResult,
  SimulatedContractCall,
} from "./types.js";

export const SESSION_LEDGER_CLOSE_SECONDS = 5;
export const SESSION_DAY_IN_LEDGERS = 17_280;
export const SESSION_MAX_ALLOWED_FNS = 10;
export const SESSION_MAX_DURATION_LEDGERS = 30 * SESSION_DAY_IN_LEDGERS;
export const SESSION_EXPIRING_SOON_LEDGERS = 720;

export const SESSION_DURATION_PRESETS: readonly SessionDurationPreset[] = [
  { id: "1h", label: "1 Hour", ledgers: 720, seconds: 3600 },
  { id: "24h", label: "24 Hours", ledgers: 17_280, seconds: 86_400 },
  { id: "7d", label: "7 Days", ledgers: 120_960, seconds: 604_800 },
];

const SOROBAN_SYMBOL_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

/**
 * Pure client-side pre-validation of a contract call against a set of
 * `session-policy` rules without submitting a transaction to the network.
 */
export function simulateSessionPolicyCall(
  rules: SessionPolicyRule[],
  call: SimulatedContractCall
): SessionSimulationResult {
  if (call.contextRuleType !== "CallContract") {
    return {
      allowed: false,
      reason: "SessionError(2): Only CallContract context rules are permitted by session-policy",
    };
  }

  const matchingRules = rules.filter(
    (rule) => rule.targetContract === call.targetContract
  );

  if (matchingRules.length === 0) {
    return {
      allowed: false,
      reason: `SessionError(1): No session-policy rule installed for target ${call.targetContract}`,
    };
  }

  for (const rule of matchingRules) {
    if (rule.revoked === true) {
      continue;
    }
    if (
      rule.validUntilLedger !== undefined &&
      call.currentLedger > rule.validUntilLedger
    ) {
      continue;
    }
    if (rule.allowedFns.length === 0 || rule.allowedFns.length > SESSION_MAX_ALLOWED_FNS) {
      continue;
    }
    if (rule.allowedFns.includes(call.fnName)) {
      return {
        allowed: true,
        matchedRuleId: rule.contextRuleId,
      };
    }
  }

  if (matchingRules.every((r) => r.revoked === true)) {
    return {
      allowed: false,
      reason: "SessionError(7): Session has been revoked by the smart account owner",
    };
  }

  const nonRevoked = matchingRules.filter((r) => !r.revoked);
  if (
    nonRevoked.length > 0 &&
    nonRevoked.every(
      (r) => r.validUntilLedger !== undefined && call.currentLedger > r.validUntilLedger
    )
  ) {
    return {
      allowed: false,
      reason: "ContextRule expired: currentLedger exceeds validUntilLedger",
    };
  }

  const liveRules = nonRevoked.filter(
    (r) => r.validUntilLedger === undefined || call.currentLedger <= r.validUntilLedger
  );
  if (
    liveRules.length > 0 &&
    liveRules.every(
      (r) => r.allowedFns.length === 0 || r.allowedFns.length > SESSION_MAX_ALLOWED_FNS
    )
  ) {
    return {
      allowed: false,
      reason: "SessionError(3): allowed_fns must contain between 1 and 10 functions",
    };
  }

  return {
    allowed: false,
    reason: `SessionError(4): Method '${call.fnName}' is not in allowed_fns`,
  };
}

/**
 * Formats a `SessionSimulationResult` into a UI-ready `ALLOWED` or `BLOCKED (Reason)` badge.
 */
export function formatSandboxSimulationBadge(
  result: SessionSimulationResult
): SandboxBadgeView {
  if (result.allowed) {
    return {
      allowed: true,
      tone: "allowed",
      badgeText: "ALLOWED",
      matchedRuleId: result.matchedRuleId,
    };
  }

  const reason = result.reason ?? "Blocked";
  let shortReason = reason;
  if (/SessionError\(1\)/.test(reason)) {
    shortReason = "Target contract not authorized";
  } else if (/SessionError\(2\)/.test(reason)) {
    shortReason = "Only CallContract allowed";
  } else if (/SessionError\(3\)/.test(reason)) {
    shortReason = "Invalid allowed_fns list";
  } else if (/SessionError\(4\)/.test(reason)) {
    shortReason = "Method not in allowlist";
  } else if (/SessionError\(7\)/.test(reason)) {
    shortReason = "Session revoked";
  } else if (/expired/i.test(reason)) {
    shortReason = "Session expired";
  }

  return {
    allowed: false,
    tone: "blocked",
    badgeText: `BLOCKED (${shortReason})`,
    shortReason,
  };
}

/**
 * Resolves a preset duration pill (`1h`, `24h`, `7d`) or custom ledger span into ledgers.
 */
export function resolveSessionDurationLedgers(
  preset: SessionDurationPresetId,
  customLedgers?: number
): number {
  if (preset === "custom") {
    if (
      customLedgers === undefined ||
      !Number.isInteger(customLedgers) ||
      customLedgers <= 0
    ) {
      throw new RangeError("Custom session duration must be a positive integer number of ledgers");
    }
    return customLedgers;
  }

  const found = SESSION_DURATION_PRESETS.find((p) => p.id === preset);
  if (!found) {
    throw new RangeError(`Unknown session duration preset: ${String(preset)}`);
  }
  return found.ledgers;
}

/**
 * Validates session creation parameters against `policies/session-policy/src/allowlist.rs`.
 */
export function validateSessionCreationParams(
  input: CreateSessionValidationInput
): CreateSessionValidationResult {
  if (input.contextRuleType !== "CallContract") {
    return {
      valid: false,
      errorCode: 2,
      error: "SessionError(2): Only CallContract context rules are permitted by session-policy",
    };
  }

  if (!input.targetContract.trim()) {
    return {
      valid: false,
      errorCode: 2,
      error: "SessionError(2): Target contract address is required for CallContract rules",
    };
  }

  if (
    input.allowedFns.length === 0 ||
    input.allowedFns.length > SESSION_MAX_ALLOWED_FNS
  ) {
    return {
      valid: false,
      errorCode: 3,
      error: `SessionError(3): allowed_fns must contain between 1 and ${SESSION_MAX_ALLOWED_FNS} functions`,
    };
  }

  const seen = new Set<string>();
  for (const fn of input.allowedFns) {
    if (!SOROBAN_SYMBOL_REGEX.test(fn)) {
      return {
        valid: false,
        errorCode: 3,
        error: `SessionError(3): '${fn}' is not a valid Soroban function symbol`,
      };
    }
    if (seen.has(fn)) {
      return {
        valid: false,
        errorCode: 3,
        error: `SessionError(3): Duplicate function '${fn}' in allowed_fns`,
      };
    }
    seen.add(fn);
  }

  if (input.validUntilLedger !== undefined) {
    if (input.validUntilLedger <= input.currentLedger) {
      return {
        valid: false,
        errorCode: 6,
        error: "SessionError(6): validUntilLedger must be greater than currentLedger",
      };
    }
    const durationLedgers = input.validUntilLedger - input.currentLedger;
    if (durationLedgers > SESSION_MAX_DURATION_LEDGERS) {
      return {
        valid: false,
        errorCode: 6,
        error: "SessionError(6): Session duration exceeds 30-day maximum (518,400 ledgers)",
      };
    }
    return { valid: true, durationLedgers };
  }

  return { valid: true };
}

function formatRemainingDuration(seconds: number): string {
  if (seconds < 60) {
    return "< 1m left";
  }
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) {
    return `${days}d ${hours}h left`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m left`;
  }
  return `${minutes}m left`;
}

/**
 * Computes live expiry status, remaining duration, and countdown progress bar percentage.
 */
export function getSessionCountdown(
  rule: SessionPolicyRule,
  currentLedger: number
): SessionCountdownInfo {
  if (rule.revoked) {
    return {
      status: "revoked",
      remainingLedgers: 0,
      remainingSeconds: 0,
      progressPercent: 0,
      formattedRemaining: "Revoked",
    };
  }

  if (rule.validUntilLedger === undefined) {
    return {
      status: "active",
      remainingLedgers: Number.POSITIVE_INFINITY,
      remainingSeconds: Number.POSITIVE_INFINITY,
      progressPercent: 100,
      formattedRemaining: "No ledger expiry",
    };
  }

  if (currentLedger > rule.validUntilLedger) {
    return {
      status: "expired",
      remainingLedgers: 0,
      remainingSeconds: 0,
      progressPercent: 0,
      formattedRemaining: "Expired",
    };
  }

  const remainingLedgers = rule.validUntilLedger - currentLedger;
  const remainingSeconds = remainingLedgers * SESSION_LEDGER_CLOSE_SECONDS;
  const totalSpan =
    rule.createdAtLedger !== undefined && rule.validUntilLedger > rule.createdAtLedger
      ? rule.validUntilLedger - rule.createdAtLedger
      : Math.max(remainingLedgers, SESSION_DAY_IN_LEDGERS);
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((remainingLedgers / totalSpan) * 100))
  );

  return {
    status: remainingLedgers <= SESSION_EXPIRING_SOON_LEDGERS ? "expiring-soon" : "active",
    remainingLedgers,
    remainingSeconds,
    progressPercent,
    formattedRemaining: formatRemainingDuration(remainingSeconds),
  };
}

/**
 * Computes expired-session pruning banner state matching `prune_expired_sessions`.
 */
export function getExpiredSessionsBanner(
  rules: SessionPolicyRule[],
  currentLedger: number
): ExpiredSessionsBannerState {
  const expiredRuleIds = rules
    .filter(
      (r) => r.validUntilLedger !== undefined && currentLedger > r.validUntilLedger
    )
    .map((r) => r.contextRuleId);
  const expiredCount = expiredRuleIds.length;

  if (expiredCount === 0) {
    return {
      expiredCount: 0,
      expiredRuleIds: [],
      shouldShow: false,
      bannerText: null,
    };
  }

  const noun = expiredCount === 1 ? "session" : "sessions";
  return {
    expiredCount,
    expiredRuleIds,
    shouldShow: true,
    bannerText: `${expiredCount} expired ${noun} — Prune to keep storage clean`,
  };
}

/**
 * Classifies signers on a `ContextRule` as permanent root signers (`Default` rule)
 * or temporary session keys (`CallContract` / `CreateContract` rules).
 */
export function classifyContextRuleSigners(
  rule: ContextRule
): ClassifiedAccountSigner[] {
  const isDefault = rule.contextType.kind === "Default";
  const targetContract =
    rule.contextType.kind === "CallContract"
      ? rule.contextType.contractAddress
      : undefined;

  return rule.signers.map((signer) => ({
    signer,
    contextRuleId: rule.id,
    contextRuleName: rule.name,
    role: isDefault ? "root-owner" : "temporary-session",
    badgeLabel: isDefault ? "Permanent Root Signer" : "Temporary Session Key",
    isPermanent: isDefault,
    targetContract,
    validUntilLedger: rule.validUntil,
    canAdministerAccount: isDefault,
  }));
}

/**
 * Pre-validates a built Soroban `Transaction` via RPC `simulateTransaction`
 * combined with local session-policy rule evaluation.
 */
export async function simulateTransactionWithSessionPolicy(
  server: rpc.Server,
  tx: Transaction,
  rules: SessionPolicyRule[],
  call: SimulatedContractCall
): Promise<SessionSimulationResult & { rpcSimulated?: boolean }> {
  const localCheck = simulateSessionPolicyCall(rules, call);
  if (!localCheck.allowed) {
    return { ...localCheck, rpcSimulated: false };
  }

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    return {
      allowed: false,
      reason: `RPC simulation rejected transaction: ${sim.error}`,
      rpcSimulated: true,
    };
  }

  return {
    ...localCheck,
    rpcSimulated: true,
  };
}
