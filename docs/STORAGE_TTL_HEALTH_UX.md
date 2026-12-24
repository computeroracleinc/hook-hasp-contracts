# Storage TTL Health, Archival Risk Indicators & One-Click Rent Renewal UX

This specification defines the user-facing **Storage Health & TTL Renewal UX** for Hook-Hasp (Latch) Smart Accounts. It translates Stellar Soroban's state archival and Time-To-Live (TTL) mechanics into calm, human-readable guidance with 1-click batch rent renewal and a guided 2-step restoration flow.

It pairs directly with the operator recovery runbook in [`ARCHIVE_RESTORATION.md`](ARCHIVE_RESTORATION.md) and the protocol singleton keep-alive configuration in [`deployments/ttl-targets.json`](../deployments/ttl-targets.json) and [`scripts/keepalive_singletons.sh`](../scripts/keepalive_singletons.sh).

---

## 1. Motivation, Mental Model & Copywriting Guardrails

### 1.1 Bridging the Mental Model Gap (Ethereum / Solana vs. Stellar Soroban)
Users arriving from Ethereum (perpetual state after deployment) or Solana (upfront rent-exemption lamport deposits) often assume that an "expired" or "archived" contract entry means their smart account has been destroyed or their assets are lost.

On Stellar Soroban, state storage operates on **Time-To-Live (TTL)** rent measured in ledgers (`~5 seconds` per ledger):
- **Active State:** The entry's `liveUntilLedgerSeq` is greater than or equal to the current ledger height. Reads and writes succeed normally.
- **Archived State (Evicted from Hot Ledger):** When a persistent entry, contract instance, or WASM executable passes its `liveUntilLedgerSeq` without renewal, Soroban moves it out of active ledger memory into the **archive**. It is **not** deleted—any account can restore it back to active storage via `Operation::RestoreFootprint` (`docs/ARCHIVE_RESTORATION.md` Section 1.1 & Section 6).
- **Temporary Storage:** Used only for ephemeral values (e.g., short-lived nonces or auth tokens). In Latch contracts, funds, signers, context rules, attached policies, timelocks, vesting schedules, and satellite contract records are never stored in `Temporary` storage—they live in `Contract Instance`, `Contract Code`, and `Persistent Storage`.

### 1.2 Canonical Reassurance Copy
Whenever an entry approaches archival, is archived, or triggers a `MissingValue` / `EntryArchived` RPC error, the UI **must** display this exact reassurance copy:

> **"Archived contracts remain permanently safe on Stellar and can be restored anytime for a small fee."**

### 1.3 Terminology Guardrails (Approved vs. Forbidden Copy)

| Concept | Approved UI Copy | Forbidden Alarming Copy | Soroban / Latch Technical Mapping (`ARCHIVE_RESTORATION.md` §1.2) |
|---|---|---|---|
| **State Expiration** | `Needs Renewal` / `Archived • Safe to Restore` | `"Account Deleting"`, `"Contract Deleted"`, `"Expired Permanently"`, `"Purged"` | `liveUntilLedgerSeq < currentLedger` or archived in `getLedgerEntries` |
| **Account Balance & Assets** | `Assets remain safe on Stellar` | `"Funds At Risk"`, `"Assets Will Be Lost"`, `"Liquidated"` | Native/SAC balances and contract data remain intact across archival |
| **Contract Instance** | `Account Core Instance` | `"Wallet Binary"` | `LedgerKey::ContractData` with `ScVal::LedgerKeyContractInstance` (`Persistent` durability) |
| **Contract Executable** | `Contract Code (WASM)` | `"Destroyed Code"` | `LedgerKey::ContractCode` referencing the SHA-256 WASM hash |
| **Persistent Entries** | `Account Rules & Policy Data` | `"Permanent Loss"` | `LedgerKey::ContractData` (`Persistent` durability), e.g. `DeployedContract(index)`, `Owner`, `UnlockLedger`, `Schedule` |
| **Temporary Entries** | `Ephemeral Session Cache` | `"Temporary Wallet"` | `Temporary` durability entries (if any); recreated automatically when needed |
| **Restoration Operation** | `Restore from Archive` | `"Emergency Wipe / Recreate"` | `Operation::RestoreFootprint` (`docs/ARCHIVE_RESTORATION.md` §4) |

---

## 2. Four-State Storage Health Model & Account Settings Summary Pill

### 2.1 Ledger-to-Time Thresholds
Using Stellar's ~5-second average ledger close time:

- `SECONDS_PER_LEDGER = 5`
- `LEDGERS_PER_HOUR = 720` (`3,600 / 5`)
- `LEDGERS_PER_DAY = 17,280` (`86,400 / 5`)
- `SINGLETON_KEEPALIVE_LEDGERS = 518,400` (`30 days`, matching `STELLAR_LEDGERS_TO_EXTEND` in `scripts/keepalive_singletons.sh`)
- `MIN_POST_RESTORE_LEDGERS = 500,000` (`~28.9 days`, matching the operational floor in `docs/ARCHIVE_RESTORATION.md` §5.2 & §7)
- `DEFAULT_RENEWAL_DAYS = 180` (`3,110,400` ledgers, clamped to `maxEntryTtl - 1` = `3,110,399` ledgers)

The 4 storage health states form a contiguous partition of `remainingLedgers = liveUntilLedgerSeq - currentLedger`:

| State | Ledger Condition | Days Equivalent | Summary Pill Text (Account Settings) | Visual Token & Icon (WCAG 2.1 AA >= 4.5:1) |
|---|---|---|---|---|
| **Healthy** | `isArchived === false` and `remainingLedgers > 518,400` | `> 30 days` | `Healthy • Active for {N} days` *(e.g. `Healthy • Active for 142 days`)* | Bg `#ECFDF5` / Text `#065F46` / Border `#A7F3D0` · Solid check-shield icon |
| **Expiring Soon** | `isArchived === false` and `120,960 < remainingLedgers <= 518,400` | `8–30 days` | `Renewal Recommended • {N} days left` *(e.g. `Renewal Recommended • 18 days left`)* | Bg `#FFFBEB` / Text `#92400E` / Border `#FDE68A` · Clock-refresh icon |
| **Critical** | `isArchived === false` and `0 <= remainingLedgers <= 120,960` | `<= 7 days` | `Action Needed • {N} days left` *(e.g. `Action Needed • 4 days left`, or `Action Needed • < 1 day left` when `< 17,280` ledgers)* | Bg `#FFF7ED` / Text `#9A3412` / Border `#FED7AA` · Amber-terracotta bell/wrench icon (never alarming red `#DC2626`) |
| **Archived** | `isArchived === true` or omitted live TTL in `getLedgerEntries` or `liveUntilLedgerSeq < currentLedger` | `Archived` | `Archived • Safe to Restore` | Bg `#EFF6FF` / Text `#1E40AF` / Border `#BFDBFE` · Calm archive-box / restore icon |

> [!NOTE]
> The **Critical** state intentionally uses warm amber/terracotta (`#9A3412` on `#FFF7ED`) and **Archived** uses calm slate-blue (`#1E40AF` on `#EFF6FF`) rather than error-red. Red is reserved strictly for failed/rejected user actions, reinforcing that archived state is safe and recoverable.

### 2.2 Account Settings Header Summary Pill Wireframe

```text
+------------------------------------------------------------------------------+
| Account Settings                                                             |
| Smart Account: CABC...XYZ9                                                   |
|                                                                              |
| Storage Health:  [ (✓) Healthy • Active for 142 days   ⓘ ]                   |
|                  [ (↻) Renewal Recommended • 18 days left ⓘ ]                |
|                  [ (!) Action Needed • 4 days left      ⓘ ]                  |
|                  [ (⌧) Archived • Safe to Restore       ⓘ ]                  |
+------------------------------------------------------------------------------+
```

- **Aggregation Rule:** The Summary Pill reflects the worst health state among the account's **user-owned** entries (`Account Core` instance + `Satellite Contracts` + user-scoped persistent policy/rule keys).
- **ARIA Semantics:** `role="status"` with `aria-live="polite"`, plus an interactive info button (`aria-describedby` / `aria-expanded`) that opens the breakdown drawer or displays the raw ledger tooltip.

### 2.3 Protocol-Maintained Singleton Awareness (`deployments/ttl-targets.json`)
`deployments/ttl-targets.json` tracks **13 shared singleton `contract_ids`** and **14 shared `wasm_hashes`** (verifiers, policies, factory, fee forwarder, smart account WASM, and templates). These are automatically extended weekly to `518,400` ledgers (~30 days) by `.github/workflows/singleton-ttl-keepalive.yml` via `scripts/keepalive_singletons.sh`.

Because `518,400` ledgers sits right at the 30-day boundary:
1. Shared entries listed in `deployments/ttl-targets.json` carry a **`Protocol-Maintained`** badge in the breakdown list.
2. When a protocol singleton is in **Healthy** or **Expiring Soon** (`> 7 days` left, expected between weekly cron runs), it does **not** downgrade the user's Summary Pill from `Healthy` to `Renewal Recommended`, and it is **unchecked by default** in the user's renewal batch (avoiding charging the user rent for shared singletons).
3. If a protocol singleton ever drops into **Critical** (`<= 7 days`) or **Archived** (for example, if the cron job failed or on a custom private network), it **escalates** the Summary Pill and is **automatically included** in the user's 1-click renewal or 2-step restoration batch so the user is never blocked from transacting.

---

## 3. Human-Time Translation & Progressive Disclosure

### 3.1 Calculation Rules
Given `currentLedger` (from RPC `getLatestLedger` / `getLedgerEntries.latestLedger`) and `liveUntilLedgerSeq`:
1. `remainingLedgers = Math.max(0, liveUntilLedgerSeq - currentLedger)`
2. `estimatedSeconds = remainingLedgers * 5`
3. `remainingHours = Math.floor(estimatedSeconds / 3600)`
4. `remainingDays = Math.floor(remainingLedgers / 17_280)`
5. `estimatedExpirationIso = new Date(referenceTimeMs + estimatedSeconds * 1000).toISOString()`

Display formatting:
- `>= 17,280` ledgers (`>= 1` day): `{remainingDays} days` (singular `1 day` when `remainingDays === 1`), plus estimated calendar date (`Jun 08, 2027`).
- `1` to `17,279` ledgers (`< 1` day): `< 1 day` (`~{remainingHours} hours` when `>= 1` hour, or `< 1 hour` when `< 720` ledgers).
- Archived: `Archived` (no scary negative countdown).

### 3.2 Hover Tooltip / Expandable Details Spec
Hovering or focusing (`Tab` / `Enter` / tap) any entry's time badge or info trigger reveals the raw Soroban ledger metrics:

```text
+---------------------------------------------------------------+
| Raw Soroban TTL Details                                       |
|---------------------------------------------------------------|
| Status:            Active (Renewal Recommended)               |
| Live until ledger: #54,812,480                                |
| Current ledger:    #54,501,440                                |
| Remaining:         +311,040 ledgers (@ ~5s/ledger)            |
| Est. Date (UTC):   2027-01-04 14:20 UTC                       |
| Durability:        Persistent (ContractInstance)              |
| Contract ID:       CAETENVJ67XXUMQQCKSU774S62TD6C4LDOYGJ...   |
+---------------------------------------------------------------+
```

---

## 4. Account Settings Grouped Breakdown List & Single Primary CTA

### 4.1 Three-Group Architecture
All TTL-tracked dependencies of a `LatchSmartAccount` are grouped into three collapsible sections:

1. **Account Core**
   - `LatchSmartAccount` Instance (`LedgerKey::ContractData`, `ScVal::LedgerKeyContractInstance`, includes `DeployedContractCount` and `ContextRule` metadata)
   - `LatchSmartAccount` WASM Code (`LedgerKey::ContractCode`, hash `85f4e1d77f4f9efab5e8b3effb6d10719951d2355337ba459bc9593fb36fae18`)
   - Installed Signer Verifiers (`ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier`) — marked `Protocol-Maintained` when present in `deployments/ttl-targets.json`
2. **Attached Policies**
   - Active Policy Contracts (`session-policy`, `spending-limit-policy`, `multi-token-spending-limit-policy`, `threshold-policy`, `weighted-threshold-policy`, `parameter-scoped-policy`, `recipient-allowlist-policy`)
   - Per-account Persistent Policy Entries (`LedgerKey::ContractData` with `Persistent` durability for session allowlists, rolling spend windows, and custom thresholds)
3. **Satellite Contracts**
   - Smart Account Satellite Registry Keys: `LatchSmartAccountStorageKey::DeployedContract(0..N-1)` (`LedgerKey::ContractData` on the smart account, matching `scripts/inspect-account.mjs` and `docs/ARCHIVE_RESTORATION.md` §3.2)
   - Deployed Satellite Instances & WASM Code (e.g., `timelock-vault`, `vesting-schedule`)
   - Satellite Persistent Data Keys (`docs/ARCHIVE_RESTORATION.md` §3.2):
     - `timelock-vault`: `Symbol("Owner")`, `Symbol("UnlockLedger")`
     - `vesting-schedule`: `Symbol("Schedule")`

### 4.2 Breakdown List & Primary CTA Wireframe

```text
+------------------------------------------------------------------------------+
| Storage Health & Rent Renewal                                                |
| [ (!) Action Needed • 4 days left ]                                          |
|                                                                              |
| Stellar stores contract state using periodic ledger rent.                    |
| Archived contracts remain permanently safe on Stellar and can be restored    |
| anytime for a small fee.                                                     |
|                                                                              |
| v Account Core (3 entries)                                  Healthy: 142d    |
|   ├─ Smart Account Instance (CABC...XYZ9)      Active • 142 days   [Ledger]  |
|   ├─ Smart Account WASM (85f4e1d7...) [Proto]  Active • 26 days    [Ledger]  |
|   └─ WebAuthn Verifier (C... [Proto])          Active • 26 days    [Ledger]  |
|                                                                              |
| v Attached Policies (2 entries)                        Action Needed: 4d     |
|   ├─ Session Policy Rule #1 (Persistent)       Action Needed • 4d  [Ledger]  |
|   └─ Spending Limit State (Persistent)         Active • 19 days    [Ledger]  |
|                                                                              |
| v Satellite Contracts (3 entries)                      Renewal Rec.: 18d     |
|   ├─ Registry: DeployedContract(0)             Renewal Rec. • 18d  [Ledger]  |
|   ├─ Timelock Vault Instance (CTIM...8899)     Renewal Rec. • 18d  [Ledger]  |
|   └─ Timelock Owner & UnlockLedger             Renewal Rec. • 18d  [Ledger]  |
|                                                                              |
|------------------------------------------------------------------------------|
| Est. Renewal Cost (+180 Days): ~0.42 XLM (~$0.05 USDC)                       |
| [ Extend All (+180 Days) • ~0.42 XLM (~$0.05 USDC) ]   (Primary CTA)         |
+------------------------------------------------------------------------------+
```

- **When all required entries are Active:** Primary CTA label is `Extend All (+180 Days) • ~{xlm} XLM (~${usdc} USDC)`.
- **When >= 1 required entry is Archived:** Primary CTA switches to `Restore & Extend All (+180 Days) • ~{xlm} XLM (~${usdc} USDC)` and launches the 2-step `RestoreArchivedStateModal`.
- **Single Primary CTA Rule:** No per-row "Renew" buttons cluttering the list; checkboxes or an optional "Advanced selection" toggle appear only inside the modal if the user wishes to inspect individual entries.

---

## 5. Modal 1: 1-Click Batch Rent Renewal Modal (`ExtendStorageTtlModal`)

### 5.1 Protocol Mechanics
1. **Target Selection:** Collect all **active** (`!isArchived`) entries in scope (all user-owned entries + any critical/archived shared singletons; optionally all entries if the user toggles "Include Protocol-Maintained Singletons").
2. **TTL Clamping:** Soroban rejects `Operation::ExtendFootprintTtl` if `extendTo` exceeds `networkConfig.maxEntryTtl - 1` (`EXTEND_FOOTPRINT_TTL_MALFORMED`). Therefore:
   `extendTo = Math.min(requestedDays * 17_280, maxEntryTtl - 1)`
   For the default `+180 Days` on standard Soroban networks (`maxEntryTtl = 3,110,400`), `extendTo = 3,110,399` ledgers (`~179.9999` days).
3. **Footprint Construction:**
   - Place all active `LedgerKey`s into `SorobanTransactionData.resources.footprint.readOnly`.
   - Leave `resources.footprint.readWrite` empty (`[]`).
   - **Never** include archived entries in `ExtendFootprintTtl`; route archived entries through the 2-step restoration modal instead.
4. **Footprint Chunking:** If an account has many satellite contracts exceeding network `maxReadLedgerEntries` (e.g., `> 40` keys), split keys deterministically into sequential batches (`Batch 1 of K`) prioritizing `Critical` and `Expiring Soon` entries first.
5. **Dual Fee Payment Support (XLM or Gasless USDC):**
   - **Pay with XLM:** Standard smart account or owner-sponsored `ExtendFootprintTtl` transaction simulated via `simulateTransaction` to populate exact `resourceFee` and `minResourceFee`.
   - **Pay with USDC (Gasless via `fee-forwarder`):** Users holding no XLM can pay the equivalent USDC rent fee through Latch's permissioned `fee-forwarder` (`fee-forwarder/src/lib.rs`), signing a single authorization tree covering the fee-token `approve` and the renewal execution.

### 5.2 Modal Wireframe & Flow

```text
+----------------------------------------------------------------------+
| Extend Storage Rent (+180 Days)                                  [X] |
|----------------------------------------------------------------------|
| Renewing 5 active entries across Account Core, Policies, and         |
| Satellite Contracts for +180 days (~3,110,399 ledgers).              |
|                                                                      |
| Summary of Included Entries:                                         |
|  • Account Core (1)       -> New expiry: ~Jun 15, 2027               |
|  • Attached Policies (2)  -> New expiry: ~Jun 15, 2027               |
|  • Satellite Contracts (2)-> New expiry: ~Jun 15, 2027               |
|                                                                      |
| Pay Rent With:  (o) 0.42 XLM (Native)   ( ) $0.05 USDC (Gasless)     |
|                                                                      |
| [ Cancel ]            [ Confirm & Extend (+180 Days) • ~0.42 XLM ]   |
+----------------------------------------------------------------------+
```

```mermaid
sequenceDiagram
    participant User
    participant Modal as ExtendStorageTtlModal
    participant RPC as Soroban RPC
    participant Chain as Stellar Network

    User->>Modal: Click "Extend All (+180 Days)"
    Modal->>Modal: Filter active keys & clamp extendTo (<= maxEntryTtl - 1)
    Modal->>RPC: simulateTransaction(ExtendFootprintTtl, readOnly=[keys])
    RPC-->>Modal: Exact resourceFee (stroops) -> convert to XLM & USDC
    Modal-->>User: Display exact cost & XLM/USDC selector
    User->>Modal: Click "Confirm & Extend (+180 Days)"
    User->>Modal: Sign transaction (Passkey / Signer / FeeForwarder)
    Modal->>Chain: sendTransaction(signedExtendTx)
    Chain-->>Modal: Confirmed (updated liveUntilLedgerSeq)
    Modal->>RPC: getLedgerEntries(keys)
    RPC-->>Modal: Refresh Summary Pill -> Healthy
```

---

## 6. Modal 2: 2-Step "Restore Archived Entry" Flow (`RestoreArchivedStateModal`)

This modal directly mirrors the diagnostic, footprint construction, restoration, post-restoration TTL extension, and verification steps in [`docs/ARCHIVE_RESTORATION.md`](ARCHIVE_RESTORATION.md) Sections 2–7.

### 6.1 Trigger Conditions
1. **Proactive:** User clicks `Restore & Extend All (+180 Days)` from Account Settings when any required entry is in the `Archived` state.
2. **Reactive:** A contract simulation or transaction fails with `Error(Storage, MissingValue)`, `EntryArchived`, or `HostStorageError` (detected by `client/src/error-parser.ts`). The dApp intercepts the error calmly without showing a raw stack trace and opens `RestoreArchivedStateModal` pre-populated with the affected keys.

### 6.2 Two-Step Execution Architecture

```mermaid
flowchart TD
    A["Trigger: Archived Entry Detected or MissingValue RPC Error"] --> B["Reassure User: Archived contracts remain permanently safe on Stellar"]
    B --> C["Step 1: Operation::RestoreFootprint"]
    C --> D["Footprint readWrite = ONLY archived LedgerKeys (Instance, Code, Persistent)"]
    D --> E["Simulate & Sign (Permissionless: any funded account or relayer can fund)"]
    E --> F["Submit Step 1 & Confirm"]
    F --> G["Step 2: Operation::ExtendFootprintTtl (+180 Days)"]
    G --> H["Extend restored entries (>= 500,000 ledgers) + expiring active entries"]
    H --> I["Verify via getLedgerEntries: All entries Active + Simulation passes"]
    I --> J["Resume original action or return to Healthy Account Settings"]
```

#### Step 1: Restore from Archive (`Operation::RestoreFootprint`)
- **Footprint Rule (`ARCHIVE_RESTORATION.md` §3 & §6):**
  - `resources.footprint.readWrite`: **Strictly only archived** `LedgerKey`s (`ContractData` instance, `ContractCode` WASM hash, and archived `Persistent` keys such as `DeployedContract(index)`, `Owner`, `UnlockLedger`, or `Schedule`).
  - `resources.footprint.readOnly`: Empty (`[]`).
  - **Guard:** Never include already-active keys in `RestoreFootprint` (`readWrite`), which causes `txINTERNAL_ERROR` / invalid footprint failures (`ARCHIVE_RESTORATION.md` §6).
- **Permissionless Sponsorship (`ARCHIVE_RESTORATION.md` §6):**
  - `RestoreFootprint` is a network-level operation requiring **no smart account signer authorization**—any funded account (user's EOA, relayer, or sponsor) can sign and pay the restoration rent fee.

#### Step 2: Extend Active Window (`Operation::ExtendFootprintTtl` / `bump_ttl()`)
- **Why Step 2 Is Mandatory (`ARCHIVE_RESTORATION.md` §5):**
  - Newly restored entries wake up with only the network's minimum live TTL window (typically 1–16 ledgers) and will **immediately re-archive** unless extended.
- **Target Window:**
  - Extend all newly restored entries (plus any `Critical` or `Expiring Soon` active entries) using `Operation::ExtendFootprintTtl` with `extendTo = clampExtendToLedgers(180)` (`3,110,399` ledgers, well above the `500,000`-ledger minimum operational floor in `ARCHIVE_RESTORATION.md` §7).
  - For template contracts with permissionless keep-alive helpers (`timelock-vault::bump_ttl()`), the UI may alternatively batch or invoke `bump_ttl()` when extending only that vault's `Owner` and `UnlockLedger` persistent entries.
- **Post-Restoration Verification (`ARCHIVE_RESTORATION.md` §7):**
  - Re-query `getLedgerEntries` to verify every entry now reports `Active` status with the extended `liveUntilLedgerSeq`.
  - If triggered reactively from a failed dApp transaction, offer a 1-click **"Retry Original Transaction"** button once simulation succeeds.

### 6.3 Two-Step Modal Wireframe

```text
+----------------------------------------------------------------------+
| Restore Archived Storage                                         [X] |
|----------------------------------------------------------------------|
| [i] Archived contracts remain permanently safe on Stellar and can    |
|     be restored anytime for a small fee.                             |
|                                                                      |
| Step (1) Restore from Archive  ----->  Step (2) Extend +180 Days     |
|                                                                      |
| Entries to Restore (Archived):                                       |
|  • Timelock Vault Instance (CTIM...8899)         [Archived]          |
|  • Timelock Persistent Keys (Owner, UnlockLedger)[Archived]          |
|                                                                      |
| Step 1 Cost (RestoreFootprint): ~0.18 XLM (~$0.02 USDC)              |
| Step 2 Cost (Extend +180 Days): ~0.24 XLM (~$0.03 USDC)              |
| Note: Any funded Stellar account can pay Step 1 restoration rent.    |
|                                                                      |
| [ Cancel ]            [ Step 1: Restore Archived Entries (~0.18 XLM) ]|
+----------------------------------------------------------------------+
```

After Step 1 confirms, the progress stepper advances without closing the modal:

```text
+----------------------------------------------------------------------+
| Restore Archived Storage                                         [X] |
|----------------------------------------------------------------------|
| [✓] Step 1 Complete — Entries restored to active ledger memory       |
| [>] Step 2: Extend Active Window (+180 Days)                         |
|                                                                      |
| Restored entries wake with a short grace window (~1-16 ledgers).     |
| Extend now for 180 days so your contracts stay active smoothly.      |
|                                                                      |
| [ Skip for now ]      [ Step 2: Extend Active Window (+180 Days) ]   |
+----------------------------------------------------------------------+
```

---

## 7. Accessibility & Acceptance Criteria Traceability Matrix

### 7.1 Accessibility Requirements
- **Keyboard & Touch Support:** Raw ledger tooltips open on hover, keyboard focus (`Tab`), and click/tap (`Enter`/`Space`), and dismiss cleanly on `Escape`.
- **Screen Readers:** Status pills announce changes politely (`aria-live="polite"`); modal steppers announce `Step 1 of 2` and `Step 2 of 2` with `aria-current="step"`.
- **Color Independence:** Every state combines distinct background/foreground hues (`>= 4.5:1` contrast) with a unique icon and explicit status word (`Healthy`, `Renewal Recommended`, `Action Needed`, `Archived`).

### 7.2 Acceptance Criteria & Reference Cross-Check

| Issue #281 Criterion | Design & SDK Implementation | Cross-Checked Reference |
|---|---|---|
| Storage Health Summary Pill with exact 4 states | `Healthy • Active for 142 days`, `Renewal Recommended • 18 days left`, `Action Needed • 4 days left`, `Archived • Safe to Restore` in §2 & `sdk/src/storage-ttl.ts` | Thresholds aligned to `scripts/keepalive_singletons.sh` (`518,400` ledgers) & `docs/ARCHIVE_RESTORATION.md` §7 (`500,000` ledgers) |
| Calm reassurance, zero alarming "Deleting" copy | Exact reassurance sentence in §1.2; forbidden-copy guardrail table in §1.3; `client/src/error-parser.ts` | `docs/ARCHIVE_RESTORATION.md` §1.1 & §6 |
| Grouped breakdown (`Account Core`, `Attached Policies`, `Satellite Contracts`) + single primary CTA | §4 breakdown & `Extend All (+180 Days)` CTA with XLM/USDC cost; `buildAccountStorageHealthReport` | `deployments/ttl-targets.json` (13 contract IDs, 14 WASM hashes) & `docs/ARCHIVE_RESTORATION.md` §3.2 |
| Human-readable dates/days + raw ledger details | §3 `ledgersToHumanTtl` (`5s/ledger`, `17,280/day`) + hover/focus raw ledger details | `docs/ARCHIVE_RESTORATION.md` §1.1 |
| 1-click batch renewal & 2-step restoration modals | §5 `ExtendStorageTtlModal` (`ExtendFootprintTtl`) & §6 `RestoreArchivedStateModal` (`RestoreFootprint` -> `ExtendFootprintTtl`), plus `sdk/src/storage-ttl.ts` | `docs/ARCHIVE_RESTORATION.md` §2–§7 |
