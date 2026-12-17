import { Address, Operation, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import type {
  AccountStorageHealthReport,
  EvaluatedStorageEntry,
  ExtendTtlBatch,
  HumanTtlEstimate,
  RenewalCostEstimate,
  StorageBreakdownGroup,
  StorageEntryTtlInput,
  StorageGroupCategory,
  StorageHealthState,
  StorageHealthSummaryPill,
  TtlTargetsRegistry,
  TwoStepRestorationPlan,
} from "./types.js";

/** Average Stellar Soroban ledger close time in seconds. */
export const SOROBAN_SECONDS_PER_LEDGER = 5;

/** Ledgers per hour at 5 seconds/ledger (3600 / 5). */
export const SOROBAN_LEDGERS_PER_HOUR = 720;

/** Ledgers per day at 5 seconds/ledger (86400 / 5). */
export const SOROBAN_LEDGERS_PER_DAY = 17_280;

/** Default Soroban max_entry_ttl network limit (~180 days). */
export const SOROBAN_DEFAULT_MAX_ENTRY_TTL = 3_110_400;

/** Default 1-click renewal horizon in days. */
export const SOROBAN_DEFAULT_RENEWAL_DAYS = 180;

/** Minimum post-restoration live TTL window (docs/ARCHIVE_RESTORATION.md §7). */
export const SOROBAN_MIN_POST_RESTORE_LEDGERS = 500_000;

/** Weekly singleton keepalive extension target (scripts/keepalive_singletons.sh). */
export const SOROBAN_SINGLETON_KEEPALIVE_LEDGERS = 518_400;

/** Contiguous ledger-remaining thresholds for the 4-state health model. */
export const STORAGE_HEALTH_THRESHOLDS = {
  /** > 30 days (518,400 ledgers) is Healthy. */
  healthyMinLedgersExclusive: 518_400,
  /** <= 7 days (120,960 ledgers) and >= 0 is Critical ("Action Needed"). */
  criticalMaxLedgersInclusive: 120_960,
} as const;

/** Canonical user reassurance message for archived or expiring Soroban state. */
export const ARCHIVAL_REASSURANCE_COPY =
  "Archived contracts remain permanently safe on Stellar and can be restored anytime for a small fee.";

const STROOPS_PER_XLM = 10_000_000;
const DEFAULT_XLM_USD_RATE = 0.12;
const DEFAULT_MAX_FOOTPRINT_KEYS = 40;

const STATE_SEVERITY: Record<StorageHealthState, number> = {
  healthy: 0,
  expiring_soon: 1,
  critical: 2,
  archived: 3,
};

const STATE_TONE: Record<StorageHealthState, StorageHealthSummaryPill["tone"]> = {
  healthy: "calm_green",
  expiring_soon: "calm_amber",
  critical: "action_amber",
  archived: "calm_blue",
};

const GROUP_TITLES: Record<StorageGroupCategory, StorageBreakdownGroup["title"]> = {
  account_core: "Account Core",
  attached_policies: "Attached Policies",
  satellite_contracts: "Satellite Contracts",
};

const GROUP_ORDER: StorageGroupCategory[] = [
  "account_core",
  "attached_policies",
  "satellite_contracts",
];

/**
 * Clamps requested renewal days to `min(requestedLedgers, maxEntryTtl - 1)`
 * so `ExtendFootprintTtl` never fails with `EXTEND_FOOTPRINT_TTL_MALFORMED`.
 */
export function clampExtendToLedgers(
  requestedDays: number = SOROBAN_DEFAULT_RENEWAL_DAYS,
  maxEntryTtl: number = SOROBAN_DEFAULT_MAX_ENTRY_TTL
): number {
  if (!Number.isFinite(requestedDays) || requestedDays <= 0) {
    throw new RangeError("requestedDays must be a positive number");
  }
  if (!Number.isFinite(maxEntryTtl) || maxEntryTtl <= 1) {
    throw new RangeError("maxEntryTtl must be greater than 1");
  }
  const requestedLedgers = Math.floor(requestedDays * SOROBAN_LEDGERS_PER_DAY);
  return Math.max(1, Math.min(requestedLedgers, Math.floor(maxEntryTtl) - 1));
}

/**
 * Translates raw Soroban ledger numbers into human-readable durations and dates
 * while preserving the exact raw ledger details for hover/expandable tooltips.
 */
export function ledgersToHumanTtl(
  currentLedger: number,
  liveUntilLedgerSeq?: number,
  isArchived: boolean = false,
  referenceTimeMs: number = Date.now()
): HumanTtlEstimate {
  const archived =
    isArchived ||
    liveUntilLedgerSeq === undefined ||
    liveUntilLedgerSeq < currentLedger;

  if (archived) {
    const rawDetail =
      liveUntilLedgerSeq === undefined
        ? `Archived • Current ledger #${currentLedger.toLocaleString("en-US")} (omitted from active ledger state)`
        : `Archived • Expired at ledger #${liveUntilLedgerSeq.toLocaleString("en-US")} (current #${currentLedger.toLocaleString("en-US")})`;
    return {
      currentLedger,
      liveUntilLedgerSeq,
      remainingLedgers: 0,
      remainingHours: 0,
      remainingDays: 0,
      isArchived: true,
      humanDuration: "Archived",
      rawLedgerDetail: rawDetail,
    };
  }

  const remainingLedgers = Math.max(0, liveUntilLedgerSeq - currentLedger);
  const estimatedSeconds = remainingLedgers * SOROBAN_SECONDS_PER_LEDGER;
  const remainingHours = Math.floor(estimatedSeconds / 3600);
  const remainingDays = Math.floor(remainingLedgers / SOROBAN_LEDGERS_PER_DAY);
  const estimatedExpirationIso = new Date(
    referenceTimeMs + estimatedSeconds * 1000
  ).toISOString();

  let humanDuration: string;
  if (remainingDays >= 1) {
    humanDuration = `${remainingDays} ${remainingDays === 1 ? "day" : "days"}`;
  } else if (remainingHours >= 1) {
    humanDuration = `< 1 day (~${remainingHours} ${remainingHours === 1 ? "hour" : "hours"})`;
  } else {
    humanDuration = "< 1 day (< 1 hour)";
  }

  const rawLedgerDetail = `Live until ledger #${liveUntilLedgerSeq.toLocaleString("en-US")} • Current #${currentLedger.toLocaleString("en-US")} (+${remainingLedgers.toLocaleString("en-US")} ledgers @ ~${SOROBAN_SECONDS_PER_LEDGER}s/ledger)`;

  return {
    currentLedger,
    liveUntilLedgerSeq,
    remainingLedgers,
    remainingHours,
    remainingDays,
    isArchived: false,
    humanDuration,
    estimatedExpirationIso,
    rawLedgerDetail,
  };
}

/**
 * Classifies a storage entry into one of the four calm Soroban storage health states.
 */
export function classifyStorageHealth(
  currentLedger: number,
  liveUntilLedgerSeq?: number,
  isArchived: boolean = false
): StorageHealthState {
  if (
    isArchived ||
    liveUntilLedgerSeq === undefined ||
    liveUntilLedgerSeq < currentLedger
  ) {
    return "archived";
  }
  const remainingLedgers = liveUntilLedgerSeq - currentLedger;
  if (remainingLedgers > STORAGE_HEALTH_THRESHOLDS.healthyMinLedgersExclusive) {
    return "healthy";
  }
  if (remainingLedgers > STORAGE_HEALTH_THRESHOLDS.criticalMaxLedgersInclusive) {
    return "expiring_soon";
  }
  return "critical";
}

/**
 * Formats the Account Settings Storage Health Summary Pill copy.
 */
export function formatStorageHealthPill(
  state: StorageHealthState,
  ttl: HumanTtlEstimate
): string {
  switch (state) {
    case "healthy": {
      const unit = ttl.remainingDays === 1 ? "day" : "days";
      return `Healthy • Active for ${ttl.remainingDays} ${unit}`;
    }
    case "expiring_soon": {
      const unit = ttl.remainingDays === 1 ? "day" : "days";
      return `Renewal Recommended • ${ttl.remainingDays} ${unit} left`;
    }
    case "critical": {
      if (ttl.remainingDays >= 1) {
        const unit = ttl.remainingDays === 1 ? "day" : "days";
        return `Action Needed • ${ttl.remainingDays} ${unit} left`;
      }
      return "Action Needed • < 1 day left";
    }
    case "archived":
      return "Archived • Safe to Restore";
  }
}

/**
 * Checks whether a contract ID or WASM hash is maintained by the protocol's
 * weekly singleton keepalive registry (`deployments/ttl-targets.json`).
 */
export function isProtocolSingletonTarget(
  target: { contractId?: string; wasmHash?: string },
  registry?: TtlTargetsRegistry
): boolean {
  if (!registry) {
    return false;
  }
  if (target.contractId && registry.contract_ids.includes(target.contractId)) {
    return true;
  }
  if (target.wasmHash) {
    const normalizedHash = target.wasmHash.toLowerCase();
    return registry.wasm_hashes.some((h) => h.toLowerCase() === normalizedHash);
  }
  return false;
}

function toStroopsBigInt(value: bigint | number | undefined): bigint {
  if (typeof value === "bigint") {
    return value >= 0n ? value : 0n;
  }
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0n;
  }
  return BigInt(Math.round(value));
}

/**
 * Converts simulated Soroban resource fees (stroops) into human-readable XLM and USDC estimates.
 */
export function stroopsToCostEstimate(
  totalStroops: bigint | number,
  xlmUsdRate: number = DEFAULT_XLM_USD_RATE
): RenewalCostEstimate {
  const stroopsBig = toStroopsBigInt(totalStroops);
  const xlm = Number(stroopsBig) / STROOPS_PER_XLM;
  const usdc = xlm * xlmUsdRate;
  const xlmFormatted = xlm === 0 ? "0.00" : xlm < 0.01 ? xlm.toFixed(4) : xlm.toFixed(2);
  const usdcFormatted = usdc === 0 ? "0.00" : usdc < 0.01 ? usdc.toFixed(3) : usdc.toFixed(2);

  return {
    totalStroops: stroopsBig,
    xlmFormatted,
    usdcFormatted,
    displayLabel: `~${xlmFormatted} XLM (~$${usdcFormatted} USDC)`,
  };
}

function pickWorstEntry(entries: EvaluatedStorageEntry[]): EvaluatedStorageEntry | undefined {
  let worst: EvaluatedStorageEntry | undefined;
  for (const entry of entries) {
    if (!worst) {
      worst = entry;
      continue;
    }
    const diff = STATE_SEVERITY[entry.state] - STATE_SEVERITY[worst.state];
    if (diff > 0) {
      worst = entry;
    } else if (diff === 0 && entry.ttl.remainingLedgers < worst.ttl.remainingLedgers) {
      worst = entry;
    }
  }
  return worst;
}

export interface BuildStorageHealthReportOptions {
  currentLedger: number;
  entries: StorageEntryTtlInput[];
  singletonRegistry?: TtlTargetsRegistry;
  renewalDays?: number;
  maxEntryTtl?: number;
  xlmUsdRate?: number;
  referenceTimeMs?: number;
}

/**
 * Evaluates all smart-account, policy, and satellite storage entries and builds
 * the complete Account Settings Storage Health Summary Pill, grouped breakdown,
 * and single primary CTA.
 */
export function buildAccountStorageHealthReport(
  options: BuildStorageHealthReportOptions
): AccountStorageHealthReport {
  const {
    currentLedger,
    entries,
    singletonRegistry,
    renewalDays = SOROBAN_DEFAULT_RENEWAL_DAYS,
    maxEntryTtl = SOROBAN_DEFAULT_MAX_ENTRY_TTL,
    xlmUsdRate = DEFAULT_XLM_USD_RATE,
    referenceTimeMs = Date.now(),
  } = options;

  const renewalLedgers = clampExtendToLedgers(renewalDays, maxEntryTtl);

  const evaluated: EvaluatedStorageEntry[] = entries.map((input) => {
    const ttl = ledgersToHumanTtl(
      currentLedger,
      input.liveUntilLedgerSeq,
      input.isArchived ?? false,
      referenceTimeMs
    );
    const state = classifyStorageHealth(
      currentLedger,
      input.liveUntilLedgerSeq,
      input.isArchived ?? false
    );
    return {
      id: input.id,
      label: input.label,
      category: input.category,
      kind: input.kind,
      ledgerKey: input.ledgerKey,
      contractId: input.contractId,
      wasmHash: input.wasmHash,
      isProtocolSingleton: isProtocolSingletonTarget(
        { contractId: input.contractId, wasmHash: input.wasmHash },
        singletonRegistry
      ),
      state,
      ttl,
      estimatedRenewalStroops: toStroopsBigInt(input.estimatedRenewalStroops),
      estimatedRestoreStroops: toStroopsBigInt(input.estimatedRestoreStroops),
    };
  });

  const groups: StorageBreakdownGroup[] = GROUP_ORDER.map((category) => {
    const groupEntries = evaluated.filter((e) => e.category === category);
    const worst = pickWorstEntry(groupEntries);
    return {
      category,
      title: GROUP_TITLES[category],
      worstState: worst?.state ?? "healthy",
      entries: groupEntries,
    };
  });

  // Protocol-maintained singletons only escalate the user's summary pill if they
  // fall into Critical or Archived; otherwise user-owned entries drive the pill.
  const pillCandidates = evaluated.filter(
    (e) => !e.isProtocolSingleton || e.state === "critical" || e.state === "archived"
  );
  const effectiveCandidates = pillCandidates.length > 0 ? pillCandidates : evaluated;
  const worstEntry = pickWorstEntry(effectiveCandidates);

  const pillState: StorageHealthState = worstEntry?.state ?? "healthy";
  const pillTtl =
    worstEntry?.ttl ??
    ledgersToHumanTtl(
      currentLedger,
      currentLedger + renewalLedgers,
      false,
      referenceTimeMs
    );

  const pill: StorageHealthSummaryPill = {
    state: pillState,
    label: formatStorageHealthPill(pillState, pillTtl),
    tone: STATE_TONE[pillState],
    reassuranceMessage: ARCHIVAL_REASSURANCE_COPY,
    worstEntryId: worstEntry?.id,
    rawLedgerDetail: worstEntry?.ttl.rawLedgerDetail,
  };

  const batchEntries = effectiveCandidates.length > 0 ? effectiveCandidates : evaluated;
  const archivedEntries = batchEntries.filter((e) => e.state === "archived");
  const hasArchivedEntries = archivedEntries.length > 0;

  const renewalStroops = batchEntries.reduce(
    (sum, entry) => sum + entry.estimatedRenewalStroops,
    0n
  );
  const restoreStroops = archivedEntries.reduce(
    (sum, entry) => sum + entry.estimatedRestoreStroops,
    0n
  );

  const estimatedRenewalCost = stroopsToCostEstimate(renewalStroops, xlmUsdRate);
  const estimatedRestoreCost = stroopsToCostEstimate(restoreStroops, xlmUsdRate);
  const combinedCost = stroopsToCostEstimate(renewalStroops + restoreStroops, xlmUsdRate);

  const primaryAction = hasArchivedEntries ? "restore_and_extend" : "extend_all";
  const primaryCtaLabel = hasArchivedEntries
    ? `Restore & Extend All (+${renewalDays} Days) • ${combinedCost.displayLabel}`
    : `Extend All (+${renewalDays} Days) • ${estimatedRenewalCost.displayLabel}`;

  return {
    currentLedger,
    pill,
    groups,
    primaryCtaLabel,
    primaryAction,
    renewalDays,
    renewalLedgers,
    estimatedRenewalCost,
    estimatedRestoreCost,
    hasArchivedEntries,
  };
}

/** Builds a `LedgerKey::ContractData` for a contract's instance storage. */
export function buildContractInstanceLedgerKey(contractId: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    })
  );
}

/** Builds a `LedgerKey::ContractCode` for a deployed WASM bytecode hash (64-hex). */
export function buildContractCodeLedgerKey(wasmHashHex: string): xdr.LedgerKey {
  const cleanHex = wasmHashHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    throw new Error(`Invalid 64-character WASM hash hex: ${wasmHashHex}`);
  }
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({
      hash: Buffer.from(cleanHex, "hex"),
    })
  );
}

/** Builds a `LedgerKey::ContractData` for a persistent storage entry. */
export function buildPersistentDataLedgerKey(
  contractId: string,
  key: xdr.ScVal
): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent(),
    })
  );
}

/**
 * Builds the persistent `LatchSmartAccountStorageKey::DeployedContract(index)`
 * ledger key for a smart account's registered satellite contracts.
 */
export function buildDeployedSatelliteRegistryKey(
  smartAccountId: string,
  index: number
): xdr.LedgerKey {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError(`Satellite index must be a non-negative integer, got ${index}`);
  }
  return buildPersistentDataLedgerKey(
    smartAccountId,
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("DeployedContract"),
      xdr.ScVal.scvU32(index),
    ])
  );
}

function buildChunkedExtendBatches(
  entries: EvaluatedStorageEntry[],
  extendTo: number,
  maxFootprintKeys: number,
  resourceFeeStroops: string
): ExtendTtlBatch[] {
  if (entries.length === 0) {
    return [];
  }
  const chunkSize = Math.max(1, maxFootprintKeys);
  const totalBatches = Math.ceil(entries.length / chunkSize);
  const batches: ExtendTtlBatch[] = [];

  for (let i = 0; i < totalBatches; i++) {
    const slice = entries.slice(i * chunkSize, (i + 1) * chunkSize);
    const readOnlyKeys = slice.map((e) => e.ledgerKey);
    const operation = Operation.extendFootprintTtl({ extendTo });
    const sorobanData = new SorobanDataBuilder()
      .setReadOnly(readOnlyKeys)
      .setResourceFee(resourceFeeStroops)
      .build();

    batches.push({
      batchIndex: i + 1,
      totalBatches,
      entryIds: slice.map((e) => e.id),
      readOnlyKeys,
      extendTo,
      operation,
      sorobanData,
    });
  }

  return batches;
}

export interface BatchExtendPlanOptions {
  renewalDays?: number;
  maxEntryTtl?: number;
  maxFootprintKeys?: number;
  resourceFeeStroops?: string;
  includeProtocolSingletons?: boolean;
}

/**
 * Builds the 1-click batch `Operation::ExtendFootprintTtl` transaction plan for active
 * entries, placing keys strictly in `readOnly` and excluding any archived entries.
 */
export function buildBatchExtendTtlPlan(
  entries: EvaluatedStorageEntry[],
  options: BatchExtendPlanOptions = {}
): ExtendTtlBatch[] {
  const {
    renewalDays = SOROBAN_DEFAULT_RENEWAL_DAYS,
    maxEntryTtl = SOROBAN_DEFAULT_MAX_ENTRY_TTL,
    maxFootprintKeys = DEFAULT_MAX_FOOTPRINT_KEYS,
    resourceFeeStroops = "100000",
    includeProtocolSingletons = false,
  } = options;

  const extendTo = clampExtendToLedgers(renewalDays, maxEntryTtl);

  // Never include archived entries in ExtendFootprintTtl; prioritize urgent items first.
  const activeEntries = entries
    .filter(
      (e) =>
        e.state !== "archived" &&
        (includeProtocolSingletons || !e.isProtocolSingleton || e.state === "critical")
    )
    .sort((a, b) => STATE_SEVERITY[b.state] - STATE_SEVERITY[a.state]);

  return buildChunkedExtendBatches(
    activeEntries,
    extendTo,
    maxFootprintKeys,
    resourceFeeStroops
  );
}

export interface TwoStepRestorationOptions {
  renewalDays?: number;
  maxEntryTtl?: number;
  maxFootprintKeys?: number;
  resourceFeeStroops?: string;
  includeAllActiveInStep2?: boolean;
}

/**
 * Builds the 2-step "Restore Archived Entry" plan mirroring `docs/ARCHIVE_RESTORATION.md`:
 * - Step 1: `Operation::RestoreFootprint` with ONLY archived keys in `readWrite`
 * - Step 2: `Operation::ExtendFootprintTtl` extending restored + active entries to `+180 Days`
 *   (and >= 500,000 ledgers) so newly restored entries do not immediately re-archive.
 */
export function buildTwoStepRestorationPlan(
  entries: EvaluatedStorageEntry[],
  options: TwoStepRestorationOptions = {}
): TwoStepRestorationPlan {
  const {
    renewalDays = SOROBAN_DEFAULT_RENEWAL_DAYS,
    maxEntryTtl = SOROBAN_DEFAULT_MAX_ENTRY_TTL,
    maxFootprintKeys = DEFAULT_MAX_FOOTPRINT_KEYS,
    resourceFeeStroops = "100000",
    includeAllActiveInStep2 = true,
  } = options;

  const rawExtendTo = clampExtendToLedgers(renewalDays, maxEntryTtl);
  const extendTo =
    maxEntryTtl - 1 >= SOROBAN_MIN_POST_RESTORE_LEDGERS
      ? Math.max(rawExtendTo, SOROBAN_MIN_POST_RESTORE_LEDGERS)
      : rawExtendTo;

  const archivedEntries = entries.filter((e) => e.state === "archived");

  let step1Restore: TwoStepRestorationPlan["step1Restore"] = null;
  if (archivedEntries.length > 0) {
    const readWriteKeys = archivedEntries.map((e) => e.ledgerKey);
    const operation = Operation.restoreFootprint({});
    const sorobanData = new SorobanDataBuilder()
      .setReadWrite(readWriteKeys)
      .setResourceFee(resourceFeeStroops)
      .build();

    step1Restore = {
      title: "Step 1: Restore from Archive",
      description:
        "Brings archived contract instances, WASM code, and persistent entries back into active Stellar ledger storage.",
      archivedEntryIds: archivedEntries.map((e) => e.id),
      readWriteKeys,
      operation,
      sorobanData,
      permissionlessNote:
        "RestoreFootprint is permissionless—any funded Stellar account or relayer can pay the restoration rent.",
    };
  }

  const step2Targets = entries.filter((e) => {
    if (e.state === "archived") {
      return true;
    }
    if (includeAllActiveInStep2) {
      return !e.isProtocolSingleton || e.state === "critical";
    }
    return e.state === "critical" || e.state === "expiring_soon";
  });

  const step2Batches = buildChunkedExtendBatches(
    step2Targets,
    extendTo,
    maxFootprintKeys,
    resourceFeeStroops
  );

  return {
    reassuranceMessage: ARCHIVAL_REASSURANCE_COPY,
    step1Restore,
    step2Extend: {
      title: `Step 2: Extend Active Window (+${renewalDays} Days)`,
      description:
        "Newly restored entries wake with a short minimum TTL (~1–16 ledgers). Extend immediately so your contracts stay active smoothly.",
      targetEntryIds: step2Targets.map((e) => e.id),
      extendTo,
      batches: step2Batches,
    },
  };
}
