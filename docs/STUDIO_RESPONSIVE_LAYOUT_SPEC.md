# Hook-Hasp Studio: Mobile-First Responsive Layout & Signing Sheet Spec

Responsive UI/UX specification for **Hook-Hasp Studio** (`hook-hasp-frontend`), optimizing WebAuthn passkey signing and smart account management for mobile viewports (`360px`–`430px`) while scaling cleanly to tablet (`768px`) and desktop (`1280px+` / `1440px`).

---

## 1. Breakpoints & Layout Grid

| Tier | Viewport Width | Reference Width | Columns & Gutters | Navigation | Primary Container |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Mobile** | `360px` – `767px` | `375px` | 4 cols, `16px` margin, `12px` gutter | Fixed bottom nav bar (`64px` + safe area) | Single-column stacked cards |
| **Tablet** | `768px` – `1279px` | `768px` | 8 cols, `24px` margin, `16px` gutter | Collapsible rail (`72px`) or top tabs | 2-column grid + slide-over sheets |
| **Desktop** | `1280px+` | `1440px` | 12 cols, `32px` margin, `24px` gutter | Persistent left sidebar (`240px`) | Multi-column dashboard + centered modals |

### Overflow & Touch Ergonomics Rules
- **Zero horizontal scroll at `360px`:** All containers use `min-width: 0`, `overflow-x: clip`, and `word-break: break-word` / middle-truncation (`GABC...XYZ9`) for addresses, tx hashes, and raw ScVals.
- **Minimum touch target:** All interactive controls (nav items, buttons, switches, card action triggers, sheet handles) MUST be `>= 44x44px` (`min-height: 44px; min-width: 44px`).
- **Safe-area insets:** Sticky headers, bottom navigation, and bottom sheets MUST apply `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` for iOS Safari / Android Chrome PWAs and in-app browsers.

---

## 2. Navigation & Compact Sticky Header

### Mobile (`360px`–`767px`)
- **Compact Sticky Header (`56px` + `env(safe-area-inset-top)`):**
  - Left: **Network Badge** (e.g., `Testnet` / `Mainnet` pill, `44px` tap target).
  - Right: **Account Switcher** (truncated smart account address + chevron, `>= 44px` height).
- **Bottom Navigation Bar (`64px` + `env(safe-area-inset-bottom)`):**
  - 5 equal-width (`20%`, `>= 44x44px`) thumb-friendly destinations:
    1. `Overview` — Account balance, signers summary, quick send/receive
    2. `Policies` — Active context rules, spending limits, session keys
    3. `Proposals` — Pending multisig / threshold approvals
    4. `Activity` — Transaction & authorization event history
    5. `Security` — Passkeys (WebAuthn), recovery, contract upgrade

### Tablet (`768px`) & Desktop (`1280px+` / `1440px`)
- Bottom navigation bar is hidden (`display: none`).
- Desktop renders a persistent `240px` left sidebar with the 5 primary routes, Network Badge, and Account Switcher; tablet uses a `72px` icon rail expandable to `240px`.

---

## 3. Draggable Bottom Sheets (Signing & Ceremonies)

Desktop centered modals (`max-width: 480px`) convert to **draggable Bottom Sheets** on mobile (`< 768px`), keeping primary actions within natural thumb reach.

### Covered Flows
1. **Transaction Signing** — Operation summary, target contract, method name, simulation status.
2. **Passkey Prompt** — WebAuthn Face ID / Android Biometrics ceremony trigger with clear fallback/cancel.
3. **Batch Review** — Expandable list of batched invocations with per-call status.
4. **Gasless Fee Picker** — Fee forwarder / relayer sponsorship toggle and token fee selector.

### Sheet Anatomy (Mobile)
- **Drag Handle:** `36px x 4px` pill centered inside a `44px`-tall touchable header zone; supports swipe-down-to-dismiss.
- **Scrollable Body:** `max-height: calc(85dvh - 140px)` with `overscroll-behavior: contain`.
- **Sticky Thumb-Zone Footer:**
  - Full-width stacked or 50/50 split buttons (`min-height: 48px`), padded with `calc(16px + env(safe-area-inset-bottom))`.
  - Primary **Approve / Sign with Passkey** action on the right (or top of stack); **Cancel** on the left (or bottom).

---

## 4. Responsive Data Tables -> Stacked Mobile Cards

Wide desktop tables (**Policies**, **Signers**, **Activity Events**) collapse into scannable stacked cards below `768px`:

- **Card Header:** Primary label (e.g., Policy Name, Signer Label/Type, Event Type) + Status Badge.
- **Card Body:** 2-column key-value summary (e.g., `Threshold: 2 of 3`, `Limit: 500 XLM/day`, `Age: 2m ago`).
- **Progressive Disclosure:** Technical fields (full contract addresses, transaction hashes, raw `ScVal` payloads) are collapsed behind a `44px`-tall **"Details"** accordion toggle with copy-to-clipboard buttons (`44x44px`).

---

## 5. Verification Checklist

- [ ] `360px` & `375px` mobile: zero horizontal overflow across all 5 primary routes.
- [ ] `768px` tablet & `1440px` desktop: sidebar/rail, multi-column grids, and modal transitions render cleanly.
- [ ] All buttons, nav tabs, toggles, and disclosure triggers measure `>= 44x44px`.
- [ ] Bottom nav and bottom-sheet footers respect `env(safe-area-inset-bottom)` on iOS Safari and Android Chrome.
