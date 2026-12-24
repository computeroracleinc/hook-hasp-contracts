# Multisig Co-Signing UX & Weighted Quorum Design

Design specification for the Latch Smart Account multisig co-signing experience, supporting both equal-weight M-of-N (`policies/threshold-policy/src/lib.rs`) and weighted-threshold (`policies/weighted-threshold-policy/src/lib.rs`) context rules.

---

## 1. Multisig Proposal List

### Sections & Grouping
Proposals are grouped into two primary tabs/sections to separate immediate user obligations from passive monitoring:

1. **Your Action Required** (default active view, badge count)
   - Proposals where the connected signer is in the rule's signer set, has not yet signed, and quorum has not been reached.
   - Sorted by urgency: expiring soonest (`<15 min remaining`) first, then newest.
2. **Waiting on Others**
   - Proposals the connected signer has already signed (or where their weight is not required because quorum is met / they are not in the active signer set).
3. **History / Expired**
   - Executed, rejected, or expired proposals.

### Expiring & Expired States
- **Expiring (`<15 min remaining`)**: Calm amber urgency pill (`Expires in 12m`) with a subtle left border accent—no flashing or alarmist red.
- **Expired**: Muted card state with a primary **"Clone & Re-propose"** action button that pre-fills a new proposal with the exact same target, calldata, and context rule.

### Empty States
- **No Action Required**: *"You're all caught up. No proposals need your signature right now."* + secondary link to **Waiting on Others** or **New Proposal**.
- **No Proposals at All**: *"No multisig proposals yet."* + primary **"Create Proposal"** CTA and **"Import Offline Proposal (JSON)"** trigger.

---

## 2. Proposal Detail View & Segmented Quorum Bar

### Weighted Quorum Visualizer (Segmented Quorum Bar)
A horizontal progress bar representing total possible weight (or total signers `N` in equal-weight mode):

- **Signed Segments**: Each signed member renders as a distinct, color-coded segment proportional to `signer_weight / total_weight` (or `1 / N` for `threshold-policy`), with a tooltip showing `Alias — Weight: 75 (Signed 2m ago)`.
- **Threshold Marker**: A crisp vertical marker line at `threshold / total_weight` labeled `Quorum: 150` (or `2 of 3`).
- **Hover / Preview State**: When the current user has not signed, hovering the bar or the **Sign Proposal** button previews their contribution as a striped/ghost segment:
  - Example: `"+Your Weight (75) -> Reaches Quorum!"` (green preview) or `"+Your Weight (50) -> 25 more needed"` (neutral preview).

### Scenario Layouts
| Scenario | Mode | Bar Representation |
| :--- | :--- | :--- |
| **2-of-3** | `threshold-policy` | 3 equal segments (33.3% each); vertical threshold line at 66.7% (`2 of 3`). |
| **5-of-9** | `threshold-policy` | 9 equal segments (11.1% each); vertical threshold line at 55.6% (`5 of 9`). |
| **Asymmetric Weighted** (`100 / 75 / 75 / 50 -> 150`) | `weighted-threshold-policy` | Total = 300. Segments sized 33.3%, 25%, 25%, 16.7%; vertical threshold line at 50% (`150 / 300`). |

---

## 3. Signer Identity Badges

Each signer in the proposal's context rule is rendered as a compact row/badge containing:
- **Deterministic Identicon / Avatar**: Generated from the signer's public key / credential ID.
- **Friendly Alias**: User-defined label (e.g., `CEO · Alice`, `CTO · Bob`), falling back to truncated address/key ID.
- **Key-Type Icon**: Distinct icon for **Passkey** (WebAuthn), **Hardware** (Ledger/Trezor), **Freighter**, or **EVM** (secp256k1).
- **Weight Badge**: Pill showing `Weight: 100` (omitted or shown as `1` in equal-weight M-of-N mode).
- **Status Indicator**:
  - `Signed 2m ago` (green check)
  - `Awaiting Signature` (neutral clock)
  - `Not Required` (muted, shown once quorum is already met)

---

## 4. Shareable Co-Sign Invite UX & Offline JSON

### 1-Click "Share Co-Sign Link" Popover
Clicking **Share Co-Sign Link** opens a compact popover with:
1. **Copyable URL**: Deep link to the proposal detail view (`/proposals/<id>?account=<address>`).
2. **QR Code**: Scannable QR encoding the same URL for mobile/hardware wallet co-signers.
3. **Slack / Telegram Summary Snippet** (1-click copy):
   ```text
   [Latch Multisig] Action Required: Transfer 5,000 USDC
   Quorum: 100 / 150 (Awaiting 50+ weight)
   Expires in: 14m
   Co-sign: https://app.latch.example/proposals/prop_123
   ```

### Offline JSON Export / Import
- **Export**: **"Export Proposal (JSON)"** button in the detail view downloads the unsigned/partially-signed proposal payload and collected signatures for air-gapped signing.
- **Import**: **"Import Offline Proposal (JSON)"** trigger in the proposal list header (and empty state) accepts a `.json` file to merge offline signatures or inspect a proposal locally.
