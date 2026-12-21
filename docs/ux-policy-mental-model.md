# Policy UX Mental Model & Card System

Design spec for making Latch context rules and policies scannable at a glance.

**Covers:** [#267](https://github.com/computeroracleinc/hook-hasp-contracts/issues/267)  
**Source of truth:** `docs/CONTEXT_RULES_AT_CREATION.md`, `latch-smart-account/src/lib.rs`, `policies/*`

---

## 1. Mental model

Users should read every rule as one sentence:

> **[WHO]** can **[WHAT]** **subject to [GUARDRAILS]** **until [WHEN]**.

| Slot | Meaning | On-chain field(s) |
|---|---|---|
| WHO | Which signers and how many must approve | `ContextRule.signers`, `ContextRule.policies` (threshold / weighted-threshold) |
| WHAT | The authorization scope | `ContextRule.context_type` (`Default` / `CallContract` / `CreateContract`) |
| GUARDRAILS | Limits that must also pass | `ContextRule.policies` (policy contracts attached to the rule) |
| WHEN | Expiry / liveness window | `ContextRule.valid_until`, `ContextRule.valid_after` (rule); session `valid_until` cap; recovery `inactivity_delay_ledgers` |

**Rule evaluation (UI copy, non-technical):** "A transaction is allowed when it matches a rule's scope, happens inside the rule's time window, and is approved by enough of that rule's signers. Every guardrail on the rule must also pass."

**Do not expose by default:** rule IDs, `BytesN<32>` wasm hashes (show fingerprint + label), stroop/ledger arithmetic, policy contract addresses (show verified name + "Verified" badge; address in details).

---

## 2. Rule card pattern (all `ContextRuleType` variants)

### 2.1 Shared card layout

```
┌─────────────────────────────────────────────────────────────┐
│ [SCOPE ICON]  Rule name                         [STATE PILL]│
│ WHO  [signer chips]  •  [threshold badge]                   │
│ WHAT [scope sentence]                                       │
│ GUARDRAILS [policy chips...]                                │
│ WHEN [time window / expiry]                    [Manage ▾]   │
│ [warnings row, only when needed]                            │
└─────────────────────────────────────────────────────────────┘
```

**State pill (computed):**
- `Active` (green) — within time window and has effective signer/policy set.
- `Scheduled` (blue) — `valid_after` is in the future.
- `Expired` (gray) — `valid_until` is in the past.
- `Paused by account` (amber) — account paused; rule still exists but actions blocked.
- `Needs attention` (red) — invalid/dangerous config detected (see §5).

**Signer chip:** icon by signer kind (`Passkey` / `Hardware key` / `Recovery key` / `Delegated address`) + short label + truncated fingerprint. Never show raw key bytes.

**Threshold badge (derived from attached policy):**
- No threshold policy: `Any listed signer` (and warn if also no restrictive policies on a broad scope).
- Simple threshold: `2 of 3 approvals`.
- Weighted threshold: `150 weight required` with expandable weight table.

### 2.2 Variant: `Default`

**Scope sentence:** "Can do anything with this account (admin scope)."

| Field | Card mapping |
|---|---|
| `context_type = Default` | Scope icon: shield/crown. Label: `Admin (full access)`. Tone: neutral-strong, not alarming unless misconfigured. |
| `name` | Card title. Default factory name is `default`; display as `Admin rule` with subtitle `default`. |
| `signers` | Signer chips. |
| `policies` | Policy chips. Typical: `Threshold` for multisig. |
| `valid_until` | Usually `Permanent`. Show `Permanent` only when truly unset; otherwise show expiry. |

**Card spec:**
- Header: `Admin (full access)` + rule name.
- WHO row: `WHO  [Alice • Passkey] [Bob • Hardware key]  Badge: 2 of 2 approvals`.
- WHAT row: `WHAT  Anything in this account — transfers, settings, upgrades, and recovery.`
- GUARDRAILS row: chips or `No extra limits` (with warning when scope is Default; see §5).
- WHEN row: `WHEN  Permanent` / `Expires Mar 24, 2026 14:00 UTC (in 3d)`.
- Footer actions: `Edit rule`, `Add guardrail`, `View details`.

**Warning copy (Default + unrestricted):** "This admin rule can approve any action. Add an approval requirement or limit who can sign." Show when Default rule has a single signer with no threshold and no restrictive policy, or when threshold is effectively 1-of-N on a high-value account (configurable heuristic).

### 2.3 Variant: `CallContract(contract)`

**Scope sentence:** "Can use a specific app/contract: `<contract label>`."

| Field | Card mapping |
|---|---|
| `context_type = CallContract(address)` | Scope icon: target/contract. Label: `App access`. |
| contract address | Resolve to known name (USDC, DEX, Game contract) from registry; fallback `Contract <short addr>` + copy button. |
| `signers` | Session or scoped signers. |
| `policies` | Guardrail chips (session, spending limit, allowlist, etc.). |
| `valid_until` | Prominent for session rules. |

**Card spec:**
- Header: `App access` + rule name.
- WHO: signer chips + threshold badge.
- WHAT: `WHAT  Only calls to [USDC Token] (C…abc).` Subtext for known contracts: `Token transfers and token approvals on this contract only.`
- GUARDRAILS: policy chips in enforcement-relevant order.
- WHEN: `WHEN  Expires in 3h 42m` with countdown for <24h; absolute time on hover/detail.

**Constraint note (UI):** Spending/session/rate/recipient/param/multi-token policies are only installable on `CallContract` rules. The "Add guardrail" picker must filter by scope and show disabled options with reason: "Only available for app-specific rules."

### 2.4 Variant: `CreateContract(wasm_hash)`

**Scope sentence:** "Can deploy contracts from approved code (`wasm hash`)."

| Field | Card mapping |
|---|---|
| `context_type = CreateContract(hash)` | Scope icon: package/deploy. Label: `Deploy access`. |
| wasm hash | Show `Code fingerprint` + first 8 chars + "Copy full hash". If hash matches known release, show release label. |
| `signers` | Deployers. |
| `policies` | Usually threshold; other guardrails rarely apply. |
| `valid_until` | Optional expiry. |

**Card spec:**
- Header: `Deploy access` + rule name.
- WHO: signer chips + threshold badge.
- WHAT: `WHAT  Deploy only contracts matching code fingerprint [ab12…ef34].` Warning if hash unknown/unverified: `Unrecognized code fingerprint — verify before allowing deploys.`
- GUARDRAILS: chips.
- WHEN: expiry/permanent.

---

## 3. Policy chip system (9 policy types)

Each chip has: icon, color token, short label, 1-line summary, expanded detail, and warning states.

| # | Policy (contract) | Chip label | Icon | One-line summary (card) | Expanded detail (drawer) | On-chain fields surfaced |
|---|---|---|---|---|---|---|
| 1 | `threshold-policy` (simple) | `Approval threshold` | people/check | `2 of 3 approvals required` | "Every signer counts equally. This many must approve each action." | `get_threshold(context_rule_id, smart_account)`; compare to active signer count |
| 2 | `weighted-threshold-policy` | `Weighted approvals` | scale/weights | `150 weight required` | Table of signers with weights; total available weight; threshold. | `get_threshold`, `get_signer_weights`; total vs threshold |
| 3 | `session-policy` | `Session methods` | clock/key | `Only: swap, transfer (expires in 4h)` | Allowed function names; session expiry; revoked status. | `allowed_fns`, rule `valid_until`; `SessionRevoked`/revocation bitmap; `MAX_SESSION_DURATION` |
| 4 | `parameter-scoped-policy` | `Parameter rules` | sliders/filter | `spender must be DEX; min_out >= 100` | Humanized condition list per function (`arg`, operator, expected value). | `conditions: Map<Symbol, Vec<Condition>>` (`arg_index`, `operator`, `expected_value`) |
| 5 | `spending-limit-policy` | `Spend limit` | gauge/coin | `$200 per day (USDC)` | Limit, rolling window, spent/remaining, resets in. | `spending_limit`, `period_ledgers`, spending history/cached total (via policy data) |
| 6 | `multi-token-spending-limit-policy` | `Multi-token spend cap` | coins/pie | `$500 total per day (priced in USD)` | USD cap, window, allowed tokens, oracle source, stale-price warning. | `spending_limit_usd`, `period_ledgers`, `allowed_tokens`, oracle, decimals/staleness |
| 7 | `recipient-allowlist-policy` | `Recipient allowlist` | address-book | `Only to: Treasury, Payroll (2)` | Allowed recipient labels/addresses; count; last-updated. | `allowed_recipients` (max 10) |
| 8 | `rate-limit-policy` | `Rate limit` | meter/timer | `Max 5 calls / 1000 ledgers` | Max calls, window, current usage, next reset. | `max_calls_per_window`, `period_ledgers`, call history |
| 9 | `composite-policy` | `All checks must pass` | stack/and | `3 guardrails combined (AND)` | Ordered child-policy chips; pass/fail preview per child when simulating. | `policies: Vec<Address>` (max 10); child policy metadata resolved by address |

### 3.1 Chip visual rules

- Shape: rounded pill with icon + label + compact value.
- Color by category (accessible, not color-only):
  - Approval: indigo (`threshold`, `weighted`).
  - Time/session: cyan (`session`, `rate-limit`).
  - Value/risk: amber (`spending`, `multi-token`, `parameter`).
  - Destination/scope: green (`recipient`).
  - Composition: slate (`composite`).
- Every chip has text label; icon is secondary.
- Max 3 chips visible on collapsed card; overflow shows `+N more` opening drawer.
- Chips with warnings get a red/amber dot and tooltip.

### 3.2 Policy compatibility matrix (UI enforcement)

| Policy | Default | CallContract | CreateContract | Notes shown in UI |
|---|---:|---:|---:|---|
| Threshold | Yes | Yes | Yes | Validate threshold <= signer count. |
| Weighted threshold | Yes | Yes | Yes | Validate total weight >= threshold. |
| Session | No | Yes | No | Requires app-specific rule; has max duration. |
| Parameter-scoped | No | Yes | No | Rejects calls with no configured conditions. |
| Spending limit | No | Yes | No | Per-token rolling window. |
| Multi-token spending limit | No | Yes | No | USD oracle-priced; fails closed on stale/missing price. |
| Recipient allowlist | No | Yes | No | Applies to `transfer(to, amount, ...)` recipient. |
| Rate limit | No | Yes | No | Per-function rolling call cap. |
| Composite | Yes* | Yes | Yes* | *Only meaningful when child policies are compatible with scope. |

---

## 4. Rule sentence examples

Use this exact sentence pattern in cards and review screens:

1. **Admin multisig:** `[2 of 3 signers: Alice, Bob, Carol]` can `[do anything with this account]` subject to `[Approval threshold: 2 of 3]` until `[Permanent]`.
2. **Session key:** `[Gaming session key]` can `[use Game Contract only]` subject to `[Session methods: play, claim] [Rate limit: 20 / 1000 ledgers]` until `[Expires in 3h 42m]`.
3. **Spending card:** `[Passkey]` can `[use USDC Token only]` subject to `[Spend limit: 200 USDC / day] [Recipient allowlist: Merchants]` until `[Permanent]`.
4. **Deploy gate:** `[Ops key + Security key]` can `[deploy approved code only (ab12…ef34)]` subject to `[Approval threshold: 2 of 2]` until `[Permanent]`.

---

## 5. Warnings and safety states

| Condition | Detection (on-chain / derived) | Severity | UI treatment |
|---|---|---|---|
| Default rule unrestricted | `Default` rule where effective approval is 1-of-1 (or no threshold/policy gate) | High | Red banner on card: "Full control with a single approval." Action: `Add approval rule`. |
| Threshold > signer count | `threshold` > signers in rule | Critical | Red `Needs attention` state; block new actions using rule; CTA `Lower threshold` / `Add signer`. |
| Threshold drift after signer removal/add | compare threshold to current signer count; weighted total < threshold | Critical/High | Warning: "Approvals no longer match signers." Explain DoS or weakening risk. |
| Weighted total weight < threshold | sum(weights) < threshold | Critical | Red; rule unusable until fixed. |
| Weighted signers missing weight | signer in rule but absent/zero in weight map | Medium | Amber: "Some signers have no voting weight." |
| Expired rule | `valid_until < now` | Info | Gray `Expired` pill; collapse by default; `Renew` action. |
| Scheduled rule | `valid_after > now` | Info | Blue `Scheduled` pill with start time. |
| Session expiring soon | `valid_until` within 15 min / 10% remaining | Medium | Amber countdown chip. |
| Session revoked | revocation bitmap bit set | High | Red `Revoked` badge; cannot be used. |
| Inactive/disabled guardrail | policy not attached / removed from rule (or registry says inactive) | Medium | Show `Inactive` chip style (outline, gray), never green. |
| No Default admin rule present | no active `Default` rule | Critical | Global blocking banner: "No admin rule found. This account may be impossible to manage." |
| Oracle/staleness risk | multi-token policy install/config indicates oracle dependency; runtime check fails closed | Medium | Chip detail: "Price check unavailable or stale — protected transfers will be blocked." |
| Recipient allowlist empty/invalid | rejected at install; if observed in legacy state show critical | Critical | Red invalid-config state. |
| High-risk CallContract target unknown | contract not in registry | Low | Neutral "Unverified contract" label, not a block. |

**Warning placement:** card header pill + warnings row + guardrail chip dot + details drawer. Never hide critical warnings behind hover only.

---

## 6. Guided Policy Template Presets

Presets create a **rule set** (admin rule unchanged unless explicitly selected) with plain-language defaults. Users can edit before deploy.

### Preset A — Daily Spending Card

**Persona:** Everyday payments from a passkey wallet with a hard daily cap.

| Slot | Value |
|---|---|
| WHO | `1 of 1` Passkey signer (user's device passkey). |
| WHAT | `CallContract(USDC token contract)` only. |
| GUARDRAILS | `Spending limit`: 200 USDC per 24h (`period_ledgers` = 17280, amount in token decimals). Optional add-on: `Recipient allowlist`. |
| WHEN | Permanent (rule) / rolling 24h window (spend limit). |

**Rule sentence:** `[My Passkey] can [use USDC only] subject to [Spend limit: 200 USDC / day] until [Permanent].`

**Creates:** keeps existing `Default` admin rule; adds scoped `CallContract` rule named `Daily spending card`.
**Safety defaults:** require existing admin rule; warn if USDC contract address not verified; show "Limit applies only to this token contract."
**User inputs:** token (default USDC), daily amount, optional allowed recipients.

### Preset B — DAO Treasury

**Persona:** Team treasury with weighted approvals and known payout destinations.

| Slot | Value |
|---|---|
| WHO | Weighted signers (e.g. Chair 40, Ops 30, Finance 30, Advisor 20). |
| WHAT | `CallContract(treasury token / payment contract)`. |
| GUARDRAILS | `Weighted approvals`: threshold 70. `Recipient allowlist`: approved vendors/treasury addresses. |
| WHEN | Permanent. |

**Rule sentence:** `[DAO signers] can [use Treasury Token only] subject to [Weighted approvals: 70 required] [Recipient allowlist: 4 addresses] until [Permanent].`

**Creates:** scoped `CallContract` rule named `DAO treasury payouts`; admin rule remains.
**Safety defaults:** block save when total weight < threshold; require at least 2 recipients or explicit "Any recipient (not recommended)" opt-out with warning.
**User inputs:** signer weights, threshold, token contract, recipient list.

### Preset C — Gaming Session

**Persona:** Temporary game key with narrow permissions and automatic expiry.

| Slot | Value |
|---|---|
| WHO | `1 of 1` ephemeral P-256 session key (generated client-side). |
| WHAT | `CallContract(game contract)`. |
| GUARDRAILS | `Session methods`: allowlisted game functions only (e.g. `play`, `claim_reward`). Optional `Rate limit`. |
| WHEN | Expires in 4 hours (`valid_until` = current ledger + ~2880). |

**Rule sentence:** `[Game session key] can [use Game Contract only] subject to [Session methods: play, claim_reward] until [Expires in 4h].`

**Creates:** scoped `CallContract` rule named `Gaming session (4h)`.
**Safety defaults:** max duration capped by `MAX_SESSION_DURATION`; show countdown; one-tap `Revoke session now`; no admin-scope permissions.
**User inputs:** game contract, allowed methods, duration (15m/1h/4h/custom <= max).

### Preset D — Cold Vault

**Persona:** High-security storage with hardware multisig and delayed signer changes.

| Slot | Value |
|---|---|
| WHO | `2 of 3` hardware keys (Ledger/Trezor class) or equivalent external signers. |
| WHAT | `Default` (admin scope) for vault control. |
| GUARDRAILS | `Approval threshold`: 2 of 3. Account setting: `Signer change timelock` 24h (`SignerTimelockDelay`). |
| WHEN | Permanent. |

**Rule sentence:** `[2 of 3 hardware keys] can [do anything with this account] subject to [Approval threshold: 2 of 3] [Signer changes delayed: 24h] until [Permanent].`

**Creates/updates:** `Default` admin rule named `Cold vault admin`; sets signer timelock delay.
**Safety defaults:** require hardware/external signers; disallow 1-of-N; show "Signer changes require a 24-hour waiting period."
**User inputs:** 3 signer keys, threshold (default 2), timelock delay.

### Preset gallery UX

- Cards show persona icon, one-sentence outcome, risk level, and "What this creates".
- "Customize" opens pre-filled rule builder; "Apply preset" requires review screen.
- Review screen renders resulting rule cards using the same card system before confirmation.

---

## 7. Mapping checklist (on-chain -> UI)

| On-chain object/field | UI element |
|---|---|
| `ContextRule.name` | Rule title |
| `ContextRule.context_type` | Scope icon/label/sentence |
| `ContextRule.valid_until` | Expiry, countdown, Expired state |
| `ContextRule.signers` | WHO signer chips |
| `ContextRule.policies` | Guardrail chips |
| `SmartAccount.add_context_rule` / `remove_context_rule` | Add/remove rule actions |
| `SmartAccount.add_policy` / `remove_policy` | Add/remove guardrail actions |
| `SignerTimelockDelay` + proposals | "Signer changes delayed" guardrail/status |
| `RecoveryConfig` / inactivity delay | Recovery fallback panel (separate from daily rules) |
| `SpendingLimitData.spending_limit/period_ledgers` | Spend limit chip values |
| `RateLimitData.max_calls_per_window/period_ledgers` | Rate limit chip values |
| `RecipientData.allowed_recipients` | Recipient list |
| `SessionData.allowed_fns` + revocation | Session method chip + revoked state |
| `ParameterScopedData.conditions` | Human-readable parameter conditions |
| `WeightedThreshold` weights/threshold | Weight table + threshold badge |

All UI labels must be derivable from these fields; no hidden policy semantics.
