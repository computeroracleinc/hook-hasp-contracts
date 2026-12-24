import type { xdr } from "@stellar/stellar-sdk";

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

export interface TtlTargetsRegistry {
  contract_ids: string[];
  wasm_hashes: string[];
}

export type StorageHealthState =
  | "healthy"
  | "expiring_soon"
  | "critical"
  | "archived";

export type StorageGroupCategory =
  | "account_core"
  | "attached_policies"
  | "satellite_contracts";

export type StorageEntryKind =
  | "contract_instance"
  | "contract_code"
  | "persistent_data";

export interface StorageEntryTtlInput {
  id: string;
  label: string;
  category: StorageGroupCategory;
  kind: StorageEntryKind;
  ledgerKey: xdr.LedgerKey;
  contractId?: string;
  wasmHash?: string;
  liveUntilLedgerSeq?: number;
  isArchived?: boolean;
  estimatedRenewalStroops?: bigint | number;
  estimatedRestoreStroops?: bigint | number;
}

export interface HumanTtlEstimate {
  currentLedger: number;
  liveUntilLedgerSeq?: number;
  remainingLedgers: number;
  remainingHours: number;
  remainingDays: number;
  isArchived: boolean;
  humanDuration: string;
  estimatedExpirationIso?: string;
  rawLedgerDetail: string;
}

export interface EvaluatedStorageEntry {
  id: string;
  label: string;
  category: StorageGroupCategory;
  kind: StorageEntryKind;
  ledgerKey: xdr.LedgerKey;
  contractId?: string;
  wasmHash?: string;
  isProtocolSingleton: boolean;
  state: StorageHealthState;
  ttl: HumanTtlEstimate;
  estimatedRenewalStroops: bigint;
  estimatedRestoreStroops: bigint;
}

export interface StorageHealthSummaryPill {
  state: StorageHealthState;
  label: string;
  tone: "calm_green" | "calm_amber" | "action_amber" | "calm_blue";
  reassuranceMessage: string;
  worstEntryId?: string;
  rawLedgerDetail?: string;
}

export interface StorageBreakdownGroup {
  category: StorageGroupCategory;
  title: "Account Core" | "Attached Policies" | "Satellite Contracts";
  worstState: StorageHealthState;
  entries: EvaluatedStorageEntry[];
}

export interface RenewalCostEstimate {
  totalStroops: bigint;
  xlmFormatted: string;
  usdcFormatted: string;
  displayLabel: string;
}

export interface AccountStorageHealthReport {
  currentLedger: number;
  pill: StorageHealthSummaryPill;
  groups: StorageBreakdownGroup[];
  primaryCtaLabel: string;
  primaryAction: "extend_all" | "restore_and_extend";
  renewalDays: number;
  renewalLedgers: number;
  estimatedRenewalCost: RenewalCostEstimate;
  estimatedRestoreCost: RenewalCostEstimate;
  hasArchivedEntries: boolean;
}

export interface ExtendTtlBatch {
  batchIndex: number;
  totalBatches: number;
  entryIds: string[];
  readOnlyKeys: xdr.LedgerKey[];
  extendTo: number;
  operation: xdr.Operation;
  sorobanData: xdr.SorobanTransactionData;
}

export interface TwoStepRestorationPlan {
  reassuranceMessage: string;
  step1Restore: {
    title: string;
    description: string;
    archivedEntryIds: string[];
    readWriteKeys: xdr.LedgerKey[];
    operation: xdr.Operation;
    sorobanData: xdr.SorobanTransactionData;
    permissionlessNote: string;
  } | null;
  step2Extend: {
    title: string;
    description: string;
    targetEntryIds: string[];
    extendTo: number;
    batches: ExtendTtlBatch[];
  };
}
