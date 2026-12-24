# Hook-Hasp Studio WCAG 2.1 AA Accessibility Specification

This specification defines the WCAG 2.1 Level AA requirements for **Hook-Hasp Studio** (`hook-hasp-frontend`), aligned with the [W3C WAI-ARIA Authoring Practices Guide (APG)](https://www.w3.org/WAI/ARIA/apg/).

---

## 1. Keyboard Interaction Maps & Focus Management

### 1.1 Signing Modal (`role="dialog"`, `aria-modal="true"`)
- **Initial Focus**: Moves to the primary heading or first interactive element (e.g., Passkey / Sign button) on open.
- **Focus Trap**: `Tab` and `Shift+Tab` cycle strictly within the modal's focusable elements. Background content is marked `inert` / `aria-hidden="true"`.
- **Dismissal**: `Esc` closes the modal (unless a critical signing ceremony is in flight, in which case `Esc` triggers a confirmation prompt).
- **Focus Return**: On close or completion, focus returns to the exact trigger element that opened the modal.

### 1.2 Batch Transaction Reorderer (`role="listbox"` or custom reorderable list)
- **Navigation**: `ArrowUp` / `ArrowDown` moves focus between transaction items.
- **Reordering**:
  - `Space` or `Enter` toggles "grabbed" state (`aria-pressed="true"` or `aria-grabbed` pattern via live instructions).
  - While grabbed, `ArrowUp` / `ArrowDown` moves the item up or down in the batch; `Space` / `Enter` drops it; `Esc` cancels and restores original position.
- **Live Announcements**: Every reorder action announces the new position via an `aria-live="polite"` region (e.g., `"Transaction 2 moved to position 1 of 4"`).

### 1.3 Policy Builder Tabs (`role="tablist"`, `role="tab"`, `role="tabpanel"`)
- **Navigation**: `ArrowLeft` / `ArrowRight` moves focus between policy tabs (Threshold, Session, Spending Limit, Allowlist); `Home` / `End` jumps to first/last tab.
- **Activation**: Automatic activation on arrow navigation or `Enter`/`Space` for manual activation; `aria-selected="true"` on active tab, `tabindex="0"` on active tab and `tabindex="-1"` on inactive tabs.
- **Panel**: `Tab` moves focus from the active tab into its `role="tabpanel"` (`aria-labelledby` pointing to the tab).

### 1.4 Network Switcher Menu (`role="menu"`, `role="menuitemradio"`)
- **Trigger**: `Enter`, `Space`, or `ArrowDown` opens the menu and focuses the currently selected network.
- **Navigation**: `ArrowUp` / `ArrowDown` cycles through networks (Testnet, Futurenet, Mainnet, Custom RPC).
- **Selection & Dismiss**: `Enter` / `Space` selects the network (`aria-checked="true"`), closes the menu, and returns focus to the trigger button. `Esc` closes without changing network and returns focus to the trigger.

---

## 2. Screen-Reader Formatting

### 2.1 Stellar Addresses & Contract IDs
- Never force screen readers to read 56-character StrKey strings (`G...` or `C...`) character by character.
- **Visual**: Truncated pill (e.g., `CDLZ...4A9F`).
- **Accessible Name**: `aria-label="Contract address ending in 4 A 9 F"` (or `"Account address ending in X 7 K 2"`), with spaced-out suffix characters so screen readers pronounce each character clearly.
- **Copy Button**: `aria-label="Copy contract address ending in 4 A 9 F"`, updating to `"Copied"` via `aria-live="polite"` on click.

### 2.2 Token Amounts
- Format amounts with explicit units and readable precision: `aria-label="125.50 XLM"` or `"1,000.00 USDC"`.
- Avoid ambiguous symbols alone; pair visual icons with visually hidden text or `aria-label`.

---

## 3. ARIA Live Regions (`aria-live`)

| Event Type | `aria-live` | `role` | Behavior |
| :--- | :--- | :--- | :--- |
| **Toast Errors & Signing Failures** | `assertive` | `alert` | Interrupts immediately so users know a transaction or passkey ceremony failed. |
| **Timelock Security Alerts** | `assertive` | `alert` | Immediate announcement for critical security warnings (e.g., imminent timelock execution or signer removal). |
| **Gasless Relay Stage Transitions** | `polite` | `status` | Announces non-disruptive progress (`"Sponsoring fee..."`, `"Submitted to Soroban RPC..."`, `"Confirmed"`). |
| **Batch Reorder & Copy Feedback** | `polite` | `status` | Announces position changes and clipboard confirmation without interrupting current speech. |

---

## 4. Motion, Contrast, Zoom & Touch Targets

- **Reduced Motion (`prefers-reduced-motion: reduce`)**:
  - **Countdown Rings** (e.g., session expiry, timelock): Replace continuous SVG stroke animations with static progress bars or numeric text updates.
  - **QR Code & Passkey Animations**: Disable pulse/shimmer/bounce effects; render static high-contrast frames.
  - **Modal Transitions**: Replace slide/scale animations with instant opacity/display transitions (`transition-duration: 0.01ms`).
- **High-Contrast & Color**:
  - Maintain minimum `4.5:1` contrast for normal text and `3:1` for large text, icons, and focus rings (`WCAG 1.4.3`, `1.4.11`).
  - Support `forced-colors: active` (Windows High Contrast Mode) using `currentColor` and system focus outlines (`outline: 2px solid Highlight`).
- **200% Browser Zoom (`WCAG 1.4.4`, `1.4.10`)**:
  - All Studio views (Account Dashboard, Policy Builder, Signing Modal, Explorer) must reflow cleanly at 200% zoom (and 320px CSS viewport width) with **zero horizontal overflow**.
- **Touch Targets (`WCAG 2.5.5` / Mobile)**:
  - All interactive buttons, icon-only actions, address pills, and menu items must have a minimum hit area of **`44x44px`**.

---

## 5. Verification & CI Checklist

### 5.1 Automated CI (`axe-core`)
Run `@axe-core/playwright` (or `jest-axe`) in CI against all primary Studio routes and modal states, failing on any `critical` or `serious` violations for:
- `wcag2a`, `wcag2aa`, `wcag21aa`
- `color-contrast`, `aria-required-attr`, `button-name`, `label`, `tabindex`

### 5.2 Manual Screen-Reader Verification (VoiceOver & NVDA)
- [ ] **Signing Modal**: Focus trapped, `Esc` dismisses, focus returns to trigger.
- [ ] **Batch Reorderer**: Keyboard-only reorder works; `aria-live` announces new index.
- [ ] **Policy Builder Tabs**: Arrow keys switch tabs; `Tab` enters active panel.
- [ ] **Network Switcher**: Arrow keys navigate; `Enter` selects; `Esc` closes.
- [ ] **Address Pills**: Screen reader announces `"ending in <4 chars>"` instead of 56 characters.
- [ ] **Live Regions**: Errors/timelock alerts interrupt (`assertive`); relay stages queue (`polite`).
- [ ] **Reduced Motion & Zoom**: Verified at 200% zoom with `prefers-reduced-motion: reduce` enabled.
