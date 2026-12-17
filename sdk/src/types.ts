export type SignerType =
  | { kind: "Delegated"; address: string }
  | { kind: "External"; verifier: string; keyData: Uint8Array };

export type ContextRuleType =
  | { kind: "Default" }
  | { kind: "CallContract"; contractAddress: string }
  | { kind: "CreateContract"; wasmHash: Uint8Array };

export interface ContextRule {
  id: number;
  contextType: ContextRuleType;
  name: string;
  signers: SignerType[];
  policies: string[];
  validUntil?: number;
  signerIds?: number[];
  policyIds?: number[];
}

export interface DeployedContractRecord {
  address: string;
  wasmHash: Uint8Array;
}

export interface SessionPolicyRule {
  smartAccount: string;
  contextRuleId: number;
  allowedFns: string[];
  targetContract: string;
  validUntilLedger?: number;
  revoked?: boolean;
  createdAtLedger?: number;
  dappName?: string;
  sessionSigner?: SignerType;
}

export interface SimulatedContractCall {
  targetContract: string;
  fnName: string;
  currentLedger: number;
  contextRuleType: ContextRuleType["kind"];
}

export interface SessionSimulationResult {
  allowed: boolean;
  reason?: string;
  matchedRuleId?: number;
}

export type SessionDurationPresetId = "1h" | "24h" | "7d" | "custom";

export interface SessionDurationPreset {
  id: Exclude<SessionDurationPresetId, "custom">;
  label: string;
  ledgers: number;
  seconds: number;
}

export type SessionLifecycleStatus = "active" | "expiring-soon" | "expired" | "revoked";

export type AccountSignerRole = "root-owner" | "temporary-session";

export interface ClassifiedAccountSigner {
  signer: SignerType;
  contextRuleId: number;
  contextRuleName: string;
  role: AccountSignerRole;
  badgeLabel: string;
  isPermanent: boolean;
  targetContract?: string;
  validUntilLedger?: number;
  canAdministerAccount: boolean;
}

export interface SessionCountdownInfo {
  status: SessionLifecycleStatus;
  remainingLedgers: number;
  remainingSeconds: number;
  progressPercent: number;
  formattedRemaining: string;
}

export interface ExpiredSessionsBannerState {
  expiredCount: number;
  expiredRuleIds: number[];
  shouldShow: boolean;
  bannerText: string | null;
}

export interface CreateSessionValidationInput {
  contextRuleType: ContextRuleType["kind"];
  targetContract: string;
  allowedFns: string[];
  currentLedger: number;
  validUntilLedger?: number;
}

export interface CreateSessionValidationResult {
  valid: boolean;
  error?: string;
  errorCode?: number;
  durationLedgers?: number;
}

export interface SandboxBadgeView {
  allowed: boolean;
  tone: "allowed" | "blocked";
  badgeText: string;
  shortReason?: string;
  matchedRuleId?: number;
}
