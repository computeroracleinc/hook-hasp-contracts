# Timelock Vault & Vesting Schedule UI/UX Design

Design specification for the interactive timeline, countdown card, claim confirmation modal, and satellite creation wizard for `templates/timelock-vault` and `templates/vesting-schedule`.

---

## 1. Vesting Curve Visualization

An interactive SVG/Canvas area-line chart mapping ledger sequence ($L$) on the X-axis (with estimated wall-clock date labels) to token amount on the Y-axis, following the math in [vesting-schedule-spec.md](./vesting-schedule-spec.md).

### Visual Elements & Series
| Element | Visual Treatment | Data Source |
|---|---|---|
| **Start Ledger ($L_{start}$)** | Vertical tick + label | `ScheduleData.start_ledger` |
| **Cliff Unlock Jump ($L_{cliff}$)** | Step-up vertical segment at $L_{cliff}$ (when `cliff_ledger` is `Some`) | `ScheduleData.cliff_ledger` |
| **Linear Slope** | Continuous linear trajectory from $L_{start}$ (or $L_{cliff}$) to $L_{end}$ | $\lfloor \frac{T \times (L - L_{start})}{L_{end} - L_{start}} \rfloor$ |
| **Today Marker ($L_{curr}$)** | Vertical dashed line with `"Today"` pill badge | Current network ledger sequence |
| **Already Claimed** | Solid fill under curve from $L_{start}$ up to `claimed_amount` | `ScheduleData.claimed_amount` |
| **Claimable Now** | Highlighted glowing segment between `claimed_amount` and `vested_amount()` at $L_{curr}$ | `claimable_amount()` |
| **Locked Future** | Muted fill under curve from $L_{curr}$ to $L_{end}$ | `total_amount - vested_amount()` |

### Visual States
1. **Pre-Cliff (`L_curr < cliff_ledger` or `L_curr < start_ledger`)**:
   - `Claimable Now` = `0` (0% claimable); `Claim` CTA is disabled with tooltip `"Unlocks at cliff ledger #<L_cliff>"`.
   - Glowing segment is absent; entire curve ahead of `Today Marker` uses `Locked Future` muted fill.
2. **Mid-Vesting (`cliff_ledger <= L_curr < end_ledger`)**:
   - `Already Claimed` solid fill, `Claimable Now` glowing segment, and `Locked Future` muted fill are all visible.
   - `Claim` CTA is active showing exact `claimable_amount()`.
3. **Fully Vested (`L_curr >= end_ledger`)**:
   - `Today Marker` sits at or past $L_{end}$; `Locked Future` is `0`.
   - If `claimed_amount < total_amount`, `Claimable Now` highlights the remaining dust-free balance (`total_amount - claimed_amount`). Once fully claimed, status badge reads `"Completed"`.
4. **Revoked / Cancelled (Defensive UI State)**:
   - Note: `templates/vesting-schedule` is non-revocable by design (`vesting-schedule-spec.md`). If a future or third-party revocable schedule is rendered, freeze the curve at `revoked_ledger`, cap `Locked Future` to `0` with a strikethrough/muted hatch pattern, and display a `"Revoked"` status badge.

### Interaction & Mobile Accessibility
- **Hover / Scrubbing Tooltip**: Pointer hover (desktop) or **tap-to-inspect** drag scrubbing (mobile touch screens, `touch-action: pan-y` with 44px+ hit target) snaps to ledger points and displays:
  - Ledger sequence & estimated date
  - Projected `vested_amount`
  - Projected `claimable_amount` (assuming current `claimed_amount`)
- **Accessible Tabular Fallback**: Rendered directly beneath the chart (collapsible or visually integrated) as a semantic `<table>` with `aria-label="Vesting schedule milestones"` listing `Milestone` (Start, Cliff, Today, End), `Ledger`, `Estimated Date`, `Vested Amount`, and `Status` for screen readers.

---

## 2. Timelock Vault Countdown Card

Designed for `templates/timelock-vault` ([timelock-vault-spec.md](../templates/timelock-vault/timelock-vault-spec.md)):
- **Countdown Header**: Large tabular-numeral countdown (e.g., `Unlocks in 42d 11h`) derived from `(unlock_ledger - current_ledger) * ~5s/ledger`, with exact `Unlock Ledger #<unlock_ledger>` subtitle.
- **Locked Balance per Token**: List of held SEP-41 tokens queried via `get_balance(token)` with token symbol, formatted amount, and USD equivalent.
- **Tranche Milestone Markers**: Progress bar from deployment ledger to `unlock_ledger` (0% → 100% cliff unlock, since `timelock-vault` is a single lump-sum unlock).
- **Withdraw CTA**: Disabled while `current_ledger < unlock_ledger` (`StillLocked`); enabled once `current_ledger >= unlock_ledger`.

---

## 3. Claim / Withdraw Confirmation Modal

Shared confirmation flow for `vesting-schedule::claim(to)` and `timelock-vault::withdraw(token, amount, to)`:
- **Exact Claimable / Withdrawable Amount**: Displays exact integer-precision token amount (e.g., `12,500.0000000 USDC`) with `"Max"` option for vaults.
- **Recipient Address Selector**: Defaults to the owning smart account (`owner`), with option to select a saved address or enter a custom `C...` / `G...` destination (`to`).
- **Slippage & Minimum-Out Transparency**: Explicitly states `0% protocol fee / 0% slippage` for direct contract transfers, showing exact `Minimum Received` amount and estimated Soroban network fee.
- **Authorization Notice**: Reminds the user that signing triggers the smart account's `__check_auth` policy stack (multisig/session/spending limits).

---

## 4. Satellite Creation Wizard UX

Step-by-step deployment flow via the smart account's `CreateContract` entrypoint:
1. **Select Template**: Choose `Timelock Vault` (lump-sum, multi-token) or `Vesting Schedule` (linear/cliff, single-token).
2. **Configure Parameters**:
   - *Timelock Vault*: `owner` (smart account), `unlock_ledger` (date picker → ledger converter, validated `> current_ledger`).
   - *Vesting Schedule*: `owner`, `token` (SEP-41), `total_amount` (`> 0`), `start_ledger`, optional `cliff_ledger` (`start_ledger <= cliff_ledger <= end_ledger`), `end_ledger` (`> start_ledger`).
3. **Preview & Deploy**: Live preview of the resulting Countdown Card or Vesting Curve, followed by transaction signing and initial funding prompt (`deposit` / `transfer`).
