# Spending Limit & Rate Limit Visualization Patterns

UI/UX specification for rolling-window quota visualization across `spending-limit-policy`, `multi-token-spending-limit-policy`, and `rate-limit-policy` cards.

## 1. Semantic Thresholds & Colorblind Accessibility

Color is never the sole indicator. Every quota state pairs a semantic color token with a distinct icon, text badge, and bar fill pattern:

| Utilization | State Label | Color Token | Icon | Bar Pattern |
| :--- | :--- | :--- | :--- | :--- |
| `< 70%` | `Healthy` | Emerald (`#10B981`) | `check-circle` | Solid fill |
| `70% – 89.9%` | `Approaching Cap` | Amber (`#F59E0B`) | `alert-triangle` | 45° diagonal stripes |
| `>= 90%` or `Exhausted` | `Critical` / `Exhausted` | Crimson (`#EF4444`) | `x-octagon` | Crosshatch / dense stripes |

## 2. Single-Token Spending Limit (`spending-limit-policy`)

- **Quota Meter (Horizontal / Radial)**:
  - **Header**: Policy title, percentage badge (e.g. `64%`), and semantic status pill (`Healthy`).
  - **Progress Bar**: Horizontal track (`h-2.5 rounded-full`) with semantic fill + pattern; clamps visual width at `100%` for over-cap states while displaying actual percentage (e.g. `105%`).
  - **Metrics Row**: `Spent` / `Remaining` / `Total Cap` using `font-variant-numeric: tabular-nums`.
  - **Reset Countdown**: Exact rolling-window countdown derived from `period_ledgers * 5s` (e.g., `Resets in 6h 42m`), updating from the oldest in-window `SpendingEntry.ledger_sequence`.

```text
+--------------------------------------------------+
| Spending Limit                  [✓ Healthy 64%]  |
| [=================>----------]                   |
| Spent: 320.00 USDC       Cap: 500.00 USDC        |
| Remaining: 180.00 USDC   Resets in 6h 42m        |
+--------------------------------------------------+
```

## 3. Multi-Token Spending Limit (`multi-token-spending-limit-policy`)

Designed for 1–8 allowed tokens sharing a single USD-denominated cap (`spending_limit_usd`):

- **Collapsed Card**: Shows aggregate USD Quota Meter (`$1,240 / $2,000 USD`), percentage badge, reset countdown, and stacked token avatar chips (up to 4 visible + `+N` overflow).
- **Expanded Card**:
  - Per-token rows with token icon, symbol, formatted balance/spend, and USD equivalent.
  - Inline **`+ Add Token Limit`** action row at the bottom of the token list.

```text
+--------------------------------------------------+
| Multi-Token Limit (3)           [▲ 78% Warning]  |
| [/////////////////////-------]                   |
| $1,560.00 / $2,000.00 USD       Resets in 4h 15m |
|--------------------------------------------------|
| [USDC]  1,000.0000000 USDC          $1,000.00    |
| [XLM]   4,000.0000000 XLM             $400.00    |
| [EURC]    145.0000000 EURC            $160.00    |
| + Add Token Limit                                |
+--------------------------------------------------+
```

## 4. Rate-Limit Quota View (`rate-limit-policy`)

Uses discrete call-slot pips mapped to `max_calls_per_window` and `check_policy` (`calls_remaining`):

- **Pip Bar**: Filled circles (`●`) for used slots, hollow circles (`○`) for remaining slots. For `max_calls_per_window > 10`, collapse to a segmented bar + numeric ratio.
- **Status Line**: `●●●○○ — 3/5 calls used; next slot in 4m` (derived from oldest in-window `CallEntry.ledger` + `period_ledgers`).
- **Exhausted State**: `●●●●● — 5/5 calls used; next slot in 4m` with Crimson `Exhausted` badge.

## 5. Responsive Layout (360px Mobile) & Edge Cases

- **Long Decimals & Large Numbers** (e.g., `1,250,000.0000000 USDC` or 18-decimal tokens):
  - Apply `min-w-0` on flex/grid children so containers can shrink below content width.
  - Use `tabular-nums` and `truncate` on secondary/raw amounts, or format to max 4–7 significant fractional digits with full precision in a tooltip/expandable detail.
  - Stack `Remaining` and `Resets in ...` onto separate lines below `400px` viewport width to prevent horizontal overflow.
- **Zero-Remaining & Over-Cap**:
  - `remaining <= 0`: Display `0.00` (never negative) with `Exhausted` badge.
  - `spent > cap`: Clamp progress bar at `100%`, show `Over cap` indicator, and highlight excess amount in Crimson.
