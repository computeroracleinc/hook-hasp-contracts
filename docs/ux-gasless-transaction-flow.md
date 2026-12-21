# Gasless Transaction UX Flow

Design spec for gasless (sponsored) transaction review, signing, relay, and failure handling.

**Covers:** [#268](https://github.com/computeroracleinc/hook-hasp-contracts/issues/268)  
**Source of truth:** `fee-forwarder/src/lib.rs`, `README.md` (Fee Forwarder / latch-relayer notes)

---

## 1. Goals

- A user with USDC and 0 XLM can complete a transaction without learning network-fee internals.
- The user always sees: what they are doing, what they will pay (max), what was actually charged, and what happens next.
- Sponsorship failures degrade to safe, understandable options.

**Default-language rule:** do not say "fee-forwarder", "executor permit", "stroops", "XDR", "auth tree", or "resource fee" in the primary UI. Use "network fee", "sponsored fee", "fee cap", "relayer", "signature".

---

## 2. End-to-end flow

```mermaid
flowchart TD
  A[User confirms action] --> B[Build transfer/action + fee options]
  B --> C{Can fees be sponsored?}
  C -->|Yes| D[Fee Payment Pill: Sponsored selected]
  C -->|No| E[Fee Payment Pill: Pay with XLM or Unavailable]
  D --> F[Fetch fee quote]
  F --> G[Transaction Review Sheet]
  G --> H{Quote valid?}
  H -->|expires in 45s| F
  H -->|valid| I[User signs]
  I --> J[Submit via relayer]
  J --> K[Live status stepper]
  K --> L[Confirmed]
  K --> M[Failure / fallback]
  E --> G
```

---

## 3. Fee Payment Pill (transaction review sheet)

Compact pill placed directly under the action summary (amount/recipient/app), above the primary confirm button.

### 3.1 Layout

```
┌ Network fee ───────────────────────────────────────────────┐
│ [● Sponsored]  Pay network fee with: [USDC ▾]   ~$0.01     │
│ Max cap: $0.02 • Unused amount stays in your account  (i)  │
│ Quote refreshes in 0:38  ◌                                 │
└────────────────────────────────────────────────────────────┘
```

### 3.2 States

| State | When | Pill content | Primary action |
|---|---|---|---|
| Auto-gasless (default) | XLM balance is 0 and a supported sponsored token is available (e.g. USDC) | `Sponsored` + selected token + estimated fee + max cap | `Confirm and sign` |
| Sponsored available (XLM exists) | XLM > 0 but user prefers token sponsorship | Toggle allows `XLM` or sponsored token | `Confirm and sign` |
| Quote refreshing | Countdown hit 0 or user changed token | Spinner in pill: `Refreshing fee quote...` | Confirm disabled until quote ready |
| Quote stale / expired | Quote too old before sign | `Quote updated` toast; pill refreshes automatically | Confirm re-enabled after refresh |
| Sponsorship unavailable | relayer maintenance/circuit breaker/budget exhausted/unsupported token | `Sponsored fee unavailable` + reason + fallback | `Pay with XLM` or `Try again` |
| XLM only | no sponsored token / no relayer | `Pay network fee with XLM` | `Confirm and sign` |
| Insufficient XLM & no sponsorship | XLM too low and no sponsored option | Red state: `Not enough XLM to cover network fee` | `Add XLM` / `Cancel` |

### 3.3 Selection rules

1. If XLM balance == 0 and USDC (or supported fee token) balance >= quoted max cap: auto-select sponsored USDC.
2. If XLM balance > 0: default to `XLM` unless user previously chose sponsored token; show both.
3. Never auto-select a token with insufficient balance for max cap.
4. Show token balance next to selector options: `USDC (Balance: 124.50)`.
5. If fee token is disabled by policy/allowlist, hide it from selector (or show disabled with "Not available").

### 3.4 Microcopy (exact)

- Label: `Network fee`
- Sponsored badge: `Sponsored`
- Selector label: `Pay network fee with`
- Estimate: `Estimated fee: ~$0.01 USDC`
- Cap: `Max cap: $0.02 USDC`
- Reassurance: `Unused amount stays in your account.`
- Tooltip (ⓘ): `We reserve a small maximum to cover the network fee. If the final fee is lower, only the final fee is taken. The rest never leaves your account.`
- Refresh: `Quote refreshes in 0:45`
- Refreshing: `Updating fee quote...`
- Low sponsorship confidence (optional): `Final fee may be slightly lower than the max cap.`

Avoid showing raw fee units. If a developer/debug mode exists, put exact amounts behind "Details".

---

## 4. Quote lifecycle and countdown

### 4.1 Behavior

- Quote TTL shown as subtle ring + `mm:ss` countdown inside the pill.
- At 10s remaining: ring enters "refresh soon" color (amber), no modal.
- At 0s: auto-refresh quote in place; keep review sheet open; preserve user inputs.
- If user presses confirm during refresh: button shows `Updating quote...` and proceeds only with fresh quote.
- If quote changes by >10% after refresh: show inline notice `Network fee updated. Please review the new max cap.` and require one explicit confirm.

### 4.2 Error handling

| Case | UX |
|---|---|
| Quote fetch fails once | silent retry (1 retry) + subtle loading |
| Quote fetch fails repeatedly | `Couldn't refresh fee quote. Check connection and try again.` with `Retry` |
| Quote expired server-side at submit | auto-fetch new quote, re-ask for signature only if signed payload changed; otherwise show `Quote expired, refreshed` |
| User idle > 5 min | pause countdown network churn; refresh on focus/confirm |

---

## 5. Transaction review sheet content

### 5.1 Structure (mobile = bottom sheet, desktop = right-side sheet/modal)

1. **Header:** `Review transaction` + close.
2. **Action summary:** human action (`Send 25 USDC to Alice` / `Swap` / `App action`).
3. **Details:** recipient/app, amount, account.
4. **Fee Payment Pill** (§3).
5. **Warnings** (conditional): sponsorship unavailable, fee changed, insufficient balance.
6. **Primary CTA:** `Confirm and sign`.
7. **Secondary:** `Cancel`.

### 5.2 Confirm button labels

| Mode | Label |
|---|---|
| Sponsored token | `Confirm and sign` |
| XLM direct | `Confirm and sign` |
| Refreshing quote | `Updating quote...` (disabled) |
| Submitting | `Submitting...` (disabled) |
| No valid route | `Unavailable` (disabled) |

No "gasless" jargon in button; the pill communicates sponsorship.

---

## 6. Live progress stepper

Appears immediately after successful signature.

### 6.1 Steps

1. **Quote locked** — "Fee quote locked for this transaction."
2. **Signed** — "Transaction signed."
3. **Submitting** — "Sending your transaction..."
4. **Confirmed** — "Confirmed on Stellar."

### 6.2 Visual/behavior spec

- Vertical stepper on mobile; horizontal compact stepper on desktop.
- Current step: spinner/pulse; completed: check; failed: red X.
- Timestamps in detail view only.
- Show `Transaction details` expandable area with: fee token, estimated fee, max cap, final fee charged (after confirmation), transaction ID/link.
- Final-fee line (after confirm): `Final network fee: $0.009 USDC (max cap was $0.02).`

### 6.3 Step mapping (internal)

| UI step | Backend/relayer status mapping |
|---|---|
| Quote locked | quote accepted / not expired |
| Signed | local signature complete |
| Submitting | relayer accepted / submitted to network / pending |
| Confirmed | on-chain success |
| Failed | relayer rejected / network failed / expired before submit |

Do not show internal status enums.

---

## 7. Failure and fallback UX

### 7.1 Circuit breaker / sponsorship paused

Trigger examples: `CircuitBreakerTripped`, emergency budget exhausted, relayer maintenance.

**Inline banner (pill area):**
> Sponsored USDC fees are temporarily unavailable. You can pay the network fee with XLM or try again shortly.

Actions:
- `Pay with XLM` (switch selector to XLM; re-quote)
- `Try again` (retry sponsorship quote)
- `Cancel`

### 7.2 Token not supported / disabled

> This token can't be used for network fees right now. Choose another option.

### 7.3 Insufficient fee balance

> You don't have enough USDC to cover the max network fee cap. Lower the cap is not available; add funds or pay with XLM.

### 7.4 Relayer submit failure

Stepper shows failure at Submitting:
> We couldn't submit your transaction. Your funds were not moved.

Actions: `Try again`, `Edit transaction`, `View details`.

### 7.5 Network confirmed failure

> Transaction failed on Stellar. No sponsored fee was charged.

(Only show "no fee charged" when backend confirms atomic failure/no collection.)

### 7.6 Timeout / unknown

> Still waiting for confirmation. You can check status again.

Actions: `Check status`, `Close` (keeps background tracking).

---

## 8. Mobile and desktop layout

### Mobile (bottom sheet)
- Full-width bottom sheet, 92% max height, drag handle.
- Action summary fixed at top.
- Fee pill below summary.
- CTA sticky at bottom safe area.
- Stepper replaces CTA area after sign.

### Desktop (right panel / modal)
- 480-560px right-side sheet or centered modal.
- Two-column detail rows; fee pill full width.
- Stepper horizontal at top of post-sign state.

### Accessibility
- Countdown has text, not color-only ring.
- `aria-live="polite"` for quote refresh and step changes.
- Focus moves to status heading after submit.
- Buttons >= 44px touch target.

---

## 9. Copy deck (user-facing)

| Key | Copy |
|---|---|
| fee.label | Network fee |
| fee.sponsored | Sponsored |
| fee.pay_with | Pay network fee with |
| fee.estimate | Estimated fee: {amount} {token} |
| fee.cap | Max cap: {amount} {token} |
| fee.unused | Unused amount stays in your account. |
| fee.tooltip | We reserve a small maximum to cover the network fee. If the final fee is lower, only the final fee is taken. The rest never leaves your account. |
| fee.refresh_in | Quote refreshes in {mm:ss} |
| fee.refreshing | Updating fee quote... |
| fee.updated | Network fee updated. Please review the new max cap. |
| fee.unavailable | Sponsored fees are temporarily unavailable. |
| fee.fallback | You can pay the network fee with XLM or try again shortly. |
| status.locked | Fee quote locked for this transaction. |
| status.signed | Transaction signed. |
| status.submitting | Sending your transaction... |
| status.confirmed | Confirmed on Stellar. |
| status.final_fee | Final network fee: {final} {token} (max cap was {cap}). |

---

## 10. Engineering alignment notes (for implementation)

- Quote source: latch-relayer quote API (amount, max cap, token, expiry/TTL, sponsorship availability reason).
- Submit/status source: latch-relayer submit/status API; UI polls or subscribes until terminal state.
- `max_fee_amount` / cap must be displayed as "Max cap"; actual collected fee displayed after confirmation.
- Token allowlist and `CircuitBreakerTripped` map to "Sponsored fees temporarily unavailable" fallback.
- For 0-XLM accounts, do not block on XLM balance when a valid sponsored route exists.
- Client should request a fresh quote before signing when TTL elapsed.

This document specifies UX behavior; it does not change contract interfaces.
