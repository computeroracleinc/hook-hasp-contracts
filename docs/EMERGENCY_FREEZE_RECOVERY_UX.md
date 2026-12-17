# Crisis-Mode Emergency Freeze & Guardian Recovery UX

This document defines the user-facing UX flows, copy, and contract mappings for **Emergency Freeze** (`Pausable`) and **Guardian Fallback Recovery** (`RecoveryConfig`) in Latch Studio. It is designed for high-stress incidents (stolen laptop, compromised key, lost phone) where clarity, plain language, and accidental-click prevention are critical.

---

## 1. Peace-Time Setup: "Safety Net" Card

Displayed on the Account Security dashboard during normal operation.

- **Summary Header:** Shows active protection at a glance:
  - **Guardians:** e.g. `2 of 3 guardians required` (`RecoveryConfig.threshold` of `recovery_signers.len()`)
  - **Inactivity Delay:** e.g. `14 days` (`DEFAULT_RECOVERY_INACTIVITY_DELAY_LEDGERS` = `241,920` ledgers at `DAY_IN_LEDGERS` = `17,280`)
  - **Status Badge:** `Protected` (green) or `Not Configured` (amber, with `Set Up Safety Net` CTA)
- **Test Guardian Readiness Checklist:**
  - [ ] Each guardian has confirmed access to their signing device
  - [ ] Threshold (`M of N`) is reachable even if one guardian is unavailable
  - [ ] Inactivity delay (`14 days`) matches your recovery expectations
  - [ ] Recovery drill simulated (dry-run signature check)

---

## 2. Active Emergency Freeze Modal

Triggered from a persistent `Emergency Freeze` action in Account Security or the top-level incident menu.

- **Visual Treatment:** Single-purpose, red-accented modal with no secondary distractions or unrelated settings.
- **Plain-Language Copy:**
  - **Title:** `Freeze This Account Immediately`
  - **Body:** *"Immediately blocks all outgoing transfers, session keys, and policy updates until you unfreeze."*
  - **Reassurance:** *"Your funds remain safe in your account. Nothing is lost or moved."*
- **Deliberate Confirmation (Accidental-Click Prevention):**
  - **Hold-to-Freeze** button (`Hold for 2 seconds to Freeze Account`) or typed confirmation (`FREEZE`), paired with a single-click `Cancel` escape hatch.
  - Invokes `pause()` on `latch-smart-account` (`Pausable`).

---

## 3. Frozen Account Global State & Unfreeze Flow

When `paused() == true` on `latch-smart-account`:

- **Global Locked Header Banner:** Displayed across the entire Studio:
  - *"Account Frozen — All outgoing transfers, session keys, and policy updates are blocked."*
  - Prominent **`Unfreeze Account`** CTA on the right.
- **Disabled Spend Actions:** All transfer, swap, session-key, and policy-edit buttons are visibly disabled with tooltip: *"Unfreeze account to resume."*
- **Unfreeze Flow:**
  - Clicking **`Unfreeze Account`** opens a focused confirmation modal:
    - **Title:** `Unfreeze Account`
    - **Body:** *"Only unfreeze once you have secured your device or rotated compromised keys."*
    - **Deliberate Action:** Hold-to-Unfreeze (`Hold for 2 seconds to Unfreeze`) -> invokes `unpause()` on `latch-smart-account`.

---

## 4. Guardian Recovery Portal (Lost Device Flow)

A standalone, step-by-step wizard for guardians who **do not** own the lost device:

1. **Step 1 — Enter Account Address:**
   - Input field for the smart account address (`C...`), with automatic validation and human-readable account summary.
2. **Step 2 — Check Inactivity Countdown:**
   - Reads `LastActiveLedger` and `RecoveryConfig.inactivity_delay_ledgers`.
   - Displays either a live countdown (`Eligible in X days, Y hours`) or an **`Eligible Now`** green badge when the inactivity delay has elapsed.
   - *(Note: If the account state is archived on-chain, surface a clear prompt to restore state first per [ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md).)*
3. **Step 3 — Collect M-of-N Guardian Signatures:**
   - Shows progress (`1 of 2 guardian signatures collected`) with a shareable signing link/QR for remaining guardians.
   - Prevents duplicate or unauthorized signers (`UnauthorizedRecoverySigner`, `DuplicateRecoverySigner`).
4. **Step 4 — Install New Owner Passkey / Key:**
   - Prompts for the new owner passkey or hardware key, displays a plain-language summary of the replacement, and submits the recovery transaction (`AccountRecovered`).

---

## 5. Contract & Error Mapping

| UX State / Action | Contract Primitive (`latch-smart-account/src/lib.rs`) | Plain-Language Error Guidance |
|---|---|---|
| Freeze / Unfreeze | `Pausable` (`pause` / `unpause`) | *"Only the account itself can freeze or unfreeze."* (`UnauthorizedPauseCaller`) |
| Safety Net Config | `RecoveryConfig` (`threshold`, `inactivity_delay_ledgers`) | *"Please check your guardian list and threshold."* (`InvalidRecoveryConfig`) |
| Inactivity Check | `LastActiveLedger` + `inactivity_delay_ledgers` | *"Recovery is not eligible yet. Please wait for the inactivity timer."* (`InactivityDelayNotMet`) |
| Guardian Signing | `recovery_signers`, `RecoveryNonce` | *"More guardian signatures are needed."* (`RecoveryThresholdNotMet`) |
