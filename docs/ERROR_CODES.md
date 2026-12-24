# Contract Error Code Reference Matrix

This document provides an authoritative reference of every `#[contracterror]` enum, numeric code, crate, trigger condition, and remediation guidance across all `hook-hasp-contracts` workspace crates.

## Reserved Numeric Error Ranges

| Category | Crate(s) / Upstream | Code Range | Notes |
| --- | --- | --- | --- |
| **OZ Pausable** | `stellar-contract-utils` (upstream) | `1000+` | Standard OpenZeppelin Stellar Pausable errors |
| **OZ SmartAccount** | `stellar-accounts` (upstream) | `3000+` | Context rule, signer, and WebAuthn key errors (e.g., `3000`–`3002`, `3119`) |
| **Latch Smart Account** | `latch-smart-account` | `4000–4019` | Account-level execution, recovery, timelock, and deployment errors |
| **Fee Forwarder** | `fee-forwarder` | `1–12`, `7001`, `8001`, `9001` | Fee cap, circuit breaker, gas tiers, permits, treasury timelock, and access/reentrancy guards |
| **Account Factory** | `factory-contract` | `1–15` | Initialization, signer/threshold validation, and token whitelist errors (`11` unused) |
| **Verifiers** | `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier`, `modified-ed25519-verifier` | `1–4` | Signature, hash length, and public key encoding errors |
| **Policies** | `composite-policy`, `multi-token-spending-limit-policy`, `recipient-allowlist-policy`, `spending-limit-policy` | `1–15` | Policy installation, allowlist, oracle, and spending-limit enforcement errors |
| **Templates** | `timelock-vault`, `vesting-schedule` | `1–6` | Vault/vesting initialization, ledger range, slippage, and transfer errors |

---

## Complete Error Code Matrix

### Latch Smart Account (`latch-smart-account`)

| Code (`#`) | Enum::Variant | Crate | Trigger Condition | How to Resolve |
| --- | --- | --- | --- | --- |
| `4000` | `LatchSmartAccountError::DeployedContractNotFound` | `latch-smart-account` | Queried `deployed_contract` at an index with no recorded deployment. | Verify the index is `< deployed_contract_count()`. |
| `4001` | `LatchSmartAccountError::MathOverflow` | `latch-smart-account` | Arithmetic or counter overflow/underflow (e.g., `u32::MAX` reached). | Check counter/amount bounds before invoking. |
| `4002` | `LatchSmartAccountError::FlashLoanCallbackUnauthorized` | `latch-smart-account` | `flash_loan_callback` called by an unapproved protocol address. | Register the lending protocol via `approve_flash_loan_protocol`. |
| `4003` | `LatchSmartAccountError::BalanceInvariantViolated` | `latch-smart-account` | Post-transfer token balance violated `balance_before - expected_delta`. | Inspect token transfer fees/rebates or target contract behavior. |
| `4004` | `LatchSmartAccountError::InvalidTransferAmount` | `latch-smart-account` | `TransferOp::amount` in `batch_transfer` is `<= 0`. | Ensure all transfer amounts are strictly positive (`> 0`). |
| `4005` | `LatchSmartAccountError::ReentrancyGuardTriggered` | `latch-smart-account` | Re-entrancy detected during `upgrade`. | Do not invoke `upgrade` recursively. |
| `4006` | `LatchSmartAccountError::StateMigrationFailed` | `latch-smart-account` | Post-upgrade state migration verification failed. | Verify the new WASM and migration state expectations. |
| `4007` | `LatchSmartAccountError::UnauthorizedPauseCaller` | `latch-smart-account` | `pause` or `unpause` called by an address other than the smart account itself. | Route pause/unpause through the account's own `execute` flow. |
| `4008` | `LatchSmartAccountError::ReentrantCall` | `latch-smart-account` | Re-entrancy detected during `execute`, `deploy_contract`, or `batch_transfer`. | Avoid nested calls back into these entrypoints. |
| `4009` | `LatchSmartAccountError::RecoveryNotConfigured` | `latch-smart-account` | Recovery attempted when no `RecoveryConfig` is installed. | Configure recovery signers and threshold first. |
| `4010` | `LatchSmartAccountError::InvalidRecoveryConfig` | `latch-smart-account` | Invalid recovery signers, threshold, or inactivity delay. | Ensure `threshold > 0`, `threshold <= signers.len()`, and `<= MAX_RECOVERY_SIGNERS` (20). |
| `4011` | `LatchSmartAccountError::InactivityDelayNotMet` | `latch-smart-account` | Recovery attempted before `inactivity_delay_ledgers` elapsed since `LastActiveLedger`. | Wait until the required inactivity ledger delay has passed. |
| `4012` | `LatchSmartAccountError::RecoveryThresholdNotMet` | `latch-smart-account` | Fewer than `threshold` valid recovery signers authorized the recovery. | Collect signatures from at least `threshold` configured recovery signers. |
| `4013` | `LatchSmartAccountError::UnauthorizedRecoverySigner` | `latch-smart-account` | A signer provided for recovery is not in `RecoveryConfig::recovery_signers`. | Use only signers registered in `RecoveryConfig`. |
| `4014` | `LatchSmartAccountError::DuplicateRecoverySigner` | `latch-smart-account` | Duplicate signer detected in `RecoveryConfig::recovery_signers`. | Deduplicate the recovery signer list. |
| `4015` | `LatchSmartAccountError::EmptyNewSigners` | `latch-smart-account` | Recovery or rotation attempted with an empty new signers list. | Provide at least one new signer. |
| `4016` | `LatchSmartAccountError::ProposalNotFound` | `latch-smart-account` | Queried or executed a signer rotation proposal ID that does not exist. | Verify the `proposal_id` against `SignerProposalCount`. |
| `4017` | `LatchSmartAccountError::ProposalNotPending` | `latch-smart-account` | Attempted to execute or cancel a proposal that is already `Executed` or `Cancelled`. | Only `Pending` proposals can be executed or cancelled. |
| `4018` | `LatchSmartAccountError::TimelockNotExpired` | `latch-smart-account` | Attempted to execute a signer proposal or timelock delay change before `eta`. | Wait until ledger timestamp `>= eta`. |
| `4019` | `LatchSmartAccountError::DelayReductionNotAllowed` | `latch-smart-account` | Attempted to reduce `SignerTimelockDelay` outside the allowed timelocked flow. | Propose the delay reduction and wait for its timelock to expire. |

### Fee Forwarder (`fee-forwarder`)

| Code (`#`) | Enum::Variant | Crate | Trigger Condition | How to Resolve |
| --- | --- | --- | --- | --- |
| `1` | `FeeForwarderError::FeeCapExceeded` | `fee-forwarder` | `fee_amount` exceeds the configured `FeeCap` (default `1_000_000` stroops). | Reduce `fee_amount` or have a manager raise `FeeCap` via `set_fee_cap`. |
| `2` | `FeeForwarderError::InvalidFeeCap` | `fee-forwarder` | `set_fee_cap` called with a non-positive (`<= 0`) cap. | Provide a strictly positive `fee_cap`. |
| `3` | `FeeForwarderError::CircuitBreakerTripped` | `fee-forwarder` | Per-token circuit breaker is paused or hourly outflow exceeded `EmergencyBudget`. | Have a manager/admin call `reset_circuit_breaker` after investigating. |
| `4` | `FeeForwarderError::InvalidBudget` | `fee-forwarder` | `set_emergency_budget` called with a non-positive (`<= 0`) budget. | Provide a strictly positive budget amount. |
| `5` | `FeeForwarderError::InvalidGasTierConfig` | `fee-forwarder` | `GasTierConfig` has empty/mismatched vecs or non-ascending `tier_thresholds`. | Ensure non-empty, equal-length vecs with strictly ascending thresholds. |
| `6` | `FeeForwarderError::GasTierOverflow` | `fee-forwarder` | Arithmetic overflow while computing tiered relayer refund. | Use smaller `gas_used` or multiplier values. |
| `7` | `FeeForwarderError::PayloadTooLarge` | `fee-forwarder` | XDR-serialized `target_args` exceeds `MaxPayloadSize`. | Reduce argument payload size or have a manager raise `MaxPayloadSize`. |
| `8` | `FeeForwarderError::PermitExpired` | `fee-forwarder` | `forward_with_permit` called after the permit's expiration ledger/timestamp. | Request a fresh off-chain permit. |
| `9` | `FeeForwarderError::PermitNonceUsed` | `fee-forwarder` | Permit `(signer_pubkey, nonce)` was already consumed. | Increment the permit nonce and re-sign. |
| `10` | `FeeForwarderError::UnauthorizedPermitSigner` | `fee-forwarder` | Permit signer is not in `AuthorizedPermitSigner`. | Register the signer via admin or sign with an authorized permit signer. |
| `11` | `FeeForwarderError::NoPendingTreasury` | `fee-forwarder` | `execute_treasury_change` or `cancel_treasury_change` called with no pending proposal. | Call `propose_treasury` first. |
| `12` | `FeeForwarderError::TreasuryTimelockNotElapsed` | `fee-forwarder` | `execute_treasury_change` called before `TREASURY_TIMELOCK_LEDGERS` (17,280) elapsed. | Wait until the 24-hour (~17,280 ledgers) timelock elapses. |
| `7001` | `FeeForwarderError::PrivilegeEscalation` | `fee-forwarder` | Caller attempted an admin-only operation without admin privileges. | Sign with the contract `admin` address. |
| `8001` | `FeeForwarderError::UnauthorizedExecutor` | `fee-forwarder` | `forward_restricted` / `forward_with_permit` executor does not match authorized executor. | Submit from the authorized relayer/executor address. |
| `9001` | `FeeForwarderError::ReentrantCall` | `fee-forwarder` | Re-entrancy detected during `forward*`. | Do not call back into `fee-forwarder` from the forwarded target call. |

### Account Factory (`account-factory/contracts/factory-contract`)

| Code (`#`) | Enum::Variant | Crate | Trigger Condition | How to Resolve |
| --- | --- | --- | --- | --- |
| `1` | `FactoryError::AlreadyInitialized` | `factory-contract` | `__constructor` called when `DataKey::Config` already exists. | Factory is already initialized; do not re-initialize. |
| `2` | `FactoryError::MissingConfig` | `factory-contract` | `FactoryConfig` is not set in instance storage. | Deploy the factory via its `__constructor`. |
| `3` | `FactoryError::NoSigners` | `factory-contract` | `AccountInitParams::signers` is empty. | Provide at least one signer. |
| `4` | `FactoryError::DuplicateSigner` | `factory-contract` | Duplicate signers detected after canonicalization. | Remove duplicate signers from `AccountInitParams::signers`. |
| `5` | `FactoryError::MissingThreshold` | `factory-contract` | `threshold` is `None` when more than 1 signer is provided. | Specify `threshold: Some(n)` for multi-signer accounts. |
| `6` | `FactoryError::InvalidThreshold` | `factory-contract` | `threshold` is `0` or exceeds `signers.len()`. | Set `1 <= threshold <= signers.len()`. |
| `7` | `FactoryError::InvalidEd25519Key` | `factory-contract` | Ed25519 signer `key_data` length is not 32 bytes. | Provide a 32-byte Ed25519 public key. |
| `8` | `FactoryError::InternalError` | `factory-contract` | Unreachable internal invariant violated. | Report as a bug with reproduction inputs. |
| `9` | `FactoryError::InvalidWebAuthnKey` | `factory-contract` | WebAuthn public key is `< 65` bytes or does not start with `0x04`. | Provide an uncompressed 65-byte SEC1 P-256 key (`0x04 || x || y`) + credential ID. |
| `10` | `FactoryError::InvalidEd25519Verifier` | `factory-contract` | `ed25519_verifier` address is not a deployed contract. | Pass a valid deployed `ed25519-verifier` contract address. |
| `12` | `FactoryError::InvalidWebAuthnVerifier` | `factory-contract` | `webauthn_verifier` address is not a deployed contract. | Pass a valid deployed `webauthn-verifier` contract address. |
| `13` | `FactoryError::InvalidThresholdPolicy` | `factory-contract` | `threshold_policy` address is not a deployed contract. | Pass a valid deployed `threshold-policy` contract address. |
| `14` | `FactoryError::InvalidApprovedToken` | `factory-contract` | A token in `approved_default_tokens` is not a deployed contract. | Ensure all approved default tokens are deployed contracts. |
| `15` | `FactoryError::TokenNotWhitelisted` | `factory-contract` | Requested default token is not in `approved_default_tokens`. | Use a token from the factory's approved set. |

### Verifiers (`latch-verifiers/*` & `demo/modified-ed25519-verifier`)

| Code (`#`) | Enum::Variant | Crate | Trigger Condition | How to Resolve |
| --- | --- | --- | --- | --- |
| `1` | `P256VerifierError::InvalidHashLength` | `p256-verifier` | Signature payload hash is not 32 bytes. | Pass a 32-byte SHA-256 hash. |
| `2` | `P256VerifierError::InvalidKeyEncoding` | `p256-verifier` | Public key is not a valid 65-byte uncompressed SEC1 P-256 point. | Encode key as `0x04 || x (32B) || y (32B)`. |
| `1` | `Secp256k1VerifierError::InvalidHashLength` | `secp256k1-verifier` | Signature payload hash is not 32 bytes. | Pass a 32-byte digest. |
| `2` | `Secp256k1VerifierError::InvalidKeyEncoding` | `secp256k1-verifier` | Public key encoding is invalid. | Provide a valid SEC1 secp256k1 public key. |
| `3` | `Secp256k1VerifierError::KeyMismatch` | `secp256k1-verifier` | Recovered public key does not match the expected signer key. | Verify the signature, hash, and signer key match. |
| `4` | `Secp256k1VerifierError::InvalidRecoveryId` | `secp256k1-verifier` | ECDSA recovery ID is out of valid range (`0..=3`). | Use a valid recovery ID (`0` or `1` for standard ECDSA). |
| `1` | `WebAuthnVerifierError::InvalidSigDataEncoding` | `webauthn-verifier` | WebAuthn signature data XDR/JSON encoding is malformed. | Ensure `sig_data` matches `WebAuthnSigData` schema. |
| `2` | `WebAuthnVerifierError::InvalidKeyData` | `webauthn-verifier` | WebAuthn `key_data` is malformed or `< 65` bytes. | Include the 65-byte uncompressed P-256 key and credential ID. |
| `1` | `ModifiedEd25519VerifierError::InvalidHashLength` | `modified-ed25519-verifier` | Hash length is not 32 bytes. | Pass a 32-byte hash. |

### Policies (`policies/*`)

| Code (`#`) | Enum::Variant | Crate | Trigger Condition | How to Resolve |
| --- | --- | --- | --- | --- |
| `1` | `CompositeError::NotInstalled` | `composite-policy` | Policy is not installed for the smart account context rule. | Call `install` on `composite-policy` first. |
| `2` | `CompositeError::InvalidPolicies` | `composite-policy` | Sub-policy list is empty or contains invalid policy addresses. | Provide a non-empty list of valid policy contracts. |
| `3` | `CompositeError::AlreadyInstalled` | `composite-policy` | Policy is already installed for this context rule. | Uninstall before re-installing, or update existing rule. |
| `1` | `Error::InvalidContextRule` | `multi-token-spending-limit-policy` | Context rule ID is invalid or unsupported. | Use a valid `CallContract` context rule. |
| `2` | `Error::InvalidInstallParams` | `multi-token-spending-limit-policy` | Install parameters (limits, window, tokens) are invalid. | Check limit `> 0`, window `> 0`, and valid token/oracle addresses. |
| `3` | `Error::AlreadyInstalled` | `multi-token-spending-limit-policy` | Policy is already installed for this context rule. | Uninstall before re-installing. |
| `4` | `Error::NotInstalled` | `multi-token-spending-limit-policy` | Policy is not installed for this context rule. | Install the policy for the context rule first. |
| `5` | `Error::TokenNotAllowed` | `multi-token-spending-limit-policy` | Token is not in the policy's configured token list. | Use an allowed token or update the policy configuration. |
| `6` | `Error::InvalidTransferArgs` | `multi-token-spending-limit-policy` | Target call arguments do not match expected token transfer shape. | Ensure `transfer(from, to, amount)` arguments are well-formed. |
| `7` | `Error::StaleOraclePrice` | `multi-token-spending-limit-policy` | Oracle price timestamp is older than the configured staleness bound. | Refresh the oracle price feed before retrying. |
| `8` | `Error::SpendingLimitExceeded` | `multi-token-spending-limit-policy` | Cumulative spending in the current window exceeds the configured limit. | Wait for the spending window to roll over or reduce the transfer amount. |
| `9` | `Error::HistoryCapacityExceeded` | `multi-token-spending-limit-policy` | Spending history buffer reached maximum capacity. | Wait for older entries to expire or prune history. |
| `10` | `Error::InvalidOracleResponse` | `multi-token-spending-limit-policy` | Oracle returned an invalid or non-positive price. | Check oracle contract health and asset configuration. |
| `11` | `Error::InvalidTokenResponse` | `multi-token-spending-limit-policy` | Token contract returned invalid decimals or metadata. | Verify the token implements SEP-41 `decimals()`. |
| `12` | `Error::AmountConversionOverflow` | `multi-token-spending-limit-policy` | Overflow converting token amount to USD/base units. | Use a smaller transfer amount. |
| `13` | `Error::SpendingTotalOverflow` | `multi-token-spending-limit-policy` | Overflow summing cumulative spending total. | Reduce transfer amount or reset window. |
| `14` | `Error::StalenessBoundOverflow` | `multi-token-spending-limit-policy` | Overflow checking oracle staleness bound. | Configure a smaller staleness bound. |
| `15` | `Error::InvalidAmount` | `multi-token-spending-limit-policy` | Transfer amount is `<= 0`. | Provide a strictly positive transfer amount. |
| `1` | `RecipientError::SmartAccountNotInstalled` | `recipient-allowlist-policy` | Policy is not installed for this smart account context rule. | Call `install` on `recipient-allowlist-policy` first. |
| `2` | `RecipientError::OnlyCallContractAllowed` | `recipient-allowlist-policy` | Policy only supports `CallContract` context rules. | Attach the policy to a `CallContract` context rule. |
| `3` | `RecipientError::InvalidAllowedRecipients` | `recipient-allowlist-policy` | Allowed recipients list is empty or invalid. | Provide at least one valid recipient `Address`. |
| `4` | `RecipientError::RecipientNotAllowed` | `recipient-allowlist-policy` | Transfer recipient is not in the allowlist. | Send to an allowlisted recipient or update the allowlist. |
| `5` | `RecipientError::AlreadyInstalled` | `recipient-allowlist-policy` | Policy is already installed for this context rule. | Uninstall before re-installing. |
| `6` | `RecipientError::InvalidTransferArgs` | `recipient-allowlist-policy` | Target call arguments do not match expected transfer shape. | Ensure `transfer` arguments are well-formed. |
| `7` | `RecipientError::InvalidRecipientAddress` | `recipient-allowlist-policy` | Extracted recipient argument is not a valid `Address`. | Pass a valid `Address` as the recipient argument. |
| `1` | `SpendingLimitPolicyError::WindowArithmeticOverflow` | `spending-limit-policy` | Overflow computing spending window boundaries. | Use smaller window duration or ledger/timestamp values. |

### Templates (`templates/*`)

| Code (`#`) | Enum::Variant | Crate | Trigger Condition | How to Resolve |
| --- | --- | --- | --- | --- |
| `1` | `VaultError::StillLocked` | `timelock-vault` | Withdrawal attempted before `unlock_ledger` is reached. | Wait until current ledger `>= unlock_ledger`. |
| `2` | `VaultError::InvalidUnlockLedger` | `timelock-vault` | `unlock_ledger` is in the past at initialization. | Set `unlock_ledger` strictly in the future. |
| `3` | `VaultError::NotInitialized` | `timelock-vault` | Vault method called before initialization. | Initialize the vault first. |
| `4` | `VaultError::TokenTransferFailed` | `timelock-vault` | Underlying SEP-41 token transfer failed. | Check vault/sender token balance and allowance. |
| `5` | `VaultError::SlippageExceeded` | `timelock-vault` | Received/withdrawn amount fell below `min_amount`. | Adjust `min_amount` or retry under better liquidity. |
| `6` | `VaultError::InvalidAmount` | `timelock-vault` | Deposit or withdrawal amount is `<= 0`. | Provide a strictly positive amount. |
| `1` | `VestingScheduleError::AlreadyInitialized` | `vesting-schedule` | Contract is already initialized. | Do not re-initialize an active vesting schedule. |
| `2` | `VestingScheduleError::InvalidAmount` | `vesting-schedule` | Total vesting amount is `<= 0`. | Provide a strictly positive vesting amount. |
| `3` | `VestingScheduleError::InvalidLedgerRange` | `vesting-schedule` | `start_ledger >= end_ledger`. | Ensure `start_ledger < end_ledger`. |
| `4` | `VestingScheduleError::InvalidCliffLedger` | `vesting-schedule` | `cliff_ledger` is outside `[start_ledger, end_ledger]`. | Set `start_ledger <= cliff_ledger <= end_ledger`. |
| `5` | `VestingScheduleError::NotInitialized` | `vesting-schedule` | Vesting method called before initialization. | Initialize the vesting schedule first. |
| `6` | `VestingScheduleError::TokenTransferFailed` | `vesting-schedule` | Underlying SEP-41 token transfer failed. | Check contract token balance and allowance. |

---

## Decoding Errors in TypeScript (`client/src/error-parser.ts`)

`client/src/error-parser.ts` exports `parseSorobanRpcError(errorInput)` which extracts `Error(Contract, #<code>)` from Soroban JSON-RPC simulation or submission errors and maps known codes via `SOROBAN_ERROR_DICTIONARY` (as well as common transaction-level errors like `tx_insufficient_fee` and `tx_bad_seq`).

```ts
import { parseSorobanRpcError } from "../client/src/error-parser";

try {
  await server.simulateTransaction(tx);
} catch (err) {
  const parsed = parseSorobanRpcError(err);
  console.error(`Error #${parsed.code ?? "N/A"}: ${parsed.message}`);
}
```

---

## Debugging Soroban Host vs. Contract Errors

- **`Error(Contract, #<N>)`**: A contract-level `#[contracterror]` panic. Look up `<N>` in the tables above (note that smaller codes like `1–15` are reused across independent crates, so identify which contract emitted the error from the simulation trace / `contract` event).
- **`Error(Auth, ...)` / `Error(Context, ...)` / `Error(WasmVm, ...)`**: Soroban host-level errors (e.g., missing signature, invalid auth tree, or budget/instruction limit exceeded) rather than a `#[contracterror]` enum. Inspect the full simulation `events` and `diagnosticEvents` in the JSON-RPC response.
- **`tx_insufficient_fee` / `tx_bad_seq`**: Stellar transaction envelope errors before Soroban execution; bump the inclusion fee or refresh the source account sequence number.

---

## Contributor Verification

Whenever you add or modify a `#[contracterror]` variant in any `**/src/lib.rs`, update this file (`docs/ERROR_CODES.md`) and `client/src/error-parser.ts` to keep numeric codes in sync. You can list all `#[contracterror]` enums across the workspace with:

```bash
rg -n -A 25 "#\[contracterror\]" --glob "**/src/lib.rs"
```
