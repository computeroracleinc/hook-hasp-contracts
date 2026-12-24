# Timelock Signer Rotation Alerts & Cancellation UX

UI/UX specification for `latch-smart-account` timelock signer rotation (`SignerProposal`) and delay reduction (`PendingTimelockDelay`) alerts, timeline cards, and emergency cancellation flow.

---

## 1. Persistent Top Security Banner

Displayed across all views whenever any `SignerProposal` is in `ProposalStatus::Pending` or a `PendingTimelockDelay` exists.

- **Copy (Signer Rotation):**
  `Pending Signer Change: New key scheduled to gain access in 23h 14m — [Review & Cancel]`
- **Copy (Delay Reduction):**
  `Security Alert: Timelock delay reduction proposed (48h → 6h), executable in 23h 14m — [Review & Cancel]`
- **Legitimate Planned vs. Urgent Security-Alert Styling:**
  - **Planned Rotation** (initiated by current active session/device, within expected schedule): Amber/gold info-warning banner with dismissible secondary badge, still retaining `[Review & Cancel]`.
  - **Urgent Security Alert** (unknown/external `proposer`, unexpected `SignerAction::Add`, or any `PendingTimelockDelay` shortening): High-contrast crimson/red sticky banner (`role="alert"`, `aria-live="assertive"`), non-dismissible until executed or cancelled.

### WCAG AA Contrast Verification (Light & Dark Themes)

| Theme | Surface | Background | Foreground Text | Contrast Ratio | Primary CTA (`Review & Cancel`) |
| --- | --- | --- | --- | --- | --- |
| **Light** | Urgent Alert Banner | `#991B1B` (Red 800) | `#FFFFFF` | **8.31:1** (Pass AA/AAA) | `#FFFFFF` bg / `#991B1B` text (**8.31:1**) |
| **Light** | Planned Rotation Banner | `#92400E` (Amber 800) | `#FFFFFF` | **6.62:1** (Pass AA) | `#FFFFFF` bg / `#92400E` text (**6.62:1**) |
| **Dark** | Urgent Alert Banner | `#7F1D1D` (Red 900) | `#FEF2F2` (Red 50) | **9.12:1** (Pass AA/AAA) | `#FCA5A5` bg / `#450A0A` text (**7.85:1**) |
| **Dark** | Planned Rotation Banner | `#78350F` (Amber 900) | `#FFFBEB` (Amber 50) | **8.45:1** (Pass AA/AAA) | `#FCD34D` bg / `#451A03` text (**10.2:1**) |

---

## 2. Rotation Queue Timeline Card

Each `SignerProposal` renders a Timeline Card with:

1. **Header & Signer Diff:**
   - `SignerAction::Add(Signer)` → `+ Adding Passkey ...4a9f` (or `+ Adding Ed25519 ...GXYZ`)
   - `SignerAction::Remove(id)` → `- Removing Ed25519 ...GXYZ`
   - Proposer badge: `Proposed by: G...ABCD` (flagged `Unknown / External` if not the current active signer).
2. **Timeline Progress:**
   - `Proposed At` (Local + UTC + Ledger) → `Timelock Delay Progress Bar` (`elapsed / total delay`) → `Executable At` (`eta` in Local Time, UTC ISO-8601, and estimated Stellar Ledger).
3. **Visual States:**
   - **`Pending`:** Active countdown, progress bar filling, **Cancel Proposal** as highest-visibility primary destructive/protective CTA.
   - **`Ready to Execute`:** `now >= eta`; progress bar 100%, **Execute Rotation** enabled alongside **Cancel Proposal**.
   - **`Executed`:** Muted neutral/green badge (`Executed`), immutable audit record, no action buttons.
   - **`Cancelled`:** Muted gray/slate badge (`Cancelled`), strikethrough diff, no action buttons.

---

## 3. Dedicated `PendingTimelockDelay` Warning

When `PendingTimelockDelay` proposes *shortening* `SignerTimelockDelay` (`new_delay < current_delay`):
- Render an inline high-severity callout above the queue:
  `Warning: Shortening the timelock delay reduces the window to detect and cancel unauthorized signer changes (Current: 48h → Proposed: 6h).`
- Highlight **Cancel Delay Change** as the primary action.

---

## 4. Emergency Cancellation & Execution Modals

- **Cancel Proposal Modal (Zero-Friction):**
  - Single-step confirmation: *"Cancel pending signer rotation for `...4a9f`? This immediately invalidates the proposal."*
  - Primary button: **Confirm Cancellation** (submits `cancel_signer_proposal`).
- **Execute Rotation Modal (Explicit Security Warning):**
  - Only enabled when `eta` matures (`Ready to Execute`).
  - Explicitly states the permanent security change: *"Executing this rotation will permanently grant/revoke signing authority on this smart account."*
  - Primary button: **Execute Rotation** (submits `execute_signer_proposal`).
