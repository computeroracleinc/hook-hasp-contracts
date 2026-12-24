# Institutional DeFi Policy Recipe Catalog (`hook-hasp`)

This catalog provides **8 production-ready, copy-pasteable policy composition recipes** for `LatchSmartAccount` across consumer wallets, DAO treasuries, automated DeFi bots, corporate expense accounts, gaming sessions, cold vaults, payroll batching, and defense-in-depth institutional settlement.

All parameter structs, contract entrypoints, error codes, and `ScVal` encodings in this guide are verified directly against `policies/*/src/lib.rs`, `latch-smart-account/src/lib.rs`, `latch-verifiers/*/src/lib.rs`, and `sdk/src/policies.ts`.

---

## Table of Contents

1. [Architecture & Policy Evaluation Model](#1-architecture--policy-evaluation-model)
2. [9-Policy Parameter & Scope Reference Matrix](#2-9-policy-parameter--scope-reference-matrix)
3. [Soroban CPU & Ledger Footprint Overhead Summary](#3-soroban-cpu--ledger-footprint-overhead-summary)
4. [Recipe 1: Hot Daily Spending Wallet](#4-recipe-1-hot-daily-spending-wallet)
5. [Recipe 2: DAO Operations Treasury](#5-recipe-2-dao-operations-treasury)
6. [Recipe 3: Automated Yield Harvester Bot](#6-recipe-3-automated-yield-harvester-bot)
7. [Recipe 4: Multi-Currency Corporate Expense Account](#7-recipe-4-multi-currency-corporate-expense-account)
8. [Recipe 5: On-Chain Game Session](#8-recipe-5-on-chain-game-session)
9. [Recipe 6: High-Security Cold Vault](#9-recipe-6-high-security-cold-vault)
10. [Recipe 7: Payroll Batch Distributor](#10-recipe-7-payroll-batch-distributor)
11. [Recipe 8: Layered Defense-in-Depth Rule](#11-recipe-8-layered-defense-in-depth-rule)
12. [Policy Interaction Edge Cases & Security Warnings](#12-policy-interaction-edge-cases--security-warnings)

---

## 1. Architecture & Policy Evaluation Model

When a transaction invokes `require_auth()` on a `LatchSmartAccount`, the Soroban host calls `__check_auth(signature_payload, signatures, auth_contexts)`, which delegates to `stellar_accounts::smart_account::do_check_auth`:

1. **Context-to-Rule Routing**: Every `Context` in `auth_contexts` is matched against a `ContextRule` selected via `AuthPayload.context_rule_ids`:
   - `ContextRuleType::Default` — wildcard rule covering self-administration (`add_context_rule`, `add_policy`, `upgrade`, `set_signer_timelock_delay`, `set_recovery_config`, `batch_transfer`) and unmatched calls.
   - `ContextRuleType::CallContract(Address)` — matches `Context::Contract` invocations targeting that exact contract address.
   - `ContextRuleType::CreateContract(BytesN<32>)` — matches `CreateContract` / `CreateContractWithCtor` host deployments of that exact WASM hash.
2. **Signer Authentication**: Signers attached to the rule are authenticated as `Signer::Delegated(Address)` (host account/contract auth) or `Signer::External(verifier_address, key_data)` (dispatched to `ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, or `webauthn-verifier`).
3. **Policy Enforcement (AND semantics)**: Every policy attached to the matched `ContextRule` has its `enforce(context, authenticated_signers, context_rule, smart_account)` called. **All** policies must succeed; if any single policy panics, the entire authorization check fails closed.
4. **Hard Limits**: OpenZeppelin `stellar-accounts 0.7.2` enforces `MAX_SIGNERS = 15` and `MAX_POLICIES = 5` directly on a single `ContextRule`. To chain more than 5 policies—or to enforce a deterministic fail-fast evaluation order—attach `CompositePolicy` (`MAX_POLICIES = 10` child policies).

> [!IMPORTANT]
> Never remove or omit the `ContextRuleType::Default` admin rule (`Rule 0`). All `SmartAccount` self-management mutations (`add_context_rule`, `add_policy`, `remove_policy`, `propose_signer`, `upgrade`, `pause`) require `e.current_contract_address().require_auth()`. A smart account without a reachable `Default` rule is permanently bricked.

---

## 2. 9-Policy Parameter & Scope Reference Matrix

Soroban `#[contracttype]` structs serialize on the wire as `ScVal::Map` (`scvMap`) with **alphabetically sorted `Symbol` keys** (`scvSymbol`). Passing unsorted map keys to Soroban `TryFromVal` / `install` fails deserialization.

| Policy Crate & Contract | Rust `AccountParams` Struct & Fields | Canonical `ScMap` Keys (Sorted) | Allowed `ContextRuleType` | Method Constraint | SDK Helper / Key Limits |
|---|---|---|---|---|---|
| `threshold-policy`<br>(`ThresholdPolicy`) | `SimpleThresholdAccountParams`<br>`{ threshold: u32 }` | `["threshold"]` | Any (`Default`, `CallContract`, `CreateContract`) | Any | `threshold >= 1 && threshold <= signers.len()` |
| `weighted-threshold-policy`<br>(`WeightedThresholdPolicy`) | `WeightedThresholdAccountParams`<br>`{ signer_weights: Map<Signer, u32>, threshold: u32 }` | `["signer_weights", "threshold"]` | Any | Any | `threshold >= 1 && threshold <= sum(weights)` |
| `session-policy`<br>(`SessionPolicy`) | `SessionAccountParams`<br>`{ allowed_fns: Vec<Symbol> }` | `["allowed_fns"]` | `CallContract` only | `fn_name` in `allowed_fns` | [`encodeSessionPolicyParams`](../sdk/src/policies.ts#L6-L15)<br>`1..=10` fns; `valid_until` <= `518_400` ledgers (~30d) |
| `parameter-scoped-policy`<br>(`ParameterScopedPolicy`) | `ParameterScopedAccountParams`<br>`{ conditions: Map<Symbol, Vec<Condition>> }` | `["conditions"]`<br>(`Condition`: `["arg_index", "expected_value", "operator"]`) | `CallContract` only | `fn_name` must exist in `conditions` | `1..=10` fns; `1..=5` conditions/fn; `Operator` is `u32` `0..=5` |
| `spending-limit-policy`<br>(`SpendingLimitPolicy`) | `SpendingLimitAccountParams`<br>`{ spending_limit: i128, period_ledgers: u32 }` | `["period_ledgers", "spending_limit"]` | `CallContract` only | `fn_name == "transfer"` (`args[2]: i128 >= 0`) | Compact unsigned LEB128 history; `MAX_HISTORY_ENTRIES = 1000` |
| `multi-token-spending-limit-policy`<br>(`MultiTokenSpendingLimitPolicy`) | `MultiTokenSpendingLimitAccountParams`<br>`{ period_ledgers: u32, spending_limit_usd: i128, oracle_address: Address, allowed_tokens: Vec<Address> }` | `["allowed_tokens", "oracle_address", "period_ledgers", "spending_limit_usd"]` | `CallContract` only | `fn_name == "transfer"` (`args[2]: i128 > 0`) | Whole-USD cap (`ceil` rounding, min `$1`); SEP-40 `MAX_STALENESS_LEDGERS = 100`; `MAX_HISTORY_ENTRIES = 1000` |
| `recipient-allowlist-policy`<br>(`RecipientAllowlistPolicy`) | `RecipientAccountParams`<br>`{ allowed_recipients: Vec<Address> }` | `["allowed_recipients"]` | `CallContract` only | `fn_name == "transfer"` (`args[1]: Address`) | [`encodeRecipientAllowlistParams`](../sdk/src/policies.ts#L20-L29) (`1..=10` CRC16 `G`/`C` strkeys) |
| `rate-limit-policy`<br>(`RateLimitPolicy`) | `RateLimitAccountParams`<br>`{ max_calls_per_window: u32, period_ledgers: u32 }` | `["max_calls_per_window", "period_ledgers"]` | `CallContract` only | Any contract call (tracked per `fn_name`) | `max_calls_per_window > 0`, `period_ledgers > 0`; `MAX_HISTORY_ENTRIES = 1000` |
| `composite-policy`<br>(`CompositePolicy`) | `CompositeAccountParams`<br>`{ policies: Vec<Address> }` | `["policies"]` | Any (subject to child policies) | Inherited from all child policies | `1..=10` unique non-self child addresses; children must be pre-installed |

> [!NOTE]
> In [`sdk/src/policies.ts`](../sdk/src/policies.ts#L17-L29), the JSDoc comment for `encodeRecipientAllowlistParams` refers to `RecipientAllowlistParams`, while the deployed Rust `#[contracttype]` in [`policies/recipient-allowlist-policy/src/lib.rs`](../policies/recipient-allowlist-policy/src/lib.rs#L51) is named `RecipientAccountParams`. Both represent the exact same wire encoding: an `ScMap` with a single `"allowed_recipients"` symbol key mapped to `Vec<Address>`.

### `ParameterScopedPolicy` Wire Encoding Quick Reference

`ParameterScopedAccountParams` embeds two custom types defined in [`policies/parameter-scoped-policy/src/conditions.rs`](../policies/parameter-scoped-policy/src/conditions.rs#L37-L68):

- **`Operator` (`#[repr(u32)]` integer enum — encode as `ScVal::U32`)**:
  - `0` = `Operator::Eq` (`==`)
  - `1` = `Operator::Neq` (`!=`)
  - `2` = `Operator::Gt` (`>`)
  - `3` = `Operator::Gte` (`>=`)
  - `4` = `Operator::Lt` (`<`)
  - `5` = `Operator::Lte` (`<=`)
- **`ExpectedValue` (data enum — encode as `ScVal::Vec([ScVal::Symbol(variant), value])`)**:
  - `["U32", u32]`, `["I32", i32]`, `["U64", u64]`, `["I64", i64]`, `["U128", u128]`, `["I128", i128]`, `["Sym", Symbol]`, `["Addr", Address]`
  - `Sym` and `Addr` only accept `Operator::Eq (0)` or `Operator::Neq (1)`; numeric ordering operators (`2..=5`) panic at `install` with `ParameterScopedError::InvalidConditions` (#3).

---

## 3. Soroban CPU & Ledger Footprint Overhead Summary

Estimates below are calibrated against Soroban Host v22 / Protocol 22 measurements in [`BENCHMARKS.md`](BENCHMARKS.md) (`do_check_auth` ~0.55M CPU base + ~70K CPU/signer, 100M CPU / 40 MiB per-transaction ceiling) and [`GAS_CALIBRATION_V22.md`](GAS_CALIBRATION_V22.md) (`webauthn-verifier` < 3.0M, `p256-verifier` < 2.5M, `ed25519-verifier` < 1.0M, `session-policy` < 1.2M, `parameter-scoped-policy` < 1.8M, `recipient-allowlist-policy` < 1.2M, `multi-token-spending-limit-policy` < 2.5M).

| Recipe | Auth + Policy Stack | Est. CPU Instructions | % of 100M Budget | Est. Memory | Est. Ledger Footprint (`RO` / `RW`) |
|---|---|---:|---:|---:|---|
| **1. Hot Daily Spending Wallet** | WebAuthn Passkey + `SpendingLimitPolicy` | ~4.4M – 5.2M | ~4.8% | ~420 KB | `6 RO` / `3 RW` (account instance, `CompactSpendingLimitData`, token balances) |
| **2. DAO Operations Treasury** | 2–3 Delegated/Ed25519 Signers + `WeightedThresholdPolicy` + `RecipientAllowlistPolicy` | ~3.2M – 4.0M | ~3.6% | ~340 KB | `7 RO` / `2 RW` (policies read-only unless TTL threshold refreshes; token balances RW) |
| **3. Automated Yield Harvester Bot** | Ed25519 Bot + `SessionPolicy` + `RateLimitPolicy` + `ParameterScopedPolicy` | ~4.8M – 5.8M | ~5.3% | ~480 KB | `8 RO` / `2 RW` (account instance + `RateLimitData` history append) |
| **4. Multi-Currency Corporate Expense** | Passkey/Delegated + `MultiTokenSpendingLimitPolicy` + SEP-40 Oracle | ~5.2M – 6.5M | ~5.8% | ~520 KB | `9 RO` / `3 RW` (oracle instance/price RO; account instance, `PolicyData`, token balances RW) |
| **5. On-Chain Game Session** | Ephemeral P-256 + `SessionPolicy` (4h `valid_until`) | ~3.6M – 4.4M | ~4.0% | ~350 KB | `6 RO` / `1–2 RW` (`SessionPolicy` bitmap & allowlist RO; account instance RW) |
| **6. High-Security Cold Vault** | 3-of-5 Hardware (`ThresholdPolicy`) + Timelock + `RecoveryConfig` | ~4.5M – 8.5M | ~4.5% – 8.5% | ~450 – 750 KB | `6 RO` / `1 RW` normal; `5 RO` / `3 RW` on `recover_signers` |
| **7. Payroll Batch Distributor** | Operator + `RecipientAllowlistPolicy` + `SpendingLimitPolicy` (10 transfers) | ~9.5M – 12.5M | ~11.0% | ~850 KB | `7 RO` / `13 RW` (smart account + spend history + 10 employee + 1 treasury balance) |
| **8. Layered Defense-in-Depth Rule** | 2-of-3 Multisig + `CompositePolicy` (`Threshold` -> `Recipient` -> `MultiToken`) | ~6.8M – 8.2M | ~7.5% | ~640 KB | `12 RO` / `3 RW` (fails fast at ~2.2M CPU if Stage 1 quorum fails) |

> [!TIP]
> Every successful `__check_auth` invocation writes `LastActiveLedger` to `LatchSmartAccount` instance storage (`RW`). When a policy reads persistent state without mutating it (such as `ThresholdPolicy`, `SessionPolicy`, `ParameterScopedPolicy`, or `RecipientAllowlistPolicy`), it only consumes a `RW` footprint entry when the persistent entry's remaining TTL drops below `TTL_THRESHOLD` (29 days) and triggers `extend_ttl`.

---

## 4. Recipe 1: Hot Daily Spending Wallet

### Scenario & Threat Model
A mobile user wants biometric **Passkey (Face ID / Touch ID)** convenience for daily USDC coffee and merchant payments capped at **$500/day** (`5_000_000_000` stroops at 7 decimals), while keeping a cold hardware signer on `Rule 0` (`Default`) to govern upgrades, signer changes, and high-value transfers.

- **Threat mitigated**: Even if the user's phone is unlocked under coercion or a malicious dApp tricks the passkey UI into signing a transfer, on-chain authorization caps cumulative 24-hour outflow at `$500` on that specific USDC token contract.

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["USDC transfer(smartAccount, merchant, amount)"] --> Auth["LatchSmartAccount.__check_auth"]
    Auth -->|"Rule 1: CallContract(usdcToken)"| Verifier["WebAuthnVerifier.verify(hash, 65B P-256 + credId, assertion)"]
    Verifier -->|"authenticated_signers = [Passkey]"| Spend["SpendingLimitPolicy.enforce(period=17280, limit=5_000_000_000)"]
    Spend -->|"ceil/LEB128 rolling 24h check <= $500"| Pass["Authorized + Update CompactSpendingLimitData"]
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Bytes, Env, IntoVal, Map, String, Val, Vec};
use stellar_accounts::{
    policies::spending_limit::SpendingLimitAccountParams,
    smart_account::{ContextRuleType, Signer},
};

const DAY_IN_LEDGERS: u32 = 17_280; // ~24h at 5s/ledger
const DAILY_LIMIT_USDC: i128 = 5_000_000_000; // $500.00 in 7-decimal SEP-41 USDC

pub fn install_hot_daily_wallet_rule(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    usdc_token: &Address,
    webauthn_verifier: &Address,
    passkey_key_data: Bytes, // 65-byte SEC1 (0x04 || X || Y) || credential_id
    spending_limit_policy: &Address,
) {
    let mut signers = Vec::new(env);
    signers.push_back(Signer::External(webauthn_verifier.clone(), passkey_key_data));

    let params: Val = SpendingLimitAccountParams {
        spending_limit: DAILY_LIMIT_USDC,
        period_ledgers: DAY_IN_LEDGERS,
    }
    .into_val(env);

    let mut policies = Map::new(env);
    policies.set(spending_limit_policy.clone(), params);

    smart_account_client.add_context_rule(
        &ContextRuleType::CallContract(usdc_token.clone()),
        &String::from_str(env, "hot-daily-usdc"),
        &None,
        &signers,
        &policies,
    );
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { LatchSmartAccountClient } from "../sdk/src/index.js";

/**
 * Encodes `SpendingLimitAccountParams { period_ledgers: u32, spending_limit: i128 }`.
 * ScMap keys MUST be sorted lexicographically: "period_ledgers" < "spending_limit".
 */
export function encodeSpendingLimitParams(
  spendingLimitStroops: bigint,
  periodLedgers: number
): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("period_ledgers", { type: "symbol" }),
      val: nativeToScVal(periodLedgers, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("spending_limit", { type: "symbol" }),
      val: nativeToScVal(spendingLimitStroops, { type: "i128" }),
    }),
  ]);
}

export function buildHotWalletRuleOp(
  accountClient: LatchSmartAccountClient,
  usdcToken: string,
  webauthnVerifier: string,
  passkeyKeyData: Uint8Array, // 65B uncompressed P-256 + credentialId bytes
  spendingLimitPolicy: string
): xdr.Operation {
  const policyMap = new Map<string, xdr.ScVal>([
    [spendingLimitPolicy, encodeSpendingLimitParams(5_000_000_000n, 17_280)],
  ]);

  return accountClient.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: usdcToken },
    "hot-daily-usdc",
    undefined,
    [{ kind: "External", verifier: webauthnVerifier, keyData: passkeyKeyData }],
    policyMap
  );
}
```

### Security Invariants
- **Strict Target Isolation**: `Rule 1` is scoped to `ContextRuleType::CallContract(usdc_token)`; the passkey cannot authorize `Default` admin operations (`add_signer`, `upgrade`, `set_spending_limit`) or calls to any other token/DEX contract.
- **Transfer-Only Method Scope**: `SpendingLimitPolicy::enforce` rejects every method other than `symbol_short!("transfer")` (`SpendingLimitError::NotAllowed`) and rejects negative `args[2]` amounts (`SpendingLimitError::LessThanZero`).
- **Overflow-Safe Eviction**: Expired `CompactSpendingEntry` items (`ledger_sequence <= current_ledger.saturating_sub(period_ledgers)`) are evicted *before* `checked_add(amount)` so stale historical entries can never cause a permanent `WindowArithmeticOverflow` DoS.
- **History Bound**: At most `1,000` transfers (`MAX_HISTORY_ENTRIES`) can coexist inside one live 24h window (`HistoryCapacityExceeded` otherwise); preflight via `SpendingLimitPolicy::check_policy(rule_id, smart_account, amount)`.

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~4.4M – 5.2M instructions** (~4.8% of 100M tx cap): `do_check_auth` (~0.6M) + `WebAuthnVerifier` P-256 & `clientDataJSON` parsing (~2.5M–3.0M) + `SpendingLimitPolicy` LEB128 decode/evict/save (~1.3M–1.6M).
- **Memory**: **~420 KB**.
- **Ledger Footprint**: `6 RO` (account WASM, `WebAuthnVerifier` WASM/instance, `SpendingLimitPolicy` WASM/instance, token WASM) / `3 RW` (smart account instance `LastActiveLedger`, `CompactSpendingLimitData`, sender/recipient token balances).

---

## 5. Recipe 2: DAO Operations Treasury

### Scenario & Threat Model
A DAO operations council manages a **USDC treasury account** with asymmetric signing authority: **Lead Steward (weight `100`)**, **Ops Lead A (weight `60`)**, **Ops Lead B (weight `60`)**, and **Compliance Auditor (weight `40`)**, with an approval threshold of **`120`** (total weight = `260`). Any payout must go **only** to pre-vetted vendor or grant recipient addresses.

- **Threat mitigated**: Prevents a single compromised council key from draining funds (quorum requires Lead + Ops/Auditor, or Ops A + Ops B, or Ops + Auditor? Wait: Ops A + Ops B = `120`; Lead + Auditor = `140`; Lead + Ops = `160`), and prevents even a compromised quorum from transferring USDC to an unapproved attacker address.

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["USDC transfer(smartAccount, vendor, amount)"] --> Auth["LatchSmartAccount.__check_auth"]
    Auth -->|"Rule 1: CallContract(usdcToken)"| Signers["Authenticate >= 2 of 4 Council Signers"]
    Signers --> Weight["WeightedThresholdPolicy.enforce(threshold=120)"]
    Weight -->|"sum(weights) >= 120"| Allow["RecipientAllowlistPolicy.enforce(args[1] in allowlist)"]
    Allow -->|"args[1] == verified vendor"| Pass["Authorized"]
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Env, IntoVal, Map, String, Val, Vec};
use stellar_accounts::{
    policies::weighted_threshold::WeightedThresholdAccountParams,
    smart_account::{ContextRuleType, Signer},
};

// From policies/recipient-allowlist-policy/src/lib.rs:
// #[contracttype] pub struct RecipientAccountParams { pub allowed_recipients: Vec<Address> }

pub fn install_dao_treasury_rule(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    usdc_token: &Address,
    weighted_threshold_policy: &Address,
    recipient_allowlist_policy: &Address,
    signer_lead: Signer,
    signer_ops_a: Signer,
    signer_ops_b: Signer,
    signer_auditor: Signer,
    approved_vendors: Vec<Address>, // 1..=10 valid G.../C... addresses
) {
    let mut signers = Vec::new(env);
    signers.push_back(signer_lead.clone());
    signers.push_back(signer_ops_a.clone());
    signers.push_back(signer_ops_b.clone());
    signers.push_back(signer_auditor.clone());

    let mut signer_weights: Map<Signer, u32> = Map::new(env);
    signer_weights.set(signer_lead, 100);
    signer_weights.set(signer_ops_a, 60);
    signer_weights.set(signer_ops_b, 60);
    signer_weights.set(signer_auditor, 40);

    let threshold_params: Val = WeightedThresholdAccountParams {
        signer_weights,
        threshold: 120,
    }
    .into_val(env);

    let allowlist_params: Val = RecipientAccountParams {
        allowed_recipients: approved_vendors,
    }
    .into_val(env);

    let mut policies = Map::new(env);
    policies.set(weighted_threshold_policy.clone(), threshold_params);
    policies.set(recipient_allowlist_policy.clone(), allowlist_params);

    smart_account_client.add_context_rule(
        &ContextRuleType::CallContract(usdc_token.clone()),
        &String::from_str(env, "dao-ops-payouts"),
        &None,
        &signers,
        &policies,
    );
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  encodeRecipientAllowlistParams,
  LatchSmartAccountClient,
  type SignerType,
} from "../sdk/src/index.js";

function encodeSignerScVal(signer: SignerType): xdr.ScVal {
  if (signer.kind === "Delegated") {
    return xdr.ScVal.scvVec([
      nativeToScVal("Delegated", { type: "symbol" }),
      new Address(signer.address).toScVal(),
    ]);
  }
  return xdr.ScVal.scvVec([
    nativeToScVal("External", { type: "symbol" }),
    new Address(signer.verifier).toScVal(),
    nativeToScVal(Buffer.from(signer.keyData), { type: "bytes" }),
  ]);
}

/**
 * Encodes `WeightedThresholdAccountParams { signer_weights: Map<Signer, u32>, threshold: u32 }`.
 * ScMap keys MUST be sorted lexicographically: "signer_weights" < "threshold".
 */
export function encodeWeightedThresholdParams(
  entries: Array<{ signer: SignerType; weight: number }>,
  threshold: number
): xdr.ScVal {
  const weightEntries = entries.map(
    ({ signer, weight }) =>
      new xdr.ScMapEntry({
        key: encodeSignerScVal(signer),
        val: nativeToScVal(weight, { type: "u32" }),
      })
  );

  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("signer_weights", { type: "symbol" }),
      val: xdr.ScVal.scvMap(weightEntries),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("threshold", { type: "symbol" }),
      val: nativeToScVal(threshold, { type: "u32" }),
    }),
  ]);
}

export function buildDaoTreasuryRuleOp(
  accountClient: LatchSmartAccountClient,
  usdcToken: string,
  weightedThresholdPolicy: string,
  recipientAllowlistPolicy: string,
  council: Array<{ signer: SignerType; weight: number }>,
  approvedVendors: string[]
): xdr.Operation {
  const policyMap = new Map<string, xdr.ScVal>([
    [weightedThresholdPolicy, encodeWeightedThresholdParams(council, 120)],
    [recipientAllowlistPolicy, encodeRecipientAllowlistParams(approvedVendors)],
  ]);

  return accountClient.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: usdcToken },
    "dao-ops-payouts",
    undefined,
    council.map((member) => member.signer),
    policyMap
  );
}
```

### Security Invariants
- **Weighted Quorum Enforcement**: Unknown or zero-weight signers contribute `0` toward `threshold`; `WeightedThresholdPolicy::install` and `set_threshold`/`set_signer_weight` reject `threshold == 0` or `threshold > sum(weights)` (`InvalidThreshold` #3211).
- **CRC16 Strkey Allowlist Integrity**: `RecipientAllowlistPolicy` validates every entry at install and `set_allowed_recipients` time as a canonical 56-character checksummed `G...` or `C...` strkey (`InvalidRecipientAddress` #7) and caps the list at `MAX_ALLOWED_RECIPIENTS = 10` to bound O(R) gas.
- **No Signer-Set Auto-Sync**: Updating signers on the `ContextRule` does **not** auto-update `WeightedThresholdPolicy`. Governance **must** call `set_signer_weight` / `set_threshold` in the same transaction when rotating council members.

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~3.2M – 4.0M instructions** (~3.6% of 100M tx cap) for 2–3 `Signer::Delegated` / Ed25519 signers: `do_check_auth` (~0.7M) + `WeightedThresholdPolicy` (~1.2M) + `RecipientAllowlistPolicy` (~1.1M–1.5M).
- **Memory**: **~340 KB**.
- **Ledger Footprint**: `7 RO` (account/policy WASMs + instances + persistent `WeightedThresholdData` + `RecipientData`) / `2 RW` (account instance `LastActiveLedger` + token balances; policy entries are RO unless TTL refresh triggers).

---

## 6. Recipe 3: Automated Yield Harvester Bot

### Scenario & Threat Model
An off-chain keeper runs an **Ed25519 bot key** (`32`-byte public key via `ed25519-verifier`) to call `harvest` and `compound` on a yield vault contract (`yield_vault`), expiring every 7 days (`valid_until = current_ledger + 120_960`).

- **Threat mitigated**: If the keeper server is compromised:
  1. It cannot invoke `withdraw`, `emergency_exit`, or any other contract (`SessionPolicy`).
  2. It cannot grief gas or spam transactions (`RateLimitPolicy`: max `6` calls per `fn_name` per 24h).
  3. It cannot extract MEV via zero-slippage compounding (`ParameterScopedPolicy`: pins `caller == smart_account`, enforces minimum reward/share output floors, and caps `max_slippage_bps <= 50` = `0.50%`).

Assume the target `yield_vault` exposes:
- `harvest(caller: Address, min_reward_out: i128)` (`args[0] = caller`, `args[1] = min_reward_out`)
- `compound(caller: Address, min_shares_out: i128, max_slippage_bps: u32)` (`args[0] = caller`, `args[1] = min_shares_out`, `args[2] = max_slippage_bps`)

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["yieldVault.harvest / yieldVault.compound"] --> Auth["LatchSmartAccount.__check_auth"]
    Auth -->|"Rule N: CallContract(yieldVault), valid_until <= 7d"| Bot["Ed25519Verifier.verify(hash, 32B pubkey, 64B sig)"]
    Bot --> Sess["SessionPolicy: not revoked & fn in [harvest, compound]"]
    Sess --> Rate["RateLimitPolicy: calls(fn, 24h) < 6"]
    Rate --> Scope["ParameterScopedPolicy: args[0]==smartAccount & min_out floor & slippage<=50bps"]
    Scope --> Pass["Authorized + Append CallEntry"]
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Bytes, Env, IntoVal, Map, String, Symbol, Val, Vec};
use stellar_accounts::smart_account::{ContextRuleType, Signer};

const SEVEN_DAYS_LEDGERS: u32 = 7 * 17_280; // 120_960 <= MAX_SESSION_DURATION (518_400)

pub fn install_harvester_bot_rule(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    smart_account_addr: &Address,
    yield_vault: &Address,
    ed25519_verifier: &Address,
    bot_pubkey_32b: Bytes,
    session_policy: &Address,
    rate_limit_policy: &Address,
    parameter_scoped_policy: &Address,
) {
    let mut signers = Vec::new(env);
    signers.push_back(Signer::External(ed25519_verifier.clone(), bot_pubkey_32b));

    let valid_until = Some(env.ledger().sequence() + SEVEN_DAYS_LEDGERS);

    // 1. Session allowlist
    let session_params: Val = SessionAccountParams {
        allowed_fns: Vec::from_array(
            env,
            [Symbol::new(env, "harvest"), Symbol::new(env, "compound")],
        ),
    }
    .into_val(env);

    // 2. Per-function rate limit (max 6 calls per 24h per fn_name)
    let rate_params: Val = RateLimitAccountParams {
        max_calls_per_window: 6,
        period_ledgers: 17_280,
    }
    .into_val(env);

    // 3. Parameter-scoped conditions (BOTH "compound" and "harvest" must appear!)
    let mut conditions = Map::new(env);
    conditions.set(
        Symbol::new(env, "compound"),
        Vec::from_array(
            env,
            [
                Condition {
                    arg_index: 0,
                    operator: Operator::Eq,
                    expected_value: ExpectedValue::Addr(smart_account_addr.clone()),
                },
                Condition {
                    arg_index: 1,
                    operator: Operator::Gte,
                    expected_value: ExpectedValue::I128(50_000_000),
                },
                Condition {
                    arg_index: 2,
                    operator: Operator::Lte,
                    expected_value: ExpectedValue::U32(50), // 0.50% max slippage
                },
            ],
        ),
    );
    conditions.set(
        Symbol::new(env, "harvest"),
        Vec::from_array(
            env,
            [
                Condition {
                    arg_index: 0,
                    operator: Operator::Eq,
                    expected_value: ExpectedValue::Addr(smart_account_addr.clone()),
                },
                Condition {
                    arg_index: 1,
                    operator: Operator::Gte,
                    expected_value: ExpectedValue::I128(10_000_000),
                },
            ],
        ),
    );
    let scoped_params: Val = ParameterScopedAccountParams { conditions }.into_val(env);

    let mut policies = Map::new(env);
    policies.set(session_policy.clone(), session_params);
    policies.set(rate_limit_policy.clone(), rate_params);
    policies.set(parameter_scoped_policy.clone(), scoped_params);

    smart_account_client.add_context_rule(
        &ContextRuleType::CallContract(yield_vault.clone()),
        &String::from_str(env, "yield-harvester-bot"),
        &valid_until,
        &signers,
        &policies,
    );
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  encodeSessionPolicyParams,
  LatchSmartAccountClient,
} from "../sdk/src/index.js";

export enum ParameterOperator {
  Eq = 0,
  Neq = 1,
  Gt = 2,
  Gte = 3,
  Lt = 4,
  Lte = 5,
}

export type ExpectedValueInput =
  | { kind: "U32"; value: number }
  | { kind: "I32"; value: number }
  | { kind: "U64"; value: bigint }
  | { kind: "I64"; value: bigint }
  | { kind: "U128"; value: bigint }
  | { kind: "I128"; value: bigint }
  | { kind: "Sym"; value: string }
  | { kind: "Addr"; value: string };

export interface ParameterConditionInput {
  argIndex: number;
  operator: ParameterOperator;
  expectedValue: ExpectedValueInput;
}

function encodeExpectedValue(expected: ExpectedValueInput): xdr.ScVal {
  switch (expected.kind) {
    case "U32":
      return xdr.ScVal.scvVec([
        nativeToScVal("U32", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "u32" }),
      ]);
    case "I32":
      return xdr.ScVal.scvVec([
        nativeToScVal("I32", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "i32" }),
      ]);
    case "U64":
      return xdr.ScVal.scvVec([
        nativeToScVal("U64", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "u64" }),
      ]);
    case "I64":
      return xdr.ScVal.scvVec([
        nativeToScVal("I64", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "i64" }),
      ]);
    case "U128":
      return xdr.ScVal.scvVec([
        nativeToScVal("U128", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "u128" }),
      ]);
    case "I128":
      return xdr.ScVal.scvVec([
        nativeToScVal("I128", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "i128" }),
      ]);
    case "Sym":
      return xdr.ScVal.scvVec([
        nativeToScVal("Sym", { type: "symbol" }),
        nativeToScVal(expected.value, { type: "symbol" }),
      ]);
    case "Addr":
      return xdr.ScVal.scvVec([
        nativeToScVal("Addr", { type: "symbol" }),
        new Address(expected.value).toScVal(),
      ]);
  }
}

/**
 * Encodes `RateLimitAccountParams { max_calls_per_window: u32, period_ledgers: u32 }`.
 * ScMap keys sorted: "max_calls_per_window" < "period_ledgers".
 */
export function encodeRateLimitParams(
  maxCallsPerWindow: number,
  periodLedgers: number
): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("max_calls_per_window", { type: "symbol" }),
      val: nativeToScVal(maxCallsPerWindow, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("period_ledgers", { type: "symbol" }),
      val: nativeToScVal(periodLedgers, { type: "u32" }),
    }),
  ]);
}

/**
 * Encodes `ParameterScopedAccountParams { conditions: Map<Symbol, Vec<Condition>> }`.
 * Condition ScMap keys sorted: "arg_index" < "expected_value" < "operator".
 * Outer function map keys are sorted lexicographically by function symbol.
 */
export function encodeParameterScopedParams(
  conditionsByFn: Record<string, ParameterConditionInput[]>
): xdr.ScVal {
  const sortedFnNames = Object.keys(conditionsByFn).sort();
  const fnEntries = sortedFnNames.map((fnName) => {
    const condVec = conditionsByFn[fnName].map((cond) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: nativeToScVal("arg_index", { type: "symbol" }),
          val: nativeToScVal(cond.argIndex, { type: "u32" }),
        }),
        new xdr.ScMapEntry({
          key: nativeToScVal("expected_value", { type: "symbol" }),
          val: encodeExpectedValue(cond.expectedValue),
        }),
        new xdr.ScMapEntry({
          key: nativeToScVal("operator", { type: "symbol" }),
          val: nativeToScVal(cond.operator, { type: "u32" }),
        }),
      ])
    );

    return new xdr.ScMapEntry({
      key: nativeToScVal(fnName, { type: "symbol" }),
      val: xdr.ScVal.scvVec(condVec),
    });
  });

  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("conditions", { type: "symbol" }),
      val: xdr.ScVal.scvMap(fnEntries),
    }),
  ]);
}

export function buildHarvesterBotRuleOp(
  accountClient: LatchSmartAccountClient,
  smartAccountAddr: string,
  yieldVault: string,
  ed25519Verifier: string,
  botPubkey32Bytes: Uint8Array,
  currentLedger: number,
  sessionPolicy: string,
  rateLimitPolicy: string,
  parameterScopedPolicy: string
): xdr.Operation {
  const policyMap = new Map<string, xdr.ScVal>([
    [sessionPolicy, encodeSessionPolicyParams(["harvest", "compound"])],
    [rateLimitPolicy, encodeRateLimitParams(6, 17_280)],
    [
      parameterScopedPolicy,
      encodeParameterScopedParams({
        compound: [
          {
            argIndex: 0,
            operator: ParameterOperator.Eq,
            expectedValue: { kind: "Addr", value: smartAccountAddr },
          },
          {
            argIndex: 1,
            operator: ParameterOperator.Gte,
            expectedValue: { kind: "I128", value: 50_000_000n },
          },
          {
            argIndex: 2,
            operator: ParameterOperator.Lte,
            expectedValue: { kind: "U32", value: 50 },
          },
        ],
        harvest: [
          {
            argIndex: 0,
            operator: ParameterOperator.Eq,
            expectedValue: { kind: "Addr", value: smartAccountAddr },
          },
          {
            argIndex: 1,
            operator: ParameterOperator.Gte,
            expectedValue: { kind: "I128", value: 10_000_000n },
          },
        ],
      }),
    ],
  ]);

  return accountClient.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: yieldVault },
    "yield-harvester-bot",
    currentLedger + 120_960,
    [{ kind: "External", verifier: ed25519Verifier, keyData: botPubkey32Bytes }],
    policyMap
  );
}
```

### Security Invariants
- **Instant Bitmap Kill-Switch**: The `Default` owner can call `SessionPolicy::revoke_session(rule_id, smart_account)` to flip a single bit in `RevocationBitmap` and block the bot immediately before its 7-day `valid_until` expires.
- **Per-Function Rate Cap**: `RateLimitPolicy` counts in-window entries per `fn_name` (`6` `harvest` calls and `6` `compound` calls per `17_280` ledgers) and checks `MAX_HISTORY_ENTRIES = 1000`.
- **Both Methods Scoped**: `ParameterScopedPolicy` treats `conditions` as an explicit allowlist—leaving `"harvest"` out of `conditions` would cause every `harvest` call to fail with `ParameterScopedError::MethodNotAllowed` (#4) even though `SessionPolicy` allows it.

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~4.8M – 5.8M instructions** (~5.3% of 100M tx cap): `do_check_auth` (~0.6M) + `Ed25519Verifier` (< 1.0M) + `SessionPolicy` (~1.0M) + `RateLimitPolicy` (~1.2M) + `ParameterScopedPolicy` (~1.5M).
- **Memory**: **~480 KB**.
- **Ledger Footprint**: `8 RO` (account/verifier/3 policy WASMs & instances, `SessionData`, `ParameterScopedData`) / `2 RW` (account instance `LastActiveLedger`, `RateLimitData`).

---

## 7. Recipe 4: Multi-Currency Corporate Expense Account

### Scenario & Threat Model
An international operations team spends across **USDC**, **EURC**, and **XLM** (native SAC) using a corporate expense signer, with USD-normalized rolling 24-hour budgets priced by an on-chain **SEP-40 / Reflector** price oracle.

> [!IMPORTANT]
> **Critical Architectural Note on `MultiTokenSpendingLimitPolicy`**:
> `MultiTokenSpendingLimitPolicy::install` rejects `ContextRuleType::Default` (`Error::InvalidContextRule` #1) and requires `ContextRuleType::CallContract(token_contract)`. Furthermore, it keys rolling spend by `(smart_account, context_rule.id)`. Therefore, configuring rules for USDC, EURC, and XLM requires **one `CallContract(token)` rule per token** (each with its own sub-budget, e.g., `$5,000` USDC + `$3,500` EURC + `$1,500` XLM = `$10,000`/day aggregate ceiling, listing `[usdc, eurc, xlm]` or the target token in `allowed_tokens`).

- **Threat mitigated**: Normalizes heterogeneous token decimals (`token.decimals()` cached at install) and currency exchange rates (EURC/USD, XLM/USD) into whole US dollars, failing closed on missing, zero/negative, future-dated, or stale (`> 100` ledgers / `500` s) oracle prices.

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["usdcToken / eurcToken / xlmToken .transfer(smartAccount, to, amount)"] --> Auth["LatchSmartAccount.__check_auth"]
    Auth -->|"CallContract(targetToken)"| Signer["Authenticate Corporate Spender"]
    Signer --> Policy["MultiTokenSpendingLimitPolicy.enforce"]
    Policy -->|"1. Verify target in allowed_tokens"| Oracle["Reflector SEP-40 Oracle.lastprice(Asset::Stellar(target))"]
    Oracle -->|"2. Check age <= 100 ledgers & price > 0"| Math["3. ceil(amount * price / 10^(oracle_dec + token_dec))"]
    Math -->|"4. Evict expired & check total_usd <= cap"| Pass["Authorized + Save SpendingEntry"]
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Env, IntoVal, Map, String, Val, Vec};
use stellar_accounts::smart_account::{ContextRuleType, Signer};

const DAY_IN_LEDGERS: u32 = 17_280;

pub fn install_corporate_expense_rules(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    corporate_signer: Signer,
    multi_token_policy: &Address,
    reflector_oracle: &Address,
    usdc_token: &Address,
    eurc_token: &Address,
    xlm_token: &Address,
) {
    let signers = Vec::from_array(env, [corporate_signer]);
    let allowed_tokens = Vec::from_array(
        env,
        [usdc_token.clone(), eurc_token.clone(), xlm_token.clone()],
    );

    // Per-token sub-allocations summing to $10,000/day aggregate corporate cap.
    let allocations: [(&Address, &str, i128); 3] = [
        (usdc_token, "corp-expense-usdc", 5_000),
        (eurc_token, "corp-expense-eurc", 3_500),
        (xlm_token, "corp-expense-xlm", 1_500),
    ];

    for (token, rule_name, cap_usd) in allocations {
        let params: Val = MultiTokenSpendingLimitAccountParams {
            period_ledgers: DAY_IN_LEDGERS,
            spending_limit_usd: cap_usd,
            oracle_address: reflector_oracle.clone(),
            allowed_tokens: allowed_tokens.clone(),
        }
        .into_val(env);

        let mut policies = Map::new(env);
        policies.set(multi_token_policy.clone(), params);

        smart_account_client.add_context_rule(
            &ContextRuleType::CallContract(token.clone()),
            &String::from_str(env, rule_name),
            &None,
            &signers,
            &policies,
        );
    }
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { LatchSmartAccountClient, type SignerType } from "../sdk/src/index.js";

/**
 * Encodes `MultiTokenSpendingLimitAccountParams`.
 * ScMap keys MUST be sorted lexicographically:
 *   "allowed_tokens" < "oracle_address" < "period_ledgers" < "spending_limit_usd".
 */
export function encodeMultiTokenSpendingLimitParams(params: {
  allowedTokens: string[];
  oracleAddress: string;
  periodLedgers: number;
  spendingLimitUsd: bigint;
}): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("allowed_tokens", { type: "symbol" }),
      val: xdr.ScVal.scvVec(
        params.allowedTokens.map((addr) => new Address(addr).toScVal())
      ),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("oracle_address", { type: "symbol" }),
      val: new Address(params.oracleAddress).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("period_ledgers", { type: "symbol" }),
      val: nativeToScVal(params.periodLedgers, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("spending_limit_usd", { type: "symbol" }),
      val: nativeToScVal(params.spendingLimitUsd, { type: "i128" }),
    }),
  ]);
}

export function buildCorporateExpenseRuleOps(
  accountClient: LatchSmartAccountClient,
  corporateSigner: SignerType,
  multiTokenPolicy: string,
  oracleAddress: string,
  usdcToken: string,
  eurcToken: string,
  xlmToken: string
): xdr.Operation[] {
  const allowedTokens = [usdcToken, eurcToken, xlmToken];
  const allocations: Array<[string, string, bigint]> = [
    [usdcToken, "corp-expense-usdc", 5_000n],
    [eurcToken, "corp-expense-eurc", 3_500n],
    [xlmToken, "corp-expense-xlm", 1_500n],
  ];

  return allocations.map(([token, name, spendingLimitUsd]) => {
    const policyMap = new Map<string, xdr.ScVal>([
      [
        multiTokenPolicy,
        encodeMultiTokenSpendingLimitParams({
          allowedTokens,
          oracleAddress,
          periodLedgers: 17_280,
          spendingLimitUsd,
        }),
      ],
    ]);

    return accountClient.buildAddContextRuleOp(
      { kind: "CallContract", contractAddress: token },
      name,
      undefined,
      [corporateSigner],
      policyMap
    );
  });
}
```

### Security Invariants
- **Ceiling Rounding Prevents Micro-Spend Bypass**: Every positive `transfer` rounds **up** (`ceil(amount * price / (10^oracle_decimals * 10^token_decimals))`), charging at least `$1` USD per transfer; `amount <= 0` is rejected with `Error::InvalidAmount` (#15).
- **Install-Time Token & Oracle Validation**: `install` calls `oracle.decimals()` and each token's `decimals()` once, caching divisors in `PolicyData` and failing early on non-SEP-41 tokens (`Error::InvalidTokenResponse` #11).
- **Fail-Closed Oracle Staleness**: Oracle prices older than `MAX_STALENESS_LEDGERS * 5s` (`500` seconds), future-dated prices, `None` responses, or `price <= 0` immediately block the transfer (`StaleOraclePrice` #7 / `InvalidOracleResponse` #10).

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~5.2M – 6.5M instructions** (~5.8% of 100M tx cap) per transfer: `do_check_auth` (~0.6M) + signer verification (~1.0M–2.5M) + `MultiTokenSpendingLimitPolicy` + cross-contract Reflector `lastprice` call (~2.2M–2.5M).
- **Memory**: **~520 KB**.
- **Ledger Footprint**: `9 RO` (account/policy/token/oracle WASMs & oracle price data) / `3 RW` (account instance `LastActiveLedger`, `PolicyData` history, token balances).

---

## 8. Recipe 5: On-Chain Game Session

### Scenario & Threat Model
A player launches a 4-hour on-chain RPG session. To eliminate biometric prompts on every move, the web client generates an **ephemeral non-extractable WebCrypto P-256 keypair** in IndexedDB, registers its `65`-byte uncompressed SEC1 public key (`0x04 || X || Y`) with `p256-verifier`, and scopes it to `game_world` for `["move_unit", "craft_item", "claim_loot"]` with `valid_until = current_ledger + 2_880` (`4h * 3600s / 5s ≈ 2,880` ledgers).

- **Threat mitigated**: No WebAuthn popup fatigue during gameplay; if the browser tab or session key is compromised, it cannot transfer funds, touch other contracts, or outlive the 4-hour ledger window.

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["gameWorld.move_unit / craft_item / claim_loot"] --> Auth["LatchSmartAccount.__check_auth"]
    Auth -->|"Rule N: CallContract(gameWorld), valid_until = +2880"| P256["P256Verifier.verify(hash, 65B SEC1, 64B low-S r||s)"]
    P256 --> Sess["SessionPolicy.enforce(not revoked & fn in allowlist)"]
    Sess --> Pass["Authorized"]
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Bytes, Env, IntoVal, Map, String, Symbol, Val, Vec};
use stellar_accounts::smart_account::{ContextRuleType, Signer};

const FOUR_HOURS_LEDGERS: u32 = 2_880; // 4 * 3600 / 5

pub fn install_game_session_rule(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    game_world: &Address,
    p256_verifier: &Address,
    ephemeral_p256_sec1_65b: Bytes, // 0x04 || X[32] || Y[32]
    session_policy: &Address,
) {
    let signers = Vec::from_array(
        env,
        [Signer::External(p256_verifier.clone(), ephemeral_p256_sec1_65b)],
    );

    let session_params: Val = SessionAccountParams {
        allowed_fns: Vec::from_array(
            env,
            [
                Symbol::new(env, "move_unit"),
                Symbol::new(env, "craft_item"),
                Symbol::new(env, "claim_loot"),
            ],
        ),
    }
    .into_val(env);

    let mut policies = Map::new(env);
    policies.set(session_policy.clone(), session_params);

    let valid_until = Some(env.ledger().sequence() + FOUR_HOURS_LEDGERS);

    smart_account_client.add_context_rule(
        &ContextRuleType::CallContract(game_world.clone()),
        &String::from_str(env, "game-session-4h"),
        &valid_until,
        &signers,
        &policies,
    );
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { xdr } from "@stellar/stellar-sdk";
import {
  encodeSessionPolicyParams,
  LatchSmartAccountClient,
} from "../sdk/src/index.js";

export function buildGameSessionRuleOp(
  accountClient: LatchSmartAccountClient,
  gameWorld: string,
  p256Verifier: string,
  ephemeralSec1Pubkey65B: Uint8Array,
  sessionPolicy: string,
  currentLedger: number
): xdr.Operation {
  if (ephemeralSec1Pubkey65B.length !== 65 || ephemeralSec1Pubkey65B[0] !== 0x04) {
    throw new Error("Expected 65-byte uncompressed SEC1 P-256 public key (0x04 || X || Y)");
  }

  const fourHoursInLedgers = 2_880;
  const policyMap = new Map<string, xdr.ScVal>([
    [
      sessionPolicy,
      encodeSessionPolicyParams(["move_unit", "craft_item", "claim_loot"]),
    ],
  ]);

  return accountClient.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: gameWorld },
    "game-session-4h",
    currentLedger + fourHoursInLedgers,
    [{ kind: "External", verifier: p256Verifier, keyData: ephemeralSec1Pubkey65B }],
    policyMap
  );
}
```

### Security Invariants
- **Strict SEC1 & Raw Digest Binding**: `P256Verifier` rejects keys missing the `0x04` uncompressed prefix (`P256VerifierError::InvalidKeyEncoding` #2) and enforces low-S `64`-byte `r || s` signatures directly over the `32`-byte Soroban auth hash.
- **Bounded Session Horizon**: `SessionPolicy::install` rejects any `valid_until > current_ledger + MAX_SESSION_DURATION` (`518_400` ledgers) with `SessionError::SessionDurationExceeded` (#6).
- **Clean Logout & Rent Reclamation**:
  - Early logout: Owner calls `SessionPolicy::revoke_session(rule_id, smart_account)` for immediate cancellation without waiting 4 hours.
  - Rent hygiene: After `valid_until` passes, owner calls `SessionPolicy::prune_expired_sessions(vec![rule], smart_account)` or `reclaim_storage(rule, smart_account)` to drop persistent storage entries.

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~3.6M – 4.4M instructions** (~4.0% of 100M tx cap): `do_check_auth` (~0.6M) + `P256Verifier` native `secp256r1_verify` (~2.0M–2.5M) + `SessionPolicy` (~1.0M–1.2M).
- **Memory**: **~350 KB**.
- **Ledger Footprint**: `6 RO` (account/verifier/session/game WASMs + instances, `SessionData`) / `1–2 RW` (account instance `LastActiveLedger`, plus game contract state).

---

## 9. Recipe 6: High-Security Cold Vault

### Scenario & Threat Model
An institutional custody vault stores long-term reserves under a **3-of-5 hardware signer quorum** (`Rule 0: Default`, e.g., 5 Ledger Ed25519 or YubiKey WebAuthn signers) enforced by `ThresholdPolicy`, protected by a **48-hour timelocked signer rotation queue** (`172_800` seconds) and a **3-of-4 institutional guardian fallback `RecoveryConfig`** triggered only after **30 days of account inactivity** (`518_400` ledgers).

- **Threat mitigated**:
  - Compromising 1 or 2 hardware signers cannot move funds or pass `3`-of-`5` threshold.
  - Compromising 3 signers cannot silently swap out the remaining signers in one block; the 48-hour timelock gives security teams time to call `cancel_signer_proposal`.
  - Losing 3+ hardware devices simultaneously does not permanently lock the vault thanks to the 30-day inactivity guardian recovery path.

### Policy Chain Diagram

```mermaid
flowchart TB
    subgraph Normal ["Normal Execution Path (Rule 0: Default)"]
        Op["Vault Execution / Governance"] --> Auth["__check_auth -> 3-of-5 Hardware Signers"]
        Auth --> Thresh["ThresholdPolicy.enforce(threshold=3)"]
        Thresh --> Active["Refresh LastActiveLedger"]
    end

    subgraph Rotation ["Timelocked Signer Rotation (48h Delay)"]
        Propose["propose_signer(0, Add/Remove) -> eta = now + 172800s"] --> Wait["48h Wait (veto via cancel_signer_proposal)"]
        Wait --> Accept["accept_signer(proposal_id) + sync ThresholdPolicy"]
    end

    subgraph Recovery ["Guardian Fallback Recovery (30d Inactivity)"]
        Check["is_recovery_eligible() == true (now - LastActiveLedger >= 518400)"] --> Digest["get_recovery_digest(0, new_signers)"]
        Digest --> Recover["recover_signers(0, new_signers, 3-of-4 guardian sigs)"]
    end
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Env, IntoVal, Map, Val, Vec};
use stellar_accounts::{
    policies::simple_threshold::SimpleThresholdAccountParams,
    smart_account::Signer,
};

const FORTY_EIGHT_HOURS_SECS: u64 = 48 * 3600; // 172_800 seconds
const THIRTY_DAYS_LEDGERS: u32 = 30 * 17_280; // 518_400 ledgers

pub fn deploy_and_harden_cold_vault(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    hardware_signers_5: Vec<Signer>, // Deployed via factory.create_account(..., threshold = Some(3))
    guardian_signers_4: Vec<Signer>,
    threshold_policy: &Address,
) {
    // Note: If deploying via factory-contract with threshold = Some(3), Rule 0 (Default)
    // already has ThresholdPolicy installed with SimpleThresholdAccountParams { threshold: 3 }.
    // Otherwise, on an existing account:
    let _threshold_params: Val = SimpleThresholdAccountParams { threshold: 3 }.into_val(env);
    let _ = (hardware_signers_5, threshold_policy);

    // 1. Enable 48-hour timelock for all queued signer additions/removals
    smart_account_client.set_signer_timelock_delay(&FORTY_EIGHT_HOURS_SECS);

    // 2. Configure 3-of-4 guardian fallback recovery after 30 days of inactivity
    smart_account_client.set_recovery_config(
        &guardian_signers_4,
        &3,
        &THIRTY_DAYS_LEDGERS,
    );
}

pub fn queue_signer_addition(
    smart_account_client: &LatchSmartAccountClient,
    replacement_hw_signer: Signer,
) -> u32 {
    // Returns proposal_id; executable via accept_signer(proposal_id) once ledger.timestamp() >= eta
    smart_account_client.propose_signer(&0, &SignerAction::Add(replacement_hw_signer))
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { SignerType } from "../sdk/src/index.js";

function encodeSigner(signer: SignerType): xdr.ScVal {
  if (signer.kind === "Delegated") {
    return xdr.ScVal.scvVec([
      nativeToScVal("Delegated", { type: "symbol" }),
      new Address(signer.address).toScVal(),
    ]);
  }
  return xdr.ScVal.scvVec([
    nativeToScVal("External", { type: "symbol" }),
    new Address(signer.verifier).toScVal(),
    nativeToScVal(Buffer.from(signer.keyData), { type: "bytes" }),
  ]);
}

/**
 * Encodes `SimpleThresholdAccountParams { threshold: u32 }`.
 */
export function encodeThresholdParams(threshold: number): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("threshold", { type: "symbol" }),
      val: nativeToScVal(threshold, { type: "u32" }),
    }),
  ]);
}

/**
 * Builds `set_signer_timelock_delay(172_800)` and `set_recovery_config(...)` operations.
 */
export function buildColdVaultHardeningOps(
  smartAccountContract: { call: (fn: string, ...args: xdr.ScVal[]) => xdr.Operation },
  guardianSigners: SignerType[],
  recoveryThreshold = 3,
  inactivityDelayLedgers = 518_400,
  timelockDelaySecs = 172_800n
): xdr.Operation[] {
  return [
    smartAccountContract.call(
      "set_signer_timelock_delay",
      nativeToScVal(timelockDelaySecs, { type: "u64" })
    ),
    smartAccountContract.call(
      "set_recovery_config",
      xdr.ScVal.scvVec(guardianSigners.map(encodeSigner)),
      nativeToScVal(recoveryThreshold, { type: "u32" }),
      nativeToScVal(inactivityDelayLedgers, { type: "u32" })
    ),
  ];
}
```

### Security Invariants
- **Anti-Timelock-Bypass Guarantee**: Calling `set_signer_timelock_delay` with `delay < current_delay` panics with `LatchSmartAccountError::DelayReductionNotAllowed` (#4019). Reducing the timelock requires `propose_timelock_delay_change(new_delay)` followed by `accept_timelock_delay_change()` after the *existing* delay elapses.
- **Liveness Heartbeat**: Every valid `__check_auth` updates `LastActiveLedger`; guardians can only execute `recover_signers` once `current_ledger.saturating_sub(LastActiveLedger) >= inactivity_delay_ledgers` (`InactivityDelayNotMet` #4011 otherwise). Any active primary quorum can block a premature recovery attempt simply by calling `touch_activity()`.
- **Domain-Separated Recovery Digest**: `get_recovery_digest` binds `"recover_signers"`, `network_id`, `smart_account`, `context_rule_id`, `new_signers`, and monotonic `RecoveryNonce` (`SHA-256`).
- **Threshold Sync Discipline**: Neither `accept_signer` nor `recover_signers` mutates `ThresholdPolicy`'s stored threshold (`3`). During recovery, `new_signers.len()` **must** be `>= 3`, or `Rule 0` will immediately brick; during rotation, **add the replacement signer before removing the retired signer** (or call `ThresholdPolicy::set_threshold` in the same tx).

### Estimated Soroban CPU & Footprint Overhead
- **CPU**:
  - **Normal 3-of-5 Ed25519 / Delegated execution**: **~4.5M – 5.4M instructions** (~5.0% of 100M tx cap).
  - **Normal 3-of-5 WebAuthn hardware execution**: **~7.5M – 8.5M instructions** (~8.5% of 100M tx cap).
  - **`recover_signers` (3-of-4 guardians)**: **~4.8M – 7.5M instructions** depending on guardian verifier type.
- **Memory**: **~450 – 750 KB**.
- **Ledger Footprint**: `6 RO` / `1 RW` on normal auth (`LastActiveLedger` instance write); `5 RO` / `3 RW` on `recover_signers` (instance `RecoveryNonce`/`LastActiveLedger`, `ContextRule` persistent entry, signer registry).

---

## 10. Recipe 7: Payroll Batch Distributor

### Scenario & Threat Model
An HR payroll operator runs bi-weekly USDC salary disbursements for up to **10 verified employees** (`MAX_ALLOWED_RECIPIENTS = 10` per `RecipientAllowlistPolicy` rule), capped at **$25,000 per 14-day pay period** (`period_ledgers = 241_920`, `spending_limit = 250_000_000_000` stroops at 7 decimals).

> [!WARNING]
> **Do NOT use `LatchSmartAccount::batch_transfer` for a restricted payroll operator!**
> `LatchSmartAccount::batch_transfer` calls `e.current_contract_address().require_auth()`, which matches the **`Default` rule (`Rule 0`)**, *not* `CallContract(usdc_token)` (`Rule 1`). Granting the payroll operator access to `Default` would allow bypassing both `RecipientAllowlistPolicy` and `SpendingLimitPolicy`! Instead, submit a single Soroban transaction whose `auth_contexts` / `execute` sub-invocations call `usdc_token.transfer(smart_account, employee_i, salary_i)` directly under `Rule 1` (or shard >10 employees into cohorts of 10 across `Rule 1`, `Rule 2`, ...).

- **Threat mitigated**: Even a rogue HR key can only send USDC to pre-verified payroll wallets and cannot exceed `$25,000` in any rolling 14-day window.

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["Batch of N <= 10: usdcToken.transfer(smartAccount, employee_i, salary_i)"] --> Auth["LatchSmartAccount.__check_auth (loops per Context)"]
    Auth -->|"Rule 1: CallContract(usdcToken)"| Op["Authenticate HR Payroll Operator"]
    Op --> Recip["RecipientAllowlistPolicy.enforce(employee_i in allowlist)"]
    Recip --> Limit["SpendingLimitPolicy.enforce(sum(salary_1..N) <= $25,000 / 14d)"]
    Limit --> Pass["All N Transfers Authorized Atomically"]
```

### On-Chain `ContextRule` Setup (Rust)

```rust
use soroban_sdk::{Address, Env, IntoVal, Map, String, Val, Vec};
use stellar_accounts::{
    policies::spending_limit::SpendingLimitAccountParams,
    smart_account::{ContextRuleType, Signer},
};

const BIWEEKLY_LEDGERS: u32 = 14 * 17_280; // 241_920 ledgers (~14 days)
const BIWEEKLY_PAYROLL_CAP: i128 = 250_000_000_000; // $25,000.00 USDC (7 decimals)

pub fn install_payroll_cohort_rule(
    env: &Env,
    smart_account_client: &LatchSmartAccountClient,
    usdc_token: &Address,
    payroll_operator: Signer,
    recipient_allowlist_policy: &Address,
    spending_limit_policy: &Address,
    verified_employees: Vec<Address>, // 1..=10 verified G.../C... addresses per cohort rule
) {
    let signers = Vec::from_array(env, [payroll_operator]);

    let allowlist_params: Val = RecipientAccountParams {
        allowed_recipients: verified_employees,
    }
    .into_val(env);

    let spending_params: Val = SpendingLimitAccountParams {
        spending_limit: BIWEEKLY_PAYROLL_CAP,
        period_ledgers: BIWEEKLY_LEDGERS,
    }
    .into_val(env);

    let mut policies = Map::new(env);
    policies.set(recipient_allowlist_policy.clone(), allowlist_params);
    policies.set(spending_limit_policy.clone(), spending_params);

    smart_account_client.add_context_rule(
        &ContextRuleType::CallContract(usdc_token.clone()),
        &String::from_str(env, "payroll-cohort-1"),
        &None,
        &signers,
        &policies,
    );
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { xdr } from "@stellar/stellar-sdk";
import {
  encodeRecipientAllowlistParams,
  LatchSmartAccountClient,
  type SignerType,
} from "../sdk/src/index.js";

export function encodeBiweeklySpendingLimitParams(
  spendingLimitStroops: bigint,
  periodLedgers = 241_920
): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("period_ledgers", { type: "symbol" }),
      val: nativeToScVal(periodLedgers, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("spending_limit", { type: "symbol" }),
      val: nativeToScVal(spendingLimitStroops, { type: "i128" }),
    }),
  ]);
}

import { nativeToScVal } from "@stellar/stellar-sdk";

export function buildPayrollRuleOp(
  accountClient: LatchSmartAccountClient,
  usdcToken: string,
  payrollOperator: SignerType,
  recipientAllowlistPolicy: string,
  spendingLimitPolicy: string,
  employeeAddrs: string[] // 1..=10 addresses per cohort rule
): xdr.Operation {
  if (employeeAddrs.length === 0 || employeeAddrs.length > 10) {
    throw new Error("RecipientAllowlistPolicy supports 1..=10 recipients per rule");
  }

  const policyMap = new Map<string, xdr.ScVal>([
    [recipientAllowlistPolicy, encodeRecipientAllowlistParams(employeeAddrs)],
    [spendingLimitPolicy, encodeBiweeklySpendingLimitParams(250_000_000_000n, 241_920)],
  ]);

  return accountClient.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: usdcToken },
    "payroll-cohort-1",
    undefined,
    [payrollOperator],
    policyMap
  );
}
```

### Security Invariants
- **Atomic Batch Accounting**: Each `usdc_token.transfer` invocation triggers both `RecipientAllowlistPolicy::enforce` and `SpendingLimitPolicy::enforce`. If employee #9 is unapproved or pushes cumulative bi-weekly spend over `$25,000`, the entire transaction aborts and rolls back all 8 prior transfers.
- **Zero-Allocation Scalability > 10 Employees**: Because `MAX_ALLOWED_RECIPIENTS = 10`, organizations with 30 employees create 3 cohort rules (`payroll-cohort-1..3`), each with an isolated `$25,000` cohort cap.
- **Governance Separation**: Only the `Default` admin quorum can invoke `RecipientAllowlistPolicy::set_allowed_recipients` or `SpendingLimitPolicy::set_spending_limit` to onboard new employees or raise payroll limits.

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~3.0M instructions** for a single payout; **~9.5M – 12.5M instructions** (~11.0% of 100M tx cap) for a **10-employee atomic batch** (`do_check_auth` evaluates the rule policies once per `Context`).
- **Memory**: **~850 KB** (10-transfer batch).
- **Ledger Footprint**: `7 RO` (account/policy/token WASMs & instances, `RecipientData`) / `13 RW` (smart account instance, `CompactSpendingLimitData`, treasury USDC balance, + 10 employee USDC balances).

---

## 11. Recipe 8: Layered Defense-in-Depth Rule

### Scenario & Threat Model
An institutional settlement desk wants **three distinct guardrails** on `ContextRuleType::CallContract(usdc_token)` executed in a **strict, predictable, fail-fast order** via `CompositePolicy`:
1. **Stage 1 (`ThresholdPolicy`)**: `2`-of-`3` settlement desk multisig quorum (cheapest check; 0 writes).
2. **Stage 2 (`RecipientAllowlistPolicy`)**: Approved institutional custody/exchange settlement venues (fast O(R) scan; 0 writes).
3. **Stage 3 (`MultiTokenSpendingLimitPolicy`)**: `$50,000`/day oracle-priced USD ceiling (most expensive: cross-contract Reflector `lastprice` call + rolling history write — only executes if Stages 1 & 2 already passed).

### Why `CompositePolicy` Instead of Raw Multi-Policy Map?
Attaching multiple policies directly to `ContextRule.policies` stores them in a `Map<Address, Val>` sorted by contract `Address`, which means an expensive oracle-calling policy could run *before* a cheap threshold check depending on deployed contract IDs. `CompositePolicy` stores `policies: Vec<Address>` and iterates in **exact vector index order** (`0 -> 1 -> 2`), guaranteeing fail-fast gas ordering and supporting up to `MAX_POLICIES = 10` chained policies.

### Policy Chain Diagram

```mermaid
flowchart LR
    Tx["usdcToken.transfer(smartAccount, venue, amount)"] --> Auth["LatchSmartAccount.__check_auth"]
    Auth -->|"Rule 1: CallContract(usdcToken)"| Signers["Authenticate >= 2 of 3 Desk Signers"]
    Signers --> Comp["CompositePolicy.enforce (ordered Vec)"]
    Comp -->|"Stage 1 (cheap RO)"| S1["ThresholdPolicy: >= 2 signers"]
    S1 -->|"Stage 2 (fast RO)"| S2["RecipientAllowlistPolicy: venue in allowlist"]
    S2 -->|"Stage 3 (oracle + RW)"| S3["MultiTokenSpendingLimitPolicy: <= $50,000 USD"]
    S3 --> Pass["Emit CompositeEnforced + Authorized"]
```

### On-Chain `ContextRule` Setup (Rust — 2-Phase Install)

> [!IMPORTANT]
> `CompositePolicy::install` only stores the `Vec<Address>` pipeline; it does **not** invoke `.install()` on child policies. Each child policy **must** be pre-installed for `(smart_account, context_rule.id)` before or alongside attaching `CompositePolicy`. Note also that `ThresholdPolicy` and `MultiTokenSpendingLimitPolicy` look up state by `context_rule.id`.

```rust
use soroban_sdk::{Address, Env, IntoVal, Map, String, Val, Vec};
use stellar_accounts::{
    policies::simple_threshold::SimpleThresholdAccountParams,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

pub fn install_defense_in_depth_composite_rule(
    env: &Env,
    smart_account: &Address,
    smart_account_client: &LatchSmartAccountClient,
    usdc_token: &Address,
    settlement_signers_3: Vec<Signer>,
    approved_venues: Vec<Address>,
    reflector_oracle: &Address,
    threshold_policy: &Address,
    recipient_allowlist_policy: &Address,
    multi_token_policy: &Address,
    composite_policy: &Address,
) -> ContextRule {
    // Phase 1: Create the ContextRule with NO direct policies yet so we obtain its assigned `rule.id`
    let rule = smart_account_client.add_context_rule(
        &ContextRuleType::CallContract(usdc_token.clone()),
        &String::from_str(env, "institutional-settlement"),
        &None,
        &settlement_signers_3,
        &Map::new(env),
    );

    // Phase 2a: Pre-install each child policy directly for `(smart_account, rule)`
    ThresholdPolicyClient::new(env, threshold_policy).install(
        &SimpleThresholdAccountParams { threshold: 2 },
        &rule,
        smart_account,
    );

    RecipientAllowlistPolicyClient::new(env, recipient_allowlist_policy).install(
        &RecipientAccountParams { allowed_recipients: approved_venues },
        &rule,
        smart_account,
    );

    MultiTokenSpendingLimitPolicyClient::new(env, multi_token_policy).install(
        &MultiTokenSpendingLimitAccountParams {
            period_ledgers: 17_280,
            spending_limit_usd: 50_000,
            oracle_address: reflector_oracle.clone(),
            allowed_tokens: Vec::from_array(env, [usdc_token.clone()]),
        },
        &rule,
        smart_account,
    );

    // Phase 2b: Attach CompositePolicy with ordered fail-fast pipeline [Threshold, Allowlist, MultiToken]
    let composite_params: Val = CompositeAccountParams {
        policies: Vec::from_array(
            env,
            [
                threshold_policy.clone(),
                recipient_allowlist_policy.clone(),
                multi_token_policy.clone(),
            ],
        ),
    }
    .into_val(env);

    smart_account_client.add_policy(&rule.id, composite_policy, &composite_params);
    rule
}
```

### Client `ScVal` Encoding (TypeScript)

```typescript
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";

/**
 * Encodes `CompositeAccountParams { policies: Vec<Address> }`.
 * Vector order defines exact sequential execution order inside `CompositePolicy.enforce`.
 */
export function encodeCompositePolicyParams(orderedPolicyAddresses: string[]): xdr.ScVal {
  if (orderedPolicyAddresses.length === 0 || orderedPolicyAddresses.length > 10) {
    throw new Error("CompositePolicy accepts between 1 and 10 unique policy addresses");
  }

  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("policies", { type: "symbol" }),
      val: xdr.ScVal.scvVec(
        orderedPolicyAddresses.map((addr) => new Address(addr).toScVal())
      ),
    }),
  ]);
}
```

### Evaluation Order Heuristic & Authorization Tree Notes
1. **Optimal Ordering Heuristic**: Always order `CompositeAccountParams.policies` from **cheapest / read-only** to **most expensive / stateful**:
   `ThresholdPolicy` / `WeightedThresholdPolicy` -> `SessionPolicy` -> `ParameterScopedPolicy` -> `RecipientAllowlistPolicy` -> `RateLimitPolicy` / `SpendingLimitPolicy` -> `MultiTokenSpendingLimitPolicy` (external oracle call).
2. **Atomic Rollback**: If Stage 1 and Stage 2 succeed and Stage 3 (`MultiTokenSpendingLimitPolicy`) panics, Soroban rolls back all state writes atomically (per Invariant 8 in [`AUTHORIZATION_GUIDE.md`](AUTHORIZATION_GUIDE.md#invariant-8-fail-closed-semantics--atomic-rollback)). However, CPU instructions consumed up to the panic are still metered—placing cheap checks first saves transaction fee budget on rejected calls.
3. **Sub-Invocation Auth Trees**: Each child policy's `enforce` calls `smart_account.require_auth()`. When simulating or constructing `SorobanAuthorizationEntry` trees for custom callers, ensure the account's auth context permits `CompositePolicy` and all 3 child `enforce` calls cleanly.
4. **Hardening Checks**: `CompositePolicy::install` rejects empty lists, `> 10` policies, duplicate policy addresses, and self-recursion (`policy == composite_policy_address`) with `CompositeError::InvalidPolicies` (#2).

### Estimated Soroban CPU & Footprint Overhead
- **CPU**: **~6.8M – 8.2M instructions** (~7.5% of 100M tx cap) on a full pass: `do_check_auth` (~0.7M) + `CompositePolicy` dispatch (~0.6M) + `ThresholdPolicy` (~1.1M) + `RecipientAllowlistPolicy` (~1.2M) + `MultiTokenSpendingLimitPolicy` + Reflector oracle (~2.5M) + cross-contract overhead (~1.0M). Rejecting at Stage 1 fails fast at **~2.2M instructions**.
- **Memory**: **~640 KB**.
- **Ledger Footprint**: `12 RO` (account, composite, 3 child policies, token, oracle WASMs/instances & RO policy data) / `3 RW` (account instance `LastActiveLedger`, `MultiTokenSpendingLimitPolicy` `PolicyData`, token balances).

---

## 12. Policy Interaction Edge Cases & Security Warnings

Before deploying composed rules to mainnet, verify every item below against your target contract ABIs and `ScVal` builders.

### 12.1 0-Based `arg_index` Offsets & Type Mismatches in `parameter-scoped-policy`

> [!WARNING]
> **Argument Index Offsets Are Strictly 0-Based Over `ContractContext.args`**:
> `ParameterScopedPolicy` inspects `args.get(cond.arg_index)` on the target contract's formal parameter tuple—**not** 1-based positions and **not** including the contract address or function symbol.

| Target Contract Call | `arg_index: 0` | `arg_index: 1` | `arg_index: 2` | `arg_index: 3` |
|---|---|---|---|---|
| SEP-41 `transfer(from, to, amount)` | `from: Address` | `to: Address` | `amount: i128` | *(Out of bounds!)* |
| SEP-41 `approve(from, spender, amount, expiration_ledger)` | `from: Address` | `spender: Address` | `amount: i128` | `expiration_ledger: u32` |
| SEP-41 `transfer_from(spender, from, to, amount)` | `spender: Address` | `from: Address` | `to: Address` | `amount: i128` |
| Custom DEX `swap(caller, token_in, token_out, amount_in, min_amount_out)` | `caller: Address` | `token_in: Address` | `token_out: Address` | `amount_in: i128` (`4 = min_amount_out: i128`) |

- **Out-of-Bounds Error**: If `cond.arg_index >= args.len()`, `enforce` panics with `ParameterScopedError::ArgumentIndexOutOfBounds` (#7).
- **Silent Type Mismatch Failure**: If `args[arg_index]` is an `i128` (e.g. token amount) but `ExpectedValue` was encoded as `ExpectedValue::U128` or `ExpectedValue::I64`, `TryIntoVal` fails and `compare_ord` returns `false`, panicking with `ParameterScopedError::ConditionFailed` (#5). Always match the exact Rust integer width (`u32` vs `i128`).
- **Operator Restrictions**: `ExpectedValue::Sym` and `ExpectedValue::Addr` only permit `Operator::Eq (0)` and `Operator::Neq (1)`.

### 12.2 Implicit Allowlist Intersection (`session-policy` × `parameter-scoped-policy`)
`ParameterScopedPolicy::enforce` rejects **any** function name that is missing from its `conditions` map (`ParameterScopedError::MethodNotAllowed` #4). If you pair `SessionPolicy` (`["harvest", "compound"]`) with `ParameterScopedPolicy` (`conditions` containing only `"compound"`), every `harvest` call will fail. **Every function in `SessionAccountParams.allowed_fns` must also have at least one `Condition` in `ParameterScopedAccountParams.conditions`.**

### 12.3 Disjoint Method-Filter Deadlocks
`SpendingLimitPolicy`, `MultiTokenSpendingLimitPolicy`, and `RecipientAllowlistPolicy` **hardcode** `fn_name == "transfer"` and panic on every other function name.
- **Do not** attach `SpendingLimitPolicy` or `RecipientAllowlistPolicy` to the same `ContextRule` (or `CompositePolicy`) as a `SessionPolicy` permitting `"approve"` or `"swap"`.
- Instead, create separate `CallContract` rules per contract/workflow (e.g. Rule 1 on `usdc_token` for `"transfer"` with `SpendingLimitPolicy`; Rule 2 on `dex_router` for `"swap"` with `SessionPolicy` + `ParameterScopedPolicy`).

### 12.4 Signer Set Divergence (`threshold-policy` & `weighted-threshold-policy`)
Both threshold policies store their `threshold` and `signer_weights` independently of `LatchSmartAccount`'s `ContextRule.signers`. Calling `add_signer`, `remove_signer`, `accept_signer`, or `recover_signers` does **not** update the policy:
- Removing signers below `threshold` permanently DoS-locks the rule.
- Adding signers without raising `threshold` silently weakens `N`-of-`N` into `N`-of-`(N + M)`.
Always update `set_threshold` / `set_signer_weight` in the **same atomic transaction** as signer rotations.

### 12.5 `LatchSmartAccount::batch_transfer` vs `CallContract(token)` Policies
`LatchSmartAccount::batch_transfer(ops)` calls `e.current_contract_address().require_auth()`, which routes authorization to **`ContextRuleType::Default`**, bypassing any `CallContract(token)` spending limits or recipient allowlists. Restricted operator keys should only be attached to `CallContract(token)` rules and submit batches of direct `token.transfer` sub-invocations.

### 12.6 `CompositePolicy` Lifecycle & Cleanup
- **Install**: Pre-install every child policy on `(smart_account, rule)` before adding `CompositePolicy` to `rule`.
- **Uninstall**: Removing `CompositePolicy` from a `ContextRule` (`remove_policy`) only deletes `CompositeStorageKey::AccountContext`—it does **not** automatically call `uninstall()` on child policies. Call `uninstall` or `reclaim_storage` on each child policy when retiring a composite rule to avoid stranded persistent storage.

### 12.7 `MultiTokenSpendingLimitPolicy` Bucket Scope & Rounding
- Storage is keyed by `(smart_account, context_rule.id)`—different `CallContract(token)` rules have independent USD caps.
- Sub-dollar transfers round **up** to `$1` (`ceil` division), so 50 micro-transfers of `$0.01` each consume `$50` of a USD cap.

### 12.8 Canonical `ScMap` Ordering & History Capacity
- **Alphabetical `ScMap` Keys**: Always sort `ScVal::scvMap` entries lexicographically by symbol key (`"arg_index"`, `"expected_value"`, `"operator"`).
- **1,000-Entry Rolling History Cap**: `SpendingLimitPolicy`, `MultiTokenSpendingLimitPolicy`, and `RateLimitPolicy` cap active in-window entries at `MAX_HISTORY_ENTRIES = 1000`. High-frequency accounts exceeding 1,000 calls within a single `period_ledgers` window will fail with `HistoryCapacityExceeded` until older entries age out.
