# Smart Account Upgrade UX Specification

> **Scope:** Client-side (web extension / mobile / dApp) UX for surfacing smart account updates and guiding users through self-authorized `upgrade(new_wasm_hash, operator)` without training users to blindly approve arbitrary code upgrades.
> **Aligned with:** [`docs/UPGRADE_PATH.md`](./UPGRADE_PATH.md) and [`docs/TODO.md`](./TODO.md).

---

## Core Design Principles

1. **Non-blocking notification:** Updates never interrupt urgent account actions (sending, signing, revoking signers).
2. **Self-custodial clarity:** Explicitly explain *why* the user's own signature is required—there is no admin key or upgrade proxy; only the account's own signers can authorize `upgrade()`.
3. **Bytecode transparency:** Always surface the exact `Current WASM Hash` vs `New Vetted WASM Hash` and verification provenance before requesting a signature.
4. **Unmistakable danger gate:** Unverified custom WASM hashes require an explicit, high-friction warning interstitial.

---

## 1. Smart Account Upgrade Banner & Up-to-Date State

### 1A. Update Available (Non-Blocking Pill)

Displayed in the account header / settings overview. Never modal or blocking.

```text
+-------------------------------------------------------------------+
|  Account: G...4X9Q          [ v1.0 -> v1.1 Available ]  (Review)  |
+-------------------------------------------------------------------+
```

- **Dismissible / Deferrable:** Users can ignore it and continue normal transactions.
- **Action:** Clicking `Review` opens the **Release Changelog & Hash Verification Drawer**.

### 1B. Up-to-Date State

Displayed in **Account Settings -> Smart Account Version**:

```text
+-------------------------------------------------------------------+
|  Smart Account Version: v1.1 (Up to Date)                         |
|  Live WASM Hash: 85f4e1d7...36fae18  [Verified]                   |
|  Last Checked: Just now                                           |
+-------------------------------------------------------------------+
```

---

## 2. Standard Vetted Upgrade Flow (Verification Drawer)

### Step 1: Release Changelog & Provenance

```text
+-------------------------------------------------------------------+
|  Upgrade Smart Account: v1.0 -> v1.1                         [X]  |
|-------------------------------------------------------------------|
|  [Audit Report: Passed]  [Reproducible Build: Verified]           |
|                                                                   |
|  What's New in v1.1:                                              |
|  • Security: Added UpgradeLock re-entrancy guard                  |
|  • Feature: Post-upgrade state migration verification hook        |
|  • Gas: Optimized context rule lookup                             |
|                                                                   |
|  What Stays the Same:                                             |
|  Your address, balances, signers, and policies remain intact.     |
|                                                                   |
|  Why Your Signature Is Required:                                  |
|  Hook-Hasp has no admin key or upgrade proxy. Only your own       |
|  signers can authorize changes to your account's core logic.      |
|                                                                   |
|                                        [ Cancel ]  [ Continue -> ]|
+-------------------------------------------------------------------+
```

### Step 2: Bytecode Hash Verification & Authorization

```text
+-------------------------------------------------------------------+
|  Verify Bytecode & Authorize Upgrade                         [X]  |
|-------------------------------------------------------------------|
|  Current WASM Hash          ->    New Vetted WASM Hash            |
|  85f4e1d7...36fae18               a1b2c3d4...9f8e7d6              |
|                                                                   |
|  [✓] Verified against Account Factory Registry & Reproducible     |
|      Build                                                        |
|                                                                   |
|  Contract Call: upgrade(new_wasm_hash, operator)                  |
|  Auth Required: Account Self-Authorization (require_auth)         |
|                                                                   |
|  > Advanced: Use Custom WASM Hash (Developers Only)               |
|                                                                   |
|                             [ <- Back ]  [ Sign & Upgrade ]       |
+-------------------------------------------------------------------+
```

---

## 3. Advanced Custom Hash Danger Gate

Expanding `Advanced: Use Custom WASM Hash` and entering an unvetted hash triggers an unmistakable danger interstitial before signing is permitted.

```text
+-------------------------------------------------------------------+
|  [!] DANGER: UNVERIFIED CUSTOM WASM HASH                     [X]  |
|-------------------------------------------------------------------|
|  The hash you entered is NOT in the Account Factory Registry and  |
|  has NOT been verified against a reproducible build.              |
|                                                                   |
|  Custom Hash: deadbeef...12345678                                 |
|                                                                   |
|  Risk: Upgrading to malicious or buggy bytecode can permanently   |
|  brick your account or drain all funds.                           |
|                                                                   |
|  [ ] I understand this bytecode is unverified and accept full     |
|      responsibility for any loss of funds or account access.      |
|                                                                   |
|  Type "UPGRADE" to unlock signing: [                ]             |
|                                                                   |
|                        [ Cancel ]  [ Sign Custom Upgrade ]      |
+-------------------------------------------------------------------+
```

- `Sign Custom Upgrade` remains disabled until both the checkbox is ticked and `"UPGRADE"` is typed.

---

## 4. Post-Upgrade States

### 4A. Success: Celebration & Receipt

```text
+-------------------------------------------------------------------+
|  [✓] Smart Account Upgraded to v1.1                          [X]  |
|-------------------------------------------------------------------|
|  Your account is now running the latest vetted bytecode.          |
|  Your address, balances, signers, and policies are unchanged.     |
|                                                                   |
|  Live WASM Hash: a1b2c3d4...9f8e7d6                               |
|  Transaction:    7f8e9a0b...4c5d6e7  (View on Explorer)           |
|                                                                   |
|                                                        [ Done ]   |
+-------------------------------------------------------------------+
```

### 4B. Failure: Post-Upgrade Validation Rollback

If `verify_state_migration(e)` or `UpgradeLock` rejects the upgrade on-chain, the entire Soroban transaction reverts atomically.

```text
+-------------------------------------------------------------------+
|  [!] Upgrade Failed — Account Unchanged                      [X]  |
|-------------------------------------------------------------------|
|  The upgrade transaction was safely rolled back on-chain because  |
|  post-upgrade state validation did not pass.                      |
|                                                                   |
|  • Your account remains on v1.0 (85f4e1d7...36fae18).             |
|  • No funds, signers, or policies were modified.                  |
|  • Reason: State migration check failed (Error: ...).             |
|                                                                   |
|                                       [ Close ]  [ Try Again ]    |
+-------------------------------------------------------------------+
```
