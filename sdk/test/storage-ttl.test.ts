import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { StrKey, xdr } from "@stellar/stellar-sdk";
import {
  ARCHIVAL_REASSURANCE_COPY,
  SOROBAN_DEFAULT_MAX_ENTRY_TTL,
  SOROBAN_LEDGERS_PER_DAY,
  SOROBAN_MIN_POST_RESTORE_LEDGERS,
  buildAccountStorageHealthReport,
  buildBatchExtendTtlPlan,
  buildContractCodeLedgerKey,
  buildContractInstanceLedgerKey,
  buildDeployedSatelliteRegistryKey,
  buildPersistentDataLedgerKey,
  buildTwoStepRestorationPlan,
  clampExtendToLedgers,
  classifyStorageHealth,
  formatStorageHealthPill,
  isProtocolSingletonTarget,
  ledgersToHumanTtl,
} from "../src/storage-ttl.js";
import type { StorageEntryTtlInput, TtlTargetsRegistry } from "../src/types.js";

const TTL_TARGETS_PATH = new URL("../../deployments/ttl-targets.json", import.meta.url);
const TTL_TARGETS: TtlTargetsRegistry = JSON.parse(
  fs.readFileSync(TTL_TARGETS_PATH, "utf8")
);

const SMART_ACCOUNT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const SATELLITE_VAULT_ID = StrKey.encodeContract(Buffer.alloc(32, 2));
const CURRENT_LEDGER = 54_000_000;

describe("Storage TTL Health & Archival Risk UX", () => {
  it("formats the 4 summary pill states with calm Stellar terminology", () => {
    const healthyTtl = ledgersToHumanTtl(
      CURRENT_LEDGER,
      CURRENT_LEDGER + 142 * SOROBAN_LEDGERS_PER_DAY
    );
    assert.equal(
      classifyStorageHealth(CURRENT_LEDGER, healthyTtl.liveUntilLedgerSeq),
      "healthy"
    );
    assert.equal(
      formatStorageHealthPill("healthy", healthyTtl),
      "Healthy • Active for 142 days"
    );

    const expiringTtl = ledgersToHumanTtl(
      CURRENT_LEDGER,
      CURRENT_LEDGER + 18 * SOROBAN_LEDGERS_PER_DAY
    );
    assert.equal(
      classifyStorageHealth(CURRENT_LEDGER, expiringTtl.liveUntilLedgerSeq),
      "expiring_soon"
    );
    assert.equal(
      formatStorageHealthPill("expiring_soon", expiringTtl),
      "Renewal Recommended • 18 days left"
    );

    const criticalTtl = ledgersToHumanTtl(
      CURRENT_LEDGER,
      CURRENT_LEDGER + 4 * SOROBAN_LEDGERS_PER_DAY
    );
    assert.equal(
      classifyStorageHealth(CURRENT_LEDGER, criticalTtl.liveUntilLedgerSeq),
      "critical"
    );
    assert.equal(
      formatStorageHealthPill("critical", criticalTtl),
      "Action Needed • 4 days left"
    );

    const subDayTtl = ledgersToHumanTtl(CURRENT_LEDGER, CURRENT_LEDGER + 7_200);
    assert.equal(
      classifyStorageHealth(CURRENT_LEDGER, subDayTtl.liveUntilLedgerSeq),
      "critical"
    );
    assert.equal(
      formatStorageHealthPill("critical", subDayTtl),
      "Action Needed • < 1 day left"
    );

    const archivedTtl = ledgersToHumanTtl(CURRENT_LEDGER, undefined, true);
    assert.equal(classifyStorageHealth(CURRENT_LEDGER, undefined, true), "archived");
    assert.equal(
      formatStorageHealthPill("archived", archivedTtl),
      "Archived • Safe to Restore"
    );
  });

  it("translates raw ledger numbers into human-readable dates while keeping raw details", () => {
    const refMs = Date.UTC(2026, 0, 1, 0, 0, 0);
    const liveUntil = CURRENT_LEDGER + 18 * SOROBAN_LEDGERS_PER_DAY;
    const estimate = ledgersToHumanTtl(CURRENT_LEDGER, liveUntil, false, refMs);

    assert.equal(estimate.remainingDays, 18);
    assert.equal(estimate.humanDuration, "18 days");
    assert.equal(estimate.estimatedExpirationIso, "2026-01-19T00:00:00.000Z");
    assert.match(estimate.rawLedgerDetail, /54,311,040/);
    assert.match(estimate.rawLedgerDetail, /311,040 ledgers/);
  });

  it("cross-checks protocol singletons against deployments/ttl-targets.json and builds grouped breakdown", () => {
    const singletonVerifierId = TTL_TARGETS.contract_ids[0];
    const smartAccountWasmHash = TTL_TARGETS.wasm_hashes[13];

    assert.equal(
      isProtocolSingletonTarget({ contractId: singletonVerifierId }, TTL_TARGETS),
      true
    );
    assert.equal(
      isProtocolSingletonTarget({ wasmHash: smartAccountWasmHash }, TTL_TARGETS),
      true
    );
    assert.equal(
      isProtocolSingletonTarget({ contractId: SMART_ACCOUNT_ID }, TTL_TARGETS),
      false
    );

    const entries: StorageEntryTtlInput[] = [
      {
        id: "core-instance",
        label: "Smart Account Instance",
        category: "account_core",
        kind: "contract_instance",
        contractId: SMART_ACCOUNT_ID,
        ledgerKey: buildContractInstanceLedgerKey(SMART_ACCOUNT_ID),
        liveUntilLedgerSeq: CURRENT_LEDGER + 142 * SOROBAN_LEDGERS_PER_DAY,
        estimatedRenewalStroops: 1_500_000n,
      },
      {
        id: "core-singleton-verifier",
        label: "Ed25519 Verifier (Protocol Singleton)",
        category: "account_core",
        kind: "contract_instance",
        contractId: singletonVerifierId,
        ledgerKey: buildContractInstanceLedgerKey(singletonVerifierId),
        // Within weekly 30-day keepalive window; should NOT downgrade user pill
        liveUntilLedgerSeq: CURRENT_LEDGER + 25 * SOROBAN_LEDGERS_PER_DAY,
        estimatedRenewalStroops: 900_000n,
      },
      {
        id: "policy-session",
        label: "Session Policy Rule #1",
        category: "attached_policies",
        kind: "persistent_data",
        contractId: SMART_ACCOUNT_ID,
        ledgerKey: buildPersistentDataLedgerKey(
          SMART_ACCOUNT_ID,
          xdr.ScVal.scvSymbol("SessionRule1")
        ),
        liveUntilLedgerSeq: CURRENT_LEDGER + 18 * SOROBAN_LEDGERS_PER_DAY,
        estimatedRenewalStroops: 1_200_000n,
      },
      {
        id: "satellite-registry",
        label: "DeployedContract(0)",
        category: "satellite_contracts",
        kind: "persistent_data",
        contractId: SMART_ACCOUNT_ID,
        ledgerKey: buildDeployedSatelliteRegistryKey(SMART_ACCOUNT_ID, 0),
        liveUntilLedgerSeq: CURRENT_LEDGER + 4 * SOROBAN_LEDGERS_PER_DAY,
        estimatedRenewalStroops: 1_500_000n,
      },
    ];

    const report = buildAccountStorageHealthReport({
      currentLedger: CURRENT_LEDGER,
      entries,
      singletonRegistry: TTL_TARGETS,
    });

    assert.equal(report.pill.state, "critical");
    assert.equal(report.pill.label, "Action Needed • 4 days left");
    assert.equal(report.pill.reassuranceMessage, ARCHIVAL_REASSURANCE_COPY);
    assert.doesNotMatch(report.pill.reassuranceMessage, /deleting|deleted/i);

    assert.equal(report.groups.length, 3);
    assert.equal(report.groups[0].title, "Account Core");
    assert.equal(report.groups[1].title, "Attached Policies");
    assert.equal(report.groups[2].title, "Satellite Contracts");
    assert.equal(report.primaryAction, "extend_all");
    assert.equal(
      report.primaryCtaLabel,
      "Extend All (+180 Days) • ~0.42 XLM (~$0.05 USDC)"
    );
  });

  it("clamps extendTo below max_entry_ttl and excludes archived keys from ExtendFootprintTtl batches", () => {
    assert.equal(
      clampExtendToLedgers(180, SOROBAN_DEFAULT_MAX_ENTRY_TTL),
      3_110_399
    );

    const report = buildAccountStorageHealthReport({
      currentLedger: CURRENT_LEDGER,
      singletonRegistry: TTL_TARGETS,
      entries: [
        {
          id: "active-core",
          label: "Smart Account Instance",
          category: "account_core",
          kind: "contract_instance",
          contractId: SMART_ACCOUNT_ID,
          ledgerKey: buildContractInstanceLedgerKey(SMART_ACCOUNT_ID),
          liveUntilLedgerSeq: CURRENT_LEDGER + 10 * SOROBAN_LEDGERS_PER_DAY,
          estimatedRenewalStroops: 2_000_000n,
        },
        {
          id: "archived-vault",
          label: "Timelock Vault Instance",
          category: "satellite_contracts",
          kind: "contract_instance",
          contractId: SATELLITE_VAULT_ID,
          ledgerKey: buildContractInstanceLedgerKey(SATELLITE_VAULT_ID),
          isArchived: true,
          estimatedRestoreStroops: 1_800_000n,
          estimatedRenewalStroops: 2_000_000n,
        },
      ],
    });

    assert.equal(report.pill.state, "archived");
    assert.equal(report.pill.label, "Archived • Safe to Restore");
    assert.equal(report.primaryAction, "restore_and_extend");
    assert.match(report.primaryCtaLabel, /^Restore & Extend All \(\+180 Days\)/);

    const allEvaluated = report.groups.flatMap((g) => g.entries);
    const extendBatches = buildBatchExtendTtlPlan(allEvaluated);
    assert.equal(extendBatches.length, 1);
    assert.deepEqual(extendBatches[0].entryIds, ["active-core"]);
    assert.equal(extendBatches[0].extendTo, 3_110_399);
    assert.equal(extendBatches[0].readOnlyKeys.length, 1);
    assert.equal(
      extendBatches[0].sorobanData.resources().footprint().readWrite().length,
      0
    );
  });

  it("builds a 2-step RestoreFootprint -> ExtendFootprintTtl plan mirroring docs/ARCHIVE_RESTORATION.md", () => {
    const smartAccountWasmHash = TTL_TARGETS.wasm_hashes[13];
    const report = buildAccountStorageHealthReport({
      currentLedger: CURRENT_LEDGER,
      singletonRegistry: TTL_TARGETS,
      entries: [
        {
          id: "active-core",
          label: "Smart Account Instance",
          category: "account_core",
          kind: "contract_instance",
          contractId: SMART_ACCOUNT_ID,
          ledgerKey: buildContractInstanceLedgerKey(SMART_ACCOUNT_ID),
          liveUntilLedgerSeq: CURRENT_LEDGER + 15 * SOROBAN_LEDGERS_PER_DAY,
        },
        {
          id: "archived-vault-instance",
          label: "Timelock Vault Instance",
          category: "satellite_contracts",
          kind: "contract_instance",
          contractId: SATELLITE_VAULT_ID,
          ledgerKey: buildContractInstanceLedgerKey(SATELLITE_VAULT_ID),
          liveUntilLedgerSeq: CURRENT_LEDGER - 500,
        },
        {
          id: "archived-vault-owner",
          label: "Timelock Owner",
          category: "satellite_contracts",
          kind: "persistent_data",
          contractId: SATELLITE_VAULT_ID,
          ledgerKey: buildPersistentDataLedgerKey(
            SATELLITE_VAULT_ID,
            xdr.ScVal.scvSymbol("Owner")
          ),
          isArchived: true,
        },
        {
          id: "archived-wasm-code",
          label: "Smart Account WASM Code",
          category: "account_core",
          kind: "contract_code",
          wasmHash: smartAccountWasmHash,
          ledgerKey: buildContractCodeLedgerKey(smartAccountWasmHash),
          isArchived: true,
        },
      ],
    });

    const allEvaluated = report.groups.flatMap((g) => g.entries);
    const plan = buildTwoStepRestorationPlan(allEvaluated);

    assert.equal(plan.reassuranceMessage, ARCHIVAL_REASSURANCE_COPY);
    assert.ok(plan.step1Restore !== null);
    assert.deepEqual(plan.step1Restore.archivedEntryIds, [
      "archived-wasm-code",
      "archived-vault-instance",
      "archived-vault-owner",
    ]);
    assert.equal(plan.step1Restore.readWriteKeys.length, 3);
    assert.equal(
      plan.step1Restore.sorobanData.resources().footprint().readOnly().length,
      0
    );
    assert.ok(plan.step2Extend.extendTo >= SOROBAN_MIN_POST_RESTORE_LEDGERS);
    assert.equal(plan.step2Extend.batches.length, 1);
    assert.equal(plan.step2Extend.targetEntryIds.length, 4);
  });
});
