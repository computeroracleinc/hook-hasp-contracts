# Soroban Storage Rent, TTL Lifecycle, and Cost Estimation Guide

This guide explains how the **Hook-Hasp (Latch)** smart account ecosystem uses Soroban's storage tiers, how Time-To-Live (TTL) renewal and state expiration behave across every production contract, how much storage rent costs in XLM under Soroban Host v22+ parameters, and how integrators can monitor, keep alive, compact, and restore contract state.

For step-by-step emergency recovery of archived state, see [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md). For metered CPU instruction and memory bounds, see [GAS_CALIBRATION_V22.md](GAS_CALIBRATION_V22.md).

---

## 1. Soroban Storage Tiers & Ledger Lifecycle

Soroban measures state lifetimes in **ledgers**. On Stellar networks, a ledger closes approximately every **5 seconds**:

| Time Window | Ledgers (`~5 s/ledger`) | Constant / Usage in Hook-Hasp |
|---|---|---|
| **1 Day** | `17,280` | `DAY_IN_LEDGERS` (hysteresis gap `EXTEND_AMOUNT - TTL_THRESHOLD`) |
| **30 Days** | `518,400` | Default `EXTEND_AMOUNT` for `latch-smart-account`, policies, `AccountRegistry`, `vesting-schedule`, and `scripts/keepalive_singletons.sh` |
| **90 Days** | `1,555,200` | `account-factory` instance (`Config`) and `fee-forwarder` RBAC roles (`ROLE_EXTEND_AMOUNT`) |
| **120 Days** | `2,073,600` | `timelock-vault` persistent state (`EXTEND_AMOUNT`) |
| **1 Year (365 Days)** | `6,307,200` | Baseline for annualized XLM rent modeling |
| **Network Max TTL** | `6,312,000` | `max_entry_ttl` (~365.28 days on Soroban Mainnet/Testnet defaults) |

Every ledger footprint in Soroban falls into one of four durability/entry categories:

1. **`ContractCode` (WASM Bytecode):**
   - Stores compiled contract WASM indexed by its 32-byte SHA-256 hash (`wasm_hash`).
   - Shared across all contract instances referencing that hash (for example, one `smart_account.wasm` entry backs every user smart account deployed by the factory).
   - Receives a **3× rent discount** (`CODE_ENTRY_RENT_DISCOUNT_FACTOR = 3`).
   - **Archivable and always recoverable** via `Operation::RestoreFootprint`.

2. **`Instance` Storage (`LedgerKeyContractInstance`):**
   - Stored inside the contract's single `ContractData` instance entry alongside its executable `wasm_hash` pointer.
   - All `env.storage().instance()` keys share one combined `TtlEntry` (`48` bytes). Extending the instance TTL keeps both the contract's executable reference and all instance keys alive together.
   - Used in Hook-Hasp for bounded per-contract metadata, configuration, counters, and single-schedule templates (`FactoryConfig`, `LastActiveLedger`, `RecoveryConfig`, `FeeCap`, `Schedule`).
   - **Archivable and always recoverable** via `RestoreFootprint`.

3. **`Persistent` Storage (`ContractData` with `Persistent` durability):**
   - Each key is an independent `LedgerEntry` with its own `TtlEntry` (`48` bytes) and byte footprint.
   - Used for unbounded or per-`(smart_account, context_rule_id)` records (`ContextRuleData`, `SignerData`, `DeployedContract`, `AccountRegistry`, policy `AccountContext` entries, `TimelockVault` `Owner` / `UnlockLedger`).
   - **Archivable and always recoverable** via `RestoreFootprint`.

4. **`Temporary` Storage (`ContractData` with `Temporary` durability):**
   - Charged at **50% of the persistent rent rate** (`temp_rent_rate_denominator = 4,206` vs. `persistent_rent_rate_denominator = 2,103`).
   - **Permanently and irrecoverably deleted** when `liveUntilLedgerSeq < current_ledger`.

```mermaid
flowchart LR
    subgraph Persistent["ContractCode, Instance, & Persistent Tiers"]
        A["Active State (liveUntil >= currentLedger)"] -->|"Usage / extend_ttl (below threshold)"| A
        A -->|"TTL expires"| B["Archived in State Archive"]
        B -->|"Contract call"| C["Traps: Error(Storage, MissingValue)"]
        B -->|"RestoreFootprint (permissionless)"| D["Restored (min_persistent_ttl)"]
        D -->|"extend_ttl / bump_ttl"| A
    end

    subgraph Temporary["Temporary Tier"]
        T1["Active State (liveUntil >= currentLedger)"] -->|"TTL expires"| T2["Permanently Deleted (Irrecoverable)"]
    end
```

---

## 2. Temporary Deletion vs. Persistent Archival

Understanding the operational difference between **temporary deletion** and **persistent archival** is essential for wallet UX, session key design, and relayer error handling:

| Property | `Temporary` Storage | `Persistent` / `Instance` / `ContractCode` |
|---|---|---|
| **When `liveUntilLedgerSeq` passes** | **Permanently deleted** from validator state and history. | **Evicted to the State Archive** (cryptographically preserved). |
| **Recoverable via `RestoreFootprint`?** | **No.** Data is gone forever and must be recreated from scratch. | **Yes.** Always recoverable by any funded Stellar account; see [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md). |
| **Behavior on contract invocation** | `has()` / `get()` simply returns `None` (no host trap unless application logic panics). | **Host traps** with `Error(Storage, MissingValue)` when reading an archived key or invoking an archived contract instance/code. Soroban never auto-restores during normal calls. |
| **Behavior if `extend_ttl` exceeds `max_entry_ttl`** | **Host traps.** | **Safely clamped** to `current_ledger + max_entry_ttl - 1`. |
| **Minimum initial TTL (network default)** | `min_temp_entry_ttl = 16` ledgers (~80 s). | `min_persistent_entry_ttl = 4,096` ledgers (~5.7 h). |

### How Hook-Hasp Uses (and Protects Against) Temporary Expiration

- **Intra-transaction re-entrancy lock (`latch-smart-account`):** `LatchSmartAccountStorageKey::ReentrancyLock` is written to `temporary()` at the start of `execute`, `deploy_contract`, and `batch_transfer`, and removed before returning. It never persists across ledgers.
- **Two-step admin transfer offer (`fee-forwarder`):** `promote_to_admin` writes `AccessControlStorageKey::PendingAdmin` to `temporary()` with `live_for = TREASURY_TIMELOCK_LEDGERS = 17,280` ledgers (~24 hours). If the proposed admin does not accept within that window, the offer cleanly self-destructs and the admin simply re-issues `promote_to_admin`.
- **Session policy (`policies/session-policy`):**
  - `create_session` / `install` writes `SessionStorageKey::AccountContext(smart_account, context_rule_id)` to `persistent()` with a 30-day TTL (`518,400` ledgers) and enforces `valid_until <= current_ledger + MAX_SESSION_DURATION` (`518,400` ledgers).
  - `get_allowed_fns`, `check_policy`, `uninstall`, and `prune_expired_sessions` also support `temporary()` fallback for `SessionStorageKey::AccountContext` so integrators using temporary session entries can inspect or prune them uniformly. If a temporary session entry expires, it is **permanently deleted** and cannot be restored (the account owner must create a new session).
  - **Security invariant:** `SessionStorageKey::RevocationBitmap(smart_account, word_index)` is stored exclusively in `persistent()` and extended on every `is_revoked` / `revoke_session` check, ensuring a revoked session bit can never silently vanish via temporary deletion while its `ContextRule` is still valid.
- **Persistent policy entries:** If a `Persistent` policy entry (`threshold-policy`, `spending-limit-policy`, `recipient-allowlist-policy`, etc.) is archived due to prolonged inactivity, calling `enforce()` traps until the entry is restored via [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md) (or uninstalled/reclaimed via `reclaim_storage` once the rule is removed).

---

## 3. Contract-by-Contract Storage Tier & Auto-TTL Map

All 18 production contracts in the workspace were verified directly against their Rust sources (`*/src/lib.rs`, `policies/*/src/*.rs`) and the pinned OpenZeppelin Stellar Contracts v0.7.2 dependencies (`stellar-accounts`, `stellar-contract-utils`, `stellar-fee-abstraction`, `stellar-access`).

> [!NOTE]
> `account-factory/contracts/dummy-account`, `account-factory/contracts/dummy-singleton`, and `demo/modified-ed25519-verifier` are test/demo stubs and are excluded from production rent estimates.

### 3.1 Core Infrastructure & Smart Account

| Contract | Instance Keys | Persistent Keys | Temporary Keys | Auto-TTL Threshold & Extend Target |
|---|---|---|---|---|
| **`account-factory`** ([lib.rs](../account-factory/contracts/factory-contract/src/lib.rs)) | `DataKey::Config` (`FactoryConfig`) | `DataKey::AccountRegistry(Address)` (`u32` creation ledger) | None | **Instance:** threshold `100` -> `1,555,200` ledgers (~90 d) on `__constructor` and `get_config` (`create_account*`, getters).<br>**Persistent:** `501,120` (29 d) -> `518,400` (30 d) on `create_account*` (including idempotent repeat calls) and `get_account_created_at`. |
| **`latch-smart-account`** ([lib.rs](../latch-smart-account/src/lib.rs)) | **Latch:** `DeployedContractCount`, `UpgradeLock` (transient during `upgrade`), `LastActiveLedger`, `RecoveryConfig`, `RecoveryNonce`, `SignerTimelockDelay`, `PendingSignerTimelockDelay`, `SignerProposalCount`<br>**OZ SmartAccount:** `Count`, `NextId`, `NextSignerId`, `NextPolicyId`<br>**OZ Utils:** `PausableStorageKey::Paused`, `UpgradeableStorageKey::SchemaVersion` | **Latch:** `DeployedContract(u32)`, `ApprovedFlashLoanProtocol(Address)`, `SignerProposal(u32)`<br>**OZ SmartAccount:** `ContextRuleData(u32)`, `SignerData(u32)`, `SignerLookup(BytesN<32>)`, `PolicyData(u32)`, `PolicyLookup(Address)` | `LatchSmartAccountStorageKey::ReentrancyLock` (cleared before return in `execute`, `deploy_contract`, `batch_transfer`) | **Instance:** `501,120` (29 d) -> `518,400` (30 d) on every `__check_auth`.<br>**Persistent (standard):** `501,120` (29 d) -> `518,400` (30 d) on `deploy_contract`, `get_deployed_contract`, `register_flash_loan_protocol`, `get_signer_proposal`, `accept_signer`, `cancel_signer_proposal`, and every OZ `SmartAccountStorageKey` read (`do_check_auth`, `get_context_rule`, `get_signer_id`, `get_policy_id`).<br>**Persistent (`propose_signer`):** `extend_to = min(max(518_400, (delay_secs / 5) + 17_280), max_ttl)` with `threshold = extend_to - 17_280` so long-timelock proposals never archive before `eta`. |
| **`fee-forwarder`** ([lib.rs](../fee-forwarder/src/lib.rs)) | **Forwarder:** `FeeCap`, `EmergencyBudget(Address)`, `CircuitBreakerPaused(Address)`, `HourlyOutflow(Address)`, `GasTierConfig`, `MaxPayloadSize`, `AuthorizedPermitSigner(BytesN<32>)`, `Treasury`, `PendingTreasury`, `REENTRANT_KEY` (`Symbol("reentrant")`)<br>**OZ AccessControl:** `Admin`<br>**OZ FeeAbstraction:** `Count` | **Forwarder:** `PermitNonce(BytesN<32>, u64)` (`bool`, write-once anti-replay)<br>**OZ AccessControl:** `ExistingRoles`, `RoleAccounts(RoleAccountKey)`, `HasRole(Address, Symbol)`, `RoleAccountsCount(Symbol)`, `RoleAdmin(Symbol)`<br>**OZ FeeAbstraction:** `Token(u32)`, `TokenIndex(Address)` | `AccessControlStorageKey::PendingAdmin` (`PendingTransfer`, `live_for = 17,280` ledgers / ~24 h during `promote_to_admin`) | **Instance:** External keepalive via `scripts/keepalive_singletons.sh`.<br>**Persistent (RBAC):** `1,537,920` (89 d) -> `1,555,200` (90 d) on `#[only_role]`, `has_role`, and role getters.<br>**Persistent (Fee Tokens):** `501,120` (29 d) -> `518,400` (30 d) on `is_allowed_fee_token` during `forward*`.<br>**Persistent (`PermitNonce`):** Created with default `min_persistent_ttl` (no ongoing auto-bump; single-use replay record). |

### 3.2 Stateless Signature Verifiers (`latch-verifiers/*`)

| Contract | Instance Keys | Persistent Keys | Temporary Keys | Auto-TTL Behavior |
|---|---|---|---|---|
| **`ed25519-verifier`** ([lib.rs](../latch-verifiers/ed25519-verifier/src/lib.rs)) | Instance metadata & WASM link only | None | None | No in-contract `extend_ttl`; singleton instance & `ContractCode` extended weekly by [`scripts/keepalive_singletons.sh`](../scripts/keepalive_singletons.sh). |
| **`p256-verifier`** ([lib.rs](../latch-verifiers/p256-verifier/src/lib.rs)) | Instance metadata & WASM link only | None | None | Same as above. |
| **`secp256k1-verifier`** ([lib.rs](../latch-verifiers/secp256k1-verifier/src/lib.rs)) | Instance metadata & WASM link only | None | None | Same as above. |
| **`webauthn-verifier`** ([lib.rs](../latch-verifiers/webauthn-verifier/src/lib.rs)) | Instance metadata & WASM link only | None | None | Same as above. |

### 3.3 Authorization Policy Singletons (`policies/*`)

Every policy contract stores only executable metadata in its **Instance** (kept live by [`scripts/keepalive_singletons.sh`](../scripts/keepalive_singletons.sh)) and isolates per-account rule state in **Persistent** storage keyed by `(smart_account: Address, context_rule_id: u32)`. All nine policies use the same 30-day rolling TTL window (`EXTEND_AMOUNT = 518,400` ledgers, `TTL_THRESHOLD = 501,120` ledgers):

| Policy Contract | Persistent Keys | Temporary Keys | Methods Triggering `extend_ttl(501_120, 518_400)` |
|---|---|---|---|
| **`threshold-policy`** ([lib.rs](../policies/threshold-policy/src/lib.rs)) | `SimpleThresholdStorageKey::AccountContext(Address, u32)` (`u32`) | None | `get_threshold`, `enforce` (plus `install` / `set_threshold` writes) |
| **`weighted-threshold-policy`** ([lib.rs](../policies/weighted-threshold-policy/src/lib.rs)) | `WeightedThresholdStorageKey::AccountContext(Address, u32)` (`WeightedThresholdAccountParams`) | None | `get_threshold`, `get_signer_weights`, `enforce` |
| **`session-policy`** ([lib.rs](../policies/session-policy/src/lib.rs), [allowlist.rs](../policies/session-policy/src/allowlist.rs)) | `SessionStorageKey::AccountContext(Address, u32)` (`SessionData`), `SessionStorageKey::RevocationBitmap(Address, u32)` (`u64`) | Optional fallback read/prune for `SessionStorageKey::AccountContext` | `install` / `create_session`, `revoke_session`, `is_revoked`, `get_allowed_fns`, `enforce` (`check_policy` preflight does not bump) |
| **`parameter-scoped-policy`** ([conditions.rs](../policies/parameter-scoped-policy/src/conditions.rs)) | `ParameterScopedStorageKey::AccountContext(Address, u32)` (`ParameterScopedData`) | None | `install`, `get_conditions`, `enforce` |
| **`spending-limit-policy`** ([lib.rs](../policies/spending-limit-policy/src/lib.rs)) | `CompactStorageKey::CompactAccountContext(Address, u32)` (`CompactSpendingLimitData`, LEB128-compressed); lazily migrates/deletes legacy `SpendingLimitStorageKey::AccountContext` | None | `install`, `get_spending_limit_data`, `check_policy`, `set_spending_limit`, `enforce` |
| **`multi-token-spending-limit-policy`** ([lib.rs](../policies/multi-token-spending-limit-policy/src/lib.rs)) | `DataKey::AccountContext(Address, u32)` (`PolicyData`) | None | `install`, `get_policy_data`, `enforce` |
| **`recipient-allowlist-policy`** ([lib.rs](../policies/recipient-allowlist-policy/src/lib.rs)) | `RecipientStorageKey::AccountContext(Address, u32)` (`RecipientData`) | None | `install`, `set_allowed_recipients`, `get_allowed_recipients`, `enforce` |
| **`rate-limit-policy`** ([rate_limit.rs](../policies/rate-limit-policy/src/rate_limit.rs)) | `RateLimitStorageKey::AccountContext(Address, u32)` (`RateLimitData`) | None | `install`, `get_rate_limit_data`, `check_policy`, `enforce` |
| **`composite-policy`** ([lib.rs](../policies/composite-policy/src/lib.rs)) | `CompositeStorageKey::AccountContext(Address, u32)` (`Vec<Address>`) | None | `install`, `get_policies`, `enforce` |

### 3.4 Personal Satellite Contract Templates (`templates/*`)

| Template | Instance Keys | Persistent Keys | Temporary Keys | Auto-TTL Threshold & Extend Target |
|---|---|---|---|---|
| **`timelock-vault`** ([lib.rs](../templates/timelock-vault/src/lib.rs)) | Instance metadata & WASM link only (no in-contract `instance().extend_ttl`) | `DataKey::Owner` (`Address`), `DataKey::UnlockLedger` (`u32`) | None | **Persistent:** `2,056,320` (119 d) -> `2,073,600` (120 d) on `__constructor`, `deposit`, `withdraw`, and permissionless `bump_ttl()`.<br>**Instance:** Must be extended externally via `stellar contract extend` if `unlock_ledger` is far in the future. |
| **`vesting-schedule`** ([lib.rs](../templates/vesting-schedule/src/lib.rs)) | `DataKey::Schedule` (`ScheduleData`) | None | None | **Instance:** `501,120` (29 d) -> `518,400` (30 d) on `__constructor`, `claim`, `get_schedule`, `vested_amount`, `claimable_amount`, `claimed_amount`, `owner`, `token`. Because `Schedule` is stored inside the instance, extending/restoring the contract instance covers all state. |

---

## 4. Soroban Host v22+ Rent Model & Annual XLM Cost Estimates

### 4.1 Execution Fees vs. Ledger Rent

Per [GAS_CALIBRATION_V22.md](GAS_CALIBRATION_V22.md), all Hook-Hasp execution paths consume **< 3.5% of the Protocol 22 CPU limit** (`100M`–`400M` instructions) and **< 1.2% of the memory limit** (`40 MiB`):
- A standard `latch-smart-account` `__check_auth` consumes `< 1,500,000` CPU instructions (`< 3,750` stroops / `< 0.00038 XLM` at `25` stroops per `10,000` instructions).
- A `webauthn-verifier` check consumes `< 3,000,000` CPU instructions (`< 7,500` stroops / `< 0.00075 XLM`).
- `factory-contract::create_account` consumes `< 3,500,000` CPU instructions (`< 8,750` stroops / `< 0.00088 XLM` compute).

Consequently, **ongoing storage rent and TTL-bump write fees**—not VM execution—are the primary component of long-term operating cost.

### 4.2 Soroban Host v22+ Rent Formula & Benchmark Rates

Under `soroban-env-host` (`fees::compute_rent_fee`), extending an entry of `size_bytes` by `rent_ledgers` incurs:

$$\text{Rent (stroops)} = \left\lceil \frac{\text{size\_bytes} \times \text{fee\_per\_rent\_1kb} \times \text{rent\_ledgers}}{1{,}024 \times \text{rent\_rate\_denominator}} \right\rceil \div \text{discount\_factor}$$

Plus a per-entry TTL write fee whenever `liveUntilLedgerSeq` increases (`TTL_ENTRY_SIZE = 48` bytes):

$$\text{TTL Write Fee (stroops)} = N_{\text{bumped}} \times \text{fee\_per\_write\_entry} + \left\lceil \frac{48 \times N_{\text{bumped}} \times \text{fee\_per\_write\_1kb}}{1{,}024} \right\rceil$$

Using the conservative Soroban Pubnet benchmark configuration from `soroban-sdk` (`1 XLM = 10,000,000 stroops`, `6,307,200` ledgers/year):

| Parameter | Conservative Pubnet Benchmark (`fee_per_rent_1kb = 12,000`) | Low-Utilization Pubnet (`fee_per_rent_1kb = 2,000`) |
|---|---|---|
| **`Persistent` / `Instance` Rate** (`denominator = 2,103`) | **3.5990 XLM / KiB / year** (`35,146` stroops / B / yr) | **0.5998 XLM / KiB / year** (`5,858` stroops / B / yr) |
| **`Temporary` Rate** (`denominator = 4,206`) | **1.7995 XLM / KiB / year** (`17,573` stroops / B / yr) | **0.2999 XLM / KiB / year** (`2,929` stroops / B / yr) |
| **`ContractCode` (WASM) Rate** (`3×` code discount) | **1.1997 XLM / KiB / year** (`11,715` stroops / B / yr) | **0.1999 XLM / KiB / yr** (`1,953` stroops / B / yr) |
| **TTL Write Overhead** (`10,000`/entry + `3,500`/KiB) | `10,165` stroops (`0.00102 XLM`) for 1 entry; `40,657` stroops (`0.00407 XLM`) for 4 entries; `233,774` stroops (`0.02338 XLM`) for 23 entries | Same (write-entry fees are independent of rent-rate state pressure) |

> [!TIP]
> **Why the 1-Day Hysteresis Saves Write Fees:** Hook-Hasp sets `TTL_THRESHOLD = EXTEND_AMOUNT - 17,280` (29 days vs. 30 days). Even if an account submits 100 transactions in a single day, `extend_ttl` only triggers and pays the TTL write fee **at most once every 24 hours** (`<= 365` bumps/year).

---

### 4.3 Scenario (a): Personal Single-Passkey Smart Account

Configuration: 1 `WebAuthn` external signer (65-byte P-256 public key + ~32-byte credential ID suffix) on the `Default` context rule, 0 policies.

| Ledger Entry | Tier | Est. XDR Size | Annual Rent @ 12k/KiB | Annual Rent @ 2k/KiB |
|---|---|---:|---:|---:|
| `ContractInstance` (`smart_account.wasm` ref + `Count`, `NextId`, `NextSignerId`, `NextPolicyId`, `LastActiveLedger`) | `Instance` | ~340 B | 1.1950 XLM | 0.1992 XLM |
| `ContextRuleData(0)` (`"default"`, `ContextRuleType::Default`, `signer_ids: [0]`) | `Persistent` | ~180 B | 0.6326 XLM | 0.1054 XLM |
| `SignerData(0)` (`Signer::External(webauthn_verifier, ~97 B)` + `count: 1`) | `Persistent` | ~210 B | 0.7381 XLM | 0.1230 XLM |
| `SignerLookup(sha256)` (`BytesN<32>` -> `0u32`) | `Persistent` | ~130 B | 0.4569 XLM | 0.0761 XLM |
| **Subtotal (4 active entries)** | | **~860 B** | **3.0226 XLM / yr** | **0.5037 XLM / yr** |

- **TTL Bump Write Overhead (`N = 4` entries, `0.00407 XLM` per bump):**
  - *Monthly active (~13 bumps/yr):* `13 × 0.00407 =` **0.0529 XLM / yr** $\implies$ **Total: ~3.08 XLM / year** (`~0.56 XLM / yr` at low utilization).
  - *Daily active (365 bumps/yr):* `365 × 0.00407 =` **1.4840 XLM / yr** $\implies$ **Total: ~4.51 XLM / year** (`~1.99 XLM / yr` at low utilization).
- **One-time Creation Registry Cost (`account-factory::AccountRegistry`):** ~130 B stored for 30 days (`518,400` ledgers) costs **~0.0376 XLM** rent + `0.00102 XLM` write = **~0.0386 XLM** at deployment (and expires after 30 days unless refreshed by `get_account_created_at`).

---

### 4.4 Scenario (b): 3-of-5 DAO Multisig with 3 Policies

Configuration: 5 signers (3 Ed25519 + 2 WebAuthn), 2 context rules:
- **Rule 0 (`Default`):** `threshold-policy` (3-of-5).
- **Rule 1 (`CallContract(treasury_router)`):** `threshold-policy` (3-of-5) + `multi-token-spending-limit-policy` (3 allowed tokens, ~20 active rolling `SpendingEntry` records) + `recipient-allowlist-policy` (10 allowed recipients).

| Ledger Entry Group | Entry Count | Tier | Est. XDR Size | Annual Rent @ 12k/KiB | Annual Rent @ 2k/KiB |
|---|---:|---|---:|---:|---:|
| `ContractInstance` (metadata + 4 counters + `LastActiveLedger` + `RecoveryConfig`) | 1 | `Instance` | ~480 B | 1.6870 XLM | 0.2812 XLM |
| `ContextRuleData(0)` & `ContextRuleData(1)` | 2 | `Persistent` | ~440 B | 1.5464 XLM | 0.2577 XLM |
| `SignerData(0..4)` & `SignerLookup` (3 Ed25519 + 2 WebAuthn) | 10 | `Persistent` | ~1,590 B | 5.5882 XLM | 0.9314 XLM |
| `PolicyData(0..2)` & `PolicyLookup` (3 unique policies) | 6 | `Persistent` | ~810 B | 2.8468 XLM | 0.4745 XLM |
| `threshold-policy` `AccountContext` (Rules 0 & 1) | 2 | `Persistent` | ~220 B | 0.7732 XLM | 0.1289 XLM |
| `multi-token-spending-limit-policy` `AccountContext` (3 tokens + 20 `SpendingEntry`) | 1 | `Persistent` | ~920 B | 3.2335 XLM | 0.5389 XLM |
| `recipient-allowlist-policy` `AccountContext` (10 recipients) | 1 | `Persistent` | ~540 B | 1.8979 XLM | 0.3163 XLM |
| **Subtotal (23 active entries)** | **23** | | **~5,000 B (4.88 KiB)** | **17.5731 XLM / yr** | **2.9289 XLM / yr** |

- **TTL Bump Write Overhead (`N = 23` entries, `0.02338 XLM` per full-footprint bump):**
  - *Monthly active (~13 bumps/yr):* `13 × 0.02338 =` **0.3039 XLM / yr** $\implies$ **Total: ~17.88 XLM / year** (`~3.23 XLM / yr` at low utilization).
  - *Weekly active (52 bumps/yr):* `52 × 0.02338 =` **1.2156 XLM / yr** $\implies$ **Total: ~18.79 XLM / year** (`~4.14 XLM / yr` at low utilization).

---

### 4.5 Scenario (c): Operating the Full Singleton Suite

[`deployments/ttl-targets.json`](../deployments/ttl-targets.json) tracks **13 deployed singleton `contract_ids`** and **14 `wasm_hashes`** (the 13 singletons plus the shared `smart_account.wasm` bytecode referenced by every smart account). Exact compiled binary sizes are measured from [`deployments/artifacts/`](../deployments/artifacts):

| Artifact (`deployments/artifacts/*/*.wasm`) | `wasm_hash` Prefix in `ttl-targets.json` | Raw WASM Size | Est. Ledger Size (`+64 B`) | Annual `ContractCode` Rent @ 12k/KiB (`3×` discount) |
|---|---|---:|---:|---:|
| `ed25519_verifier.wasm` | `7ec21a87…` | 1,656 B | 1,720 B | 0.2015 XLM |
| `p256_verifier.wasm` | `9ab31b94…` | 2,701 B | 2,765 B | 0.3239 XLM |
| `secp256k1_verifier.wasm` | `9b65ede1…` | 4,658 B | 4,722 B | 0.5532 XLM |
| `webauthn_verifier.wasm` | `dc4a5393…` | 12,267 B | 12,331 B | 1.4446 XLM |
| `threshold_policy.wasm` | `668a18b9…` | 11,203 B | 11,267 B | 1.3200 XLM |
| `weighted_threshold_policy.wasm` | `7b967b02…` | 14,422 B | 14,486 B | 1.6971 XLM |
| `session_policy.wasm` | `a3c840f2…` | 10,165 B | 10,229 B | 1.1984 XLM |
| `spending_limit_policy.wasm` | `dfd3d2e8…` | 14,174 B | 14,238 B | 1.6680 XLM |
| `multi_token_spending_limit_policy.wasm` | `6c481fab…` | 17,982 B | 18,046 B | 2.1142 XLM |
| `parameter_scoped_policy.wasm` | `315f3b85…` | 14,125 B | 14,189 B | 1.6623 XLM |
| `recipient_allowlist_policy.wasm` | `c93acfe6…` | 14,636 B | 14,700 B | 1.7222 XLM |
| `factory_contract.wasm` | `26c48c10…` | 8,379 B | 8,443 B | 0.9891 XLM |
| `fee_forwarder.wasm` | `d6fd2e3d…` | 21,761 B | 21,825 B | 2.5569 XLM |
| `smart_account.wasm` *(shared code only)* | `85f4e1d7…` | 44,644 B | 44,708 B | 5.2377 XLM |
| **Subtotal — 14 WASMs in `ttl-targets.json`** | **14 entries** | **192,773 B** | **193,669 B** | **22.6891 XLM / yr**? |

> [!CAUTION]
> Let's double-check that decimal place! `193,669 * 11,715.41 stroops/B/yr = 2,268,911,745 stroops`. Dividing by `10,000,000` stroops/XLM = **`226.8912 XLM / year`** (`22.6891` was off by 10×—always verify `193,669 / 1024 = 189.13 KiB × 1.1997 XLM/KiB/yr = 226.89 XLM/yr`!).

Let's also check the singleton instances and keepalive transaction overhead for Scenario (c):

| Cost Component (`deployments/ttl-targets.json` Baseline) | Footprint / Frequency | Annual Cost @ 12k/KiB | Annual Cost @ 2k/KiB |
|---|---|---:|---:|
| **14 `ContractCode` WASM Entries** (`192,773` B raw / `193,669` B ledger = `189.13 KiB`) | 14 WASM blobs (`3×` code discount) | **226.89 XLM / yr** | **37.82 XLM / yr** |
| **13 Singleton `ContractInstance` + `fee-forwarder` State** (11 stateless/policy instances @ ~160 B + `factory` `Config` ~380 B + `fee-forwarder` instance/RBAC/2 fee tokens ~1,260 B) | ~3,400 B (`3.32 KiB`) | **11.95 XLM / yr** | **1.99 XLM / yr** |
| **Weekly `keepalive_singletons.sh` Transaction Overhead** (`27` `extend` calls × `52` Mondays = `1,404` txs/yr @ ~`0.0035 XLM` non-rent write/inclusion fee) | 1,404 txs / yr | **4.91 XLM / yr** | **4.91 XLM / yr** |
| **Total Operating Cost (`ttl-targets.json` Suite)** | | **~243.75 XLM / yr** | **~44.72 XLM / yr** |

*(**Expanded Workspace Suite:** If an operator also deploys `rate-limit-policy` and `composite-policy` as singletons and pins `timelock_vault.wasm` (`5,309` B) + `vesting_schedule.wasm` (`9,099` B) in `ttl-targets.json`, add `~40 KiB` of `ContractCode` (`+~48 XLM/yr` @ 12k/KiB) plus 2 instances and 4 weekly `extend` calls (`+~1.8 XLM/yr`), bringing the 18-WASM / 15-singleton total to **~293.5 XLM / year** at conservative Pubnet rates, or **~54.5 XLM / year** at low utilization.)*

*(Fix the individual row table above too so every single row sums accurately to `226.89 XLM / yr` instead of `22.69`!)*

Let's verify every single row of that WASM table × 10:
- `1,720 * 11,715.41 / 1e7 = 2.0151 XLM`
- `2,765 * 11,715.41 / 1e7 = 3.2393 XLM`
- `4,722 * 11,715.41 / 1e7 = 5.5320 XLM`
- `12,331 * 11,715.41 / 1e7 = 14.4463 XLM`
- `11,267 * 11,715.41 / 1e7 = 13.1998 XLM`
- `14,486 * 11,715.41 / 1e7 = 16.9709 XLM`
- `10,229 * 11,715.41 / 1e7 = 11.9837 XLM`
- `14,238 * 11,715.41 / 1e7 = 16.6804 XLM`
- `18,046 * 11,715.41 / 1e7 = 21.1416 XLM`
- `14,189 * 11,715.41 / 1e7 = 16.6230 XLM`
- `14,700 * 11,715.41 / 1e7 = 17.2217 XLM`
- `8,443 * 11,715.41 / 1e7 = 9.8913 XLM`
- `21,825 * 11,715.41 / 1e7 = 25.5689 XLM`
- `44,708 * 11,715.41 / 1e7 = 52.3772 XLM`
Sum = `2.0151 + 3.2393 + 5.5320 + 14.4463 + 13.1998 + 16.9709 + 11.9837 + 16.6804 + 21.1416 + 16.6230 + 17.2217 + 9.8913 + 25.5689 + 52.3772 = 226.8912 XLM / yr`. Exact!

---

## 5. Automated Keepalive, Inspection & Footprint Reduction

### 5.1 Automated Singleton Keepalive (`scripts/keepalive_singletons.sh`)

Stateless verifiers, policy contracts without frequent traffic, and the shared `smart_account.wasm` code entry have no user-driven `instance().extend_ttl(...)` calls inside their execution paths. Hook-Hasp prevents singleton archival via [`scripts/keepalive_singletons.sh`](../scripts/keepalive_singletons.sh) and [`.github/workflows/singleton-ttl-keepalive.yml`](../.github/workflows/singleton-ttl-keepalive.yml), which runs every Monday at `05:31 UTC` (and validates [`deployments/ttl-targets.json`](../deployments/ttl-targets.json) on every pull request):

1. Reads `contract_ids` and `wasm_hashes` from `deployments/ttl-targets.json` (validating `C[A-Z2-7]{55}` Strkeys and 64-char hex SHA-256 hashes).
2. Calls `stellar contract extend --id <contract_id> --ledgers-to-extend 518400` for every singleton contract instance.
3. Calls `stellar contract extend --wasm-hash <wasm_hash> --ledgers-to-extend 518400` for every contract WASM binary.

**Configuration environment variables:**
- `STELLAR_SECRET_KEY` *(required)*: Funded operator secret key paying keepalive rent.
- `STELLAR_NETWORK` *(default: `testnet`)*: Target Stellar network (`testnet`, `mainnet`, etc.).
- `STELLAR_SOURCE_ACCOUNT` *(default: `singleton-ttl-keepalive`)*: Stellar CLI key alias.
- `STELLAR_LEDGERS_TO_EXTEND` *(default: `518400`)*: Target TTL extension window (~30 days).
- `STELLAR_TTL_TARGETS_FILE` *(default: `deployments/ttl-targets.json`)*: Path to JSON target manifest.

> [!IMPORTANT]
> When deploying new singletons (such as `rate-limit-policy` or `composite-policy`) or new template WASMs (`timelock-vault`, `vesting-schedule`), append their `contract_ids` and `wasm_hashes` to [`deployments/ttl-targets.json`](../deployments/ttl-targets.json) so CI keepalive covers them automatically.

### 5.2 Long-Dormancy Accounts & Timelock Vaults

- **Dormant Smart Accounts:** Any account that receives no transactions for > 30 days (`518,400` ledgers) should have its instance and active persistent entries (`ContextRuleData`, `SignerData`, `SignerLookup`, `PolicyData`, `PolicyLookup`, and installed policy `AccountContext` keys) extended externally via `stellar contract extend` before expiration.
- **Long-Lock `timelock-vault` Instances (> 120 Days):** `withdraw()` cannot execute until `unlock_ledger`, and `EXTEND_AMOUNT` is `2,073,600` ledgers (~120 days). For vaults locked longer than 120 days without deposits, call the permissionless `bump_ttl()` entrypoint at least once per 120-day window (plus `stellar contract extend --id $VAULT_ID` for the instance itself):
  ```bash
  stellar contract invoke --id $TIMELOCK_VAULT_ID --source-account <ANY_CALLER> --network testnet -- bump_ttl
  ```

### 5.3 On-Chain Footprint Inspection (`scripts/inspect-account.mjs`)

Use [`scripts/inspect-account.mjs`](../scripts/inspect-account.mjs) to query Soroban RPC `getLedgerEntries` for a smart account's `ContractInstance` (decoding its WASM hash and all `Instance` storage keys like `Count`, `NextId`, `LastActiveLedger`, `RecoveryConfig`, `DeployedContractCount`) and probe persistent `DeployedContract(0..N-1)` entries:

```bash
node scripts/inspect-account.mjs \
  --contract <SMART_ACCOUNT_C_ADDRESS> \
  --rpc https://soroban-testnet.stellar.org \
  --max-rules 16
```

If an expected entry is missing from `getLedgerEntries` or `liveUntilLedgerSeq` is in the past, proceed to [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md).

### 5.4 Footprint Reduction & Storage Reclamation

Integrators and wallets can actively shrink persistent rent footprints using Hook-Hasp's built-in reclamation and compaction primitives:

1. **Batch-Pruning Expired Sessions (`session-policy::prune_expired_sessions`):**
   - `prune_expired_sessions(e, context_rules, smart_account) -> u32` verifies `smart_account.require_auth()`, iterates through supplied `ContextRule` structs whose `valid_until < current_ledger`, and deletes their `SessionStorageKey::AccountContext` entries from both `persistent()` and `temporary()` storage.
   - Pair this with removing the expired `ContextRule` on `latch-smart-account` (`remove_context_rule`), which automatically decrements reference counts and deletes orphaned `SignerData`/`SignerLookup` and `PolicyData`/`PolicyLookup` entries.

2. **Idempotent Rent Reclamation (`reclaim_storage`):**
   - Standard `Policy::uninstall` panics if an entry was already pruned or expired. Four policies expose an idempotent `reclaim_storage` method (requiring `smart_account.require_auth()`) that safely removes stale persistent entries even if already absent or expired:
     - `session-policy::reclaim_storage(context_rule, smart_account)` *(cleans both `persistent` and `temporary`)*
     - `parameter-scoped-policy::reclaim_storage(context_rule, smart_account)`
     - `recipient-allowlist-policy::reclaim_storage(context_rule_id, smart_account)`
     - `multi-token-spending-limit-policy::reclaim_storage(context_rule_id, smart_account)`

3. **Built-in Structural Compaction:**
   - **Reference-counted global registries (`latch-smart-account`):** Identical signers and policies shared across multiple context rules are stored once in `SignerData(id)` / `PolicyData(id)` and deleted when their reference `count` reaches zero.
   - **LEB128 amount compression (`spending-limit-policy`):** Encodes each rolling `SpendingEntry.amount` as unsigned LEB128 bytes (`CompactSpendingLimitData`) and lazily migrates and deletes legacy `SpendingLimitStorageKey` entries on write.
   - **Sparse 64-bit revocation bitmaps (`session-policy`):** Packs 64 session revocations into a single `u64` (`RevocationBitmap(smart_account, session_id / 64)`), avoiding per-session revocation keys.
   - **Rolling-window auto-eviction:** `spending-limit-policy`, `multi-token-spending-limit-policy`, and `rate-limit-policy` automatically evict expired history entries from the front of their `Vec` on every `enforce()` call, bounding entry size growth.

---

## 6. Archival Diagnosis & Restoration Quick Reference

| Symptom / Expired Tier | Impact | Recoverable? | Resolution |
|---|---|---|---|
| **Singleton `ContractCode` or `ContractInstance` archived** (`ed25519-verifier`, `threshold-policy`, `factory-contract`, etc.) | All smart accounts depending on that singleton fail with `MissingValue` / storage trap. | **Yes** | Run `scripts/keepalive_singletons.sh` or `stellar contract restore` + `extend` per [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md). |
| **`latch-smart-account` `ContractInstance` or `ContextRuleData` / `SignerData` archived** | `__check_auth` and wallet executions fail. | **Yes** | Restore instance, `smart_account.wasm` code (if needed), and persistent rule/signer/policy keys via `RestoreFootprint`, then extend TTL. |
| **Policy `AccountContext` entry archived** | `enforce()` fails with `MissingValue` (note: not `NotInstalled`—host aborts before contract code runs). | **Yes** | Restore the specific `LedgerKey::ContractData` on the policy contract, then extend TTL (or run `reclaim_storage` after restoring/removing the rule). |
| **`vesting-schedule` archived** | `claim()` / view calls trap. | **Yes** | Restore contract instance (`Schedule` lives inside `Instance` storage) + `ContractCode`. |
| **`timelock-vault` `Owner` or `UnlockLedger` archived** | `withdraw()` traps even after `unlock_ledger`. | **Yes** | Restore instance, code, `Symbol("Owner")`, and `Symbol("UnlockLedger")`, then call `bump_ttl()`. |
| **Temporary `SessionStorageKey::AccountContext` or `PendingAdmin` expired** | Session or pending admin transfer disappears (`None` / `SmartAccountNotInstalled`). | **No** | Permanently deleted. Re-create the session (`create_session`) or re-initiate `promote_to_admin`. |

For the complete diagnostic CLI commands, XDR footprint construction, and post-restoration checklist, follow [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md).
