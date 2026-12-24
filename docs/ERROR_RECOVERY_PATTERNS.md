# Contract Error & Recovery Pattern Library

This document defines the human-centered UX content, visual anatomy, and 1:1 engineering mapping for Soroban smart contract and RPC errors in `hook-hasp-contracts`.

---

## 1. Copy & Tone Guidelines

- **Never blame the user:** Use neutral, descriptive language (e.g., *"This transfer exceeds your daily limit"* instead of *"You entered an invalid amount"*).
- **Never expose raw stack traces by default:** Present plain-English explanations first; tuck raw JSON-RPC payloads, contract IDs, and numeric codes behind a secondary **"View Technical Details"** disclosure.
- **Always offer a concrete next step:** Every error state must include a primary recovery CTA (e.g., *Retry*, *Adjust Amount*, *Request Approval*, *Switch Network*).

---

## 2. UX Severity Tiers & Visual Anatomy

| Tier | Component | Visual Anatomy | When to Use |
| :--- | :--- | :--- | :--- |
| **1. Inline Form Correction** | Inline field error | Red border (`#DC2626`) on input + 12px helper text below field + optional quick-fix link | Client/contract validation failures fixable before or during form submission (e.g., invalid key length, zero amount). |
| **2. Recoverable Action Toast / Banner** | Dismissible toast or top banner | Amber/warning accent (`#D97706`), icon, concise title, 1-sentence body, primary CTA button, **"View Technical Details"** link | Transient or policy-bounded failures where the user can adjust parameters or retry (e.g., spending limit, stale oracle, `tx_bad_seq`). |
| **3. Security / Access Block** | Full-panel or modal blocking alert | High-contrast shield/lock icon, crimson accent (`#991B1B`), clear title, 1-sentence explanation, primary CTA (e.g., *Contact Admin* / *Use Recovery*), **"View Technical Details"** disclosure | Authorization, allowlist, pause, or timelock-enforced blocks that cannot be bypassed by retrying. |
| **4. Infrastructure / Network Degraded** | Full-panel or persistent status banner | Neutral/slate or amber banner, connectivity icon, title, 1-sentence explanation, *Retry* / *Check Status* CTA, **"View Technical Details"** disclosure | Soroban RPC timeouts, relayer offline, network congestion (`tx_insufficient_fee`), or archived ledger entries. |

---

## 3. Error & Recovery Pattern Mapping (1:1 with `client/src/error-parser.ts`)

All identifiers below map directly to `SOROBAN_ERROR_DICTIONARY` keys or `parseSorobanRpcError` matchers in `client/src/error-parser.ts` and `LatchSmartAccountError` in `latch-smart-account/src/lib.rs`.

### Tier 1: Inline Form Correction

| Error ID / Code | Contract / Source | User-Facing Title | Plain-English Explanation (1 sentence) | Primary Recovery CTA | Secondary Disclosure ("View Technical Details") |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `3119` | `SmartAccountError` | Passkey format not recognized | The selected passkey public key is shorter than the required 65-byte format. | `Choose Another Passkey` | `SmartAccountError #3119 — Invalid WebAuthn public key length (expected >= 65 bytes).` |
| `4004` | `LatchSmartAccountError` | Transfer amount must be greater than zero | Please enter a positive token amount before submitting this transfer. | `Update Amount` | `LatchSmartAccountError #4004 — InvalidTransferAmount (TransferOp::amount <= 0).` |
| `4010` | `LatchSmartAccountError` | Recovery settings need adjustment | The recovery threshold or signer list doesn't match the required configuration rules. | `Review Recovery Settings` | `LatchSmartAccountError #4010 — InvalidRecoveryConfig.` |
| `4015` | `LatchSmartAccountError` | Add at least one replacement signer | A recovery action requires at least one new signer to take over the account. | `Add Signer` | `LatchSmartAccountError #4015 — EmptyNewSigners.` |
| `3` | `SessionPolicy` | Invalid session method list | The session's allowed methods list is either empty or exceeds the maximum permitted count. | `Edit Allowed Methods` | `SessionPolicy #3 — allowed_fns list is empty or exceeds maximum.` |

### Tier 2: Recoverable Action Toast / Banner

| Error ID / Code | Contract / Source | User-Facing Title | Plain-English Explanation (1 sentence) | Primary Recovery CTA | Secondary Disclosure ("View Technical Details") |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `101` | `SpendingLimitPolicy` | Spending limit reached | This transaction exceeds the remaining spending allowance for this asset. | `Adjust Amount` | `SpendingLimitPolicy #101 — Spending limit exceeded for this asset.` |
| `102` | `SpendingLimitPolicy` | Spending period not started | The spending limit window for this account has not been initialized yet. | `Initialize Period` | `SpendingLimitPolicy #102 — Spending limit period has not been initialized.` |
| `103` | `MultiTokenSpendingLimit` | Price quote temporarily unavailable | Asset pricing data is stale or unavailable, so the limit check could not complete. | `Retry in a Moment` | `MultiTokenSpendingLimit #103 — Oracle price is stale or unavailable.` |
| `104` | `MultiTokenSpendingLimit` | Amount conversion out of range | The token amount or decimal conversion exceeded the supported numeric range. | `Reduce Amount` | `MultiTokenSpendingLimit #104 — Token decimals or price conversion overflowed.` |
| `3002` | `SmartAccountError` | Session or rule has expired | This authorization rule has passed its expiration ledger and can no longer be used. | `Renew Session` | `SmartAccountError #3002 — Context rule has expired.` |
| `4018` | `LatchSmartAccountError` | Timelock delay still active | This signer change is still within its mandatory waiting period and cannot be executed yet. | `Check Unlock Time` | `LatchSmartAccountError #4018 — TimelockNotExpired.` |
| `4011` | `LatchSmartAccountError` | Inactivity period not yet met | Account recovery cannot begin until the required inactivity waiting period has elapsed. | `View Countdown` | `LatchSmartAccountError #4011 — InactivityDelayNotMet.` |

### Tier 3: Security / Access Block

| Error ID / Code | Contract / Source | User-Facing Title | Plain-English Explanation (1 sentence) | Primary Recovery CTA | Secondary Disclosure ("View Technical Details") |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `3001` | `SmartAccountError` | Signer not authorized | The connected signer does not have permission to approve this action. | `Switch Signer` | `SmartAccountError #3001 — Signer is not authorized for this context rule.` |
| `4` | `SessionPolicy` | Action not permitted in this session | This contract method is outside the permissions granted to your active session. | `Approve with Main Key` | `SessionPolicy #4 — Contract method not permitted by active session policy.` |
| `1` | `SessionPolicy` | Session policy not installed | No session policy is currently active for this smart account rule. | `Enable Session Policy` | `SessionPolicy #1 — Session policy is not installed for this smart account rule.` |
| `4002` | `LatchSmartAccountError` | Unapproved flash-loan protocol | This callback came from a protocol that is not on your account's approved list. | `Manage Approved Protocols` | `LatchSmartAccountError #4002 — FlashLoanCallbackUnauthorized.` |
| `4007` | `LatchSmartAccountError` | Pause action restricted | Only the smart account itself can pause or unpause account operations. | `Sign as Account` | `LatchSmartAccountError #4007 — UnauthorizedPauseCaller.` |
| `4012` | `LatchSmartAccountError` | More recovery approvals needed | Fewer than the required number of recovery guardians have signed this request. | `Request More Signatures` | `LatchSmartAccountError #4012 — RecoveryThresholdNotMet.` |
| `4013` | `LatchSmartAccountError` | Unrecognized recovery guardian | One of the provided signatures is not from an authorized recovery signer. | `Verify Guardian List` | `LatchSmartAccountError #4013 — UnauthorizedRecoverySigner.` |

### Tier 4: Infrastructure / Network Degraded

| Error ID / Code | Contract / Source | User-Facing Title | Plain-English Explanation (1 sentence) | Primary Recovery CTA | Secondary Disclosure ("View Technical Details") |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tx_insufficient_fee` | Soroban RPC (`parseSorobanRpcError`) | Network fee too low | Current Stellar network congestion requires a higher transaction fee to process. | `Increase Fee & Retry` | `Soroban RPC — tx_insufficient_fee.` |
| `tx_bad_seq` | Soroban RPC (`parseSorobanRpcError`) | Account sequence out of sync | Another transaction updated your account sequence number before this one was submitted. | `Refresh & Retry` | `Soroban RPC — tx_bad_seq.` |
| `4000` | `LatchSmartAccountError` | Deployed contract not found | No satellite contract record was found at the requested index on this account. | `Refresh Contract List` | `LatchSmartAccountError #4000 — DeployedContractNotFound.` |
| `4001` | `LatchSmartAccountError` | Account contract limit reached | This account has reached the maximum number of deployable satellite contracts. | `Use Existing Contract` | `LatchSmartAccountError #4001 — MathOverflow (u32::MAX reached).` |
| `default` | Soroban RPC (`parseSorobanRpcError`) | Network request could not complete | The Soroban RPC node or relayer did not complete the transaction simulation or submission. | `Retry Transaction` | `Soroban RPC — Raw simulation/submission error payload.` |
