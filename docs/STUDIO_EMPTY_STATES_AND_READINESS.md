# Hook-Hasp Studio: Empty States, Loading Skeletons, and Account Readiness Checklist

Specification for first-run UX, async Soroban RPC hydration states, and progressive onboarding in Hook-Hasp Studio.

---

## 1. Empty States

All empty states follow a uniform layout: centered container (`max-w: 420px`), `48px × 48px` duotone SVG icon, 1-line explanation (`text-sm`, muted foreground), and a single primary CTA button routing directly to the corresponding creation wizard.

| Surface | Icon | 1-Line Copy | Primary CTA | Target Route / Wizard |
| :--- | :--- | :--- | :--- | :--- |
| **Activity Feed** | `ActivityPulse` | No transactions recorded for this account yet. | `Send First Transaction` | `/send` |
| **Multisig Proposals** | `UsersShield` | No pending or historical multisig proposals found. | `Create Proposal` | `/multisig/new` |
| **Active Sessions** | `KeyClock` | No active session keys are currently authorized. | `Create Session Key` | `/policies/session/new` |
| **Satellite Vaults / Vesting** | `VaultLock` | No timelock vaults or vesting schedules deployed. | `Deploy Vault or Vesting` | `/satellites/new` |
| **Deployed Contracts** | `CubeCode` | No custom or factory-deployed contracts linked yet. | `Deploy Contract` | `/deploy` |
| **Search No-Results** | `SearchSlash` | No accounts, contracts, or transactions match your query. | `Clear Search` | Resets search filter |

### Theme & Copy Rules
- **Light Mode:** Icon stroke `#475569` (slate-600), surface `#F8FAFC`, primary CTA `#0F172A` text `#FFFFFF`.
- **Dark Mode:** Icon stroke `#94A3B8` (slate-400), surface `#0F172A`, primary CTA `#38BDF8` text `#0F172A`.
- Keep copy to a single sentence without punctuation clutter or secondary links.

---

## 2. Content-Matched Skeleton Loaders (Zero CLS)

To eliminate Cumulative Layout Shift (CLS = `0.0`) during Soroban RPC hydration, every async panel renders a skeleton whose outer container, padding, and row/card heights match the loaded DOM 1:1.

| Async Panel | Skeleton Structure | Fixed Dimensions |
| :--- | :--- | :--- |
| **Overview Balance & Address Header** | 1 address pill (`220px × 28px`) + 1 balance block (`160px × 36px`) + 2 action pills (`110px × 36px`) | `min-height: 112px`, `padding: 20px` |
| **Account Readiness Widget** | Header bar (`200px × 20px`) + progress bar (`100% × 8px`) + 4 checklist rows (`100% × 44px`, `gap: 8px`) | `min-height: 256px`, `padding: 20px` |
| **Activity Feed** | 5 table rows (`100% × 52px`): status dot (`10px`), type badge (`72px × 20px`), hash (`140px × 16px`), amount (`88px × 16px`) | `min-height: 280px` (`5 × 52px + 20px` header) |
| **Multisig Proposals** | 3 proposal cards (`100% × 84px`, `gap: 12px`): title (`180px × 18px`), threshold pill (`64px × 22px`), action button (`96px × 32px`) | `min-height: 276px` |
| **Active Sessions** | 3 session rows (`100% × 56px`): key label (`130px × 16px`), expiry badge (`90px × 20px`), revoke button (`72px × 28px`) | `min-height: 168px` |
| **Satellite Vaults / Vesting** | 2-column grid of cards (`min-height: 140px`, `gap: 16px`): title (`140px × 18px`), progress bar (`100% × 6px`), unlock timestamp (`110px × 14px`) | `min-height: 140px` per row |
| **Deployed Contracts** | 4 contract rows (`100% × 48px`): contract name (`140px × 16px`), contract ID (`180px × 16px`), copy icon (`24px × 24px`) | `min-height: 192px` |

### Animation
- Use a subtle `1.5s` linear shimmer (`opacity: 0.45 → 0.85 → 0.45`) respecting `prefers-reduced-motion: reduce` (static muted fill).

---

## 3. Account Readiness Widget (Overview Dashboard)

A dismissible card pinned at the top of the Overview dashboard. State is persisted per account address in `localStorage` (`hook-hasp:readiness-dismissed:<accountId>`).

### Progressive Milestones

1. **Account Created / Deployed**
   - *Condition:* Counterfactual address derived or on-chain `smart_account` instance deployed.
   - *CTA (if incomplete):* `Deploy Account` → `/account/create`
2. **Funded or Gasless Token Ready**
   - *Condition:* Native XLM balance `> 0` OR `fee_forwarder` sponsorship enabled for the account.
   - *CTA (if incomplete):* `Fund or Enable Gasless` → `/account/funding`
3. **Backup Passkey or Recovery Guardian Added**
   - *Condition:* At least 2 signers registered (e.g., primary key + WebAuthn passkey or recovery guardian).
   - *CTA (if incomplete):* `Add Backup Signer` → `/signers/add`
4. **Spending Limit or Session Policy Configured**
   - *Condition:* At least 1 `spending_limit_policy` or `session_policy` context rule attached.
   - *CTA (if incomplete):* `Configure Policy` → `/policies/new`

### Behavior
- Displays `X / 4 complete` progress bar.
- Completed steps show a checkmark badge and muted label; incomplete steps show an inline action button.
- Clicking **Dismiss** (`×`) hides the widget for the current account; users can re-enable it from Account Settings.
