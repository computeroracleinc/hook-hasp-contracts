# Hook-Hasp Studio — Design System & Style Guide

> **Source of truth for all UI tokens and component specifications.**
> Token values live in [`tokens.json`](../tokens/tokens.json) and
> [`tokens.css`](../tokens/tokens.css). Tailwind mappings are in
> [`tailwind-tokens.js`](../tokens/tailwind-tokens.js).
> Run `node design-system/tokens/verify-contrast.js` to verify WCAG AA compliance.

---

## Table of Contents

1. [Themes](#1-themes)
2. [Color Tokens](#2-color-tokens)
3. [Typography](#3-typography)
4. [Spacing & Layout](#4-spacing--layout)
5. [Component Specifications](#5-component-specifications)
   - [Buttons](#51-buttons)
   - [Badges](#52-badges)
   - [Address Pills](#53-address-pills)
   - [Progress Bars](#54-progress-bars)
   - [Callout Banners](#55-callout-banners)
   - [Drawers](#56-drawers)
   - [Modals](#57-modals)
6. [Network Indicators](#6-network-indicators)
7. [Monospace & Address Formatting](#7-monospace--address-formatting)
8. [Motion & Animation](#8-motion--animation)
9. [Accessibility Checklist](#9-accessibility-checklist)

---

## 1. Themes

Hook-Hasp Studio ships **dark as default** (dark navy background, appropriate for a Web3 security dashboard) with an optional light theme.

| Attribute              | Dark (default)  | Light            |
|------------------------|-----------------|------------------|
| `data-theme` value     | `"dark"`        | `"light"`        |
| Canvas                 | `#020617`       | `#f8fafc`        |
| Card surface           | `#0a1120`       | `#ffffff`        |
| Primary text           | `#f1f5f9`       | `#0f172a`        |
| Brand accent (control) | `#8b5cf6`       | `#7c3aed`        |

Switching themes: set `data-theme="light"` on `<html>` or any ancestor element.
All CSS custom properties re-cascade automatically — no JavaScript required for the tokens themselves.

---

## 2. Color Tokens

### 2.1 Surface Hierarchy

Use these tokens in order of depth, from deepest background to most prominent element:

| Token                   | Purpose                                       | Dark        | Light       |
|-------------------------|-----------------------------------------------|-------------|-------------|
| `--color-bg-canvas`     | Full-page background                          | `#020617`   | `#f8fafc`   |
| `--color-bg-base`       | Cards, panels, table rows                     | `#0a1120`   | `#ffffff`   |
| `--color-bg-raised`     | Drawers, popovers, dropdowns                  | `#0f172a`   | `#f1f5f9`   |
| `--color-bg-elevated`   | Tooltips, floating menus                      | `#1e293b`   | `#e2e8f0`   |
| `--color-bg-overlay`    | Modal scrim                                   | rgba        | rgba        |

### 2.2 Border Tokens

| Token                    | Purpose                                      |
|--------------------------|----------------------------------------------|
| `--color-border-subtle`  | Low-contrast dividers between sections       |
| `--color-border-default` | Card borders, input field outlines           |
| `--color-border-strong`  | Focus rings, active separators               |

### 2.3 Text Tokens

All pairs verified ≥ 4.5:1 against their respective canvas.

| Token                    | Role                            | Dark ratio | Light ratio |
|--------------------------|---------------------------------|------------|-------------|
| `--color-text-primary`   | Body text, headings             | 18.4:1 ✓   | 17.1:1 ✓   |
| `--color-text-secondary` | Supporting text, labels         |  7.9:1 ✓   |  9.9:1 ✓   |
| `--color-text-tertiary`  | Placeholders, disabled text     |  4.7:1 ✓   |  7.2:1 ✓   |
| `--color-text-link`      | Interactive links               |  9.4:1 ✓   |  5.7:1 ✓   |
| `--color-text-link-hover`| Hovered links                   | 12.1:1 ✓   |  5.5:1 ✓   |

### 2.4 Semantic Security Statuses

These are the tokens components use to communicate security state. Never use
primitive palette colors directly for status — always use these.

#### `status-safe` — Verified, active, enrolled

Used for: active smart accounts, enrolled passkeys, verified contracts, completed timelocks.

```css
color: var(--color-status-safe-fg);
background: var(--color-status-safe-bg);
border-color: var(--color-status-safe-border);
```

#### `status-warning` — Timelock pending, TTL expiring, requires attention

Used for: active timelocks counting down, session keys nearing expiry, spending limit approaching, pending multisig signature.

```css
color: var(--color-status-warning-fg);
background: var(--color-status-warning-bg);
border-color: var(--color-status-warning-border);
```

#### `status-danger` — Frozen, failed, unverified

Used for: frozen accounts, failed authentication, unverified or undeployed contracts, upgrade-locked accounts, revoked sessions.

```css
color: var(--color-status-danger-fg);
background: var(--color-status-danger-bg);
border-color: var(--color-status-danger-border);
```

#### `status-info` — In progress, informational

Used for: pending transactions, loading states, informational notices.

```css
color: var(--color-status-info-fg);
background: var(--color-status-info-bg);
border-color: var(--color-status-info-border);
```

---

## 3. Typography

### 3.1 Font Families

| Token         | Stack (first available wins)                                             | Use                              |
|---------------|--------------------------------------------------------------------------|----------------------------------|
| `--font-sans` | Inter → system-ui → …                                                   | All UI text                      |
| `--font-mono` | JetBrains Mono → Fira Code → Cascadia Code → Consolas → ui-monospace   | Addresses, hashes, amounts, keys |

### 3.2 Monospace Requirements

**All** of the following must use `--font-mono` with OpenType settings applied:

- Stellar addresses (`C...` or `G...` StrKey)
- 32-byte WASM hashes (hex)
- Ed25519 / P-256 / secp256k1 public keys
- Token amounts and ledger sequence numbers
- Transaction hashes and operation IDs

Required CSS:

```css
font-family: var(--font-mono);
font-variant-numeric: tabular-nums;
font-feature-settings: 'zero' 1, 'ss01' 1;
```

- `tabular-nums` aligns decimal columns without letter-spacing hacks.
- `'zero' 1` renders `0` with a distinguishing slash or dot, never ambiguous with `O`.
- `'ss01' 1` in JetBrains Mono renders `1`, `l`, and `I` with unambiguous serifs.

Apply the `.font-mono` utility class or the `.address` / `.hash` / `.amount` semantic classes (all defined in `tokens.css`).

### 3.3 Type Scale

| Step  | Size       | Weight          | Use                              |
|-------|------------|-----------------|----------------------------------|
| `xs`  | 12px       | regular/medium  | Badge labels, timestamps         |
| `sm`  | 14px       | regular/medium  | Table cells, helper text         |
| `base`| 16px       | regular         | Body text, form inputs           |
| `lg`  | 18px       | semibold        | Card and section titles          |
| `xl`  | 20px       | semibold        | Page subsection headings         |
| `2xl` | 24px       | bold            | Page section headings            |
| `3xl` | 30px       | bold            | Page titles                      |
| `4xl` | 36px       | bold            | Hero / display text              |

---

## 4. Spacing & Layout

Spacing uses a 4px base unit. Prefer named tokens over arbitrary values.

| Token         | Value  | Common uses                                |
|---------------|--------|--------------------------------------------|
| `--space-1`   | 4px    | Icon padding, tight inline gaps            |
| `--space-2`   | 8px    | Badge padding, button icon gap             |
| `--space-3`   | 12px   | Input padding vertical, small card padding |
| `--space-4`   | 16px   | Card padding, form field spacing           |
| `--space-6`   | 24px   | Section spacing, modal padding             |
| `--space-8`   | 32px   | Page section gaps                          |
| `--space-12`  | 48px   | Large section gaps                         |

---

## 5. Component Specifications

All interactive components define five states: **default**, **hover**, **focus-visible**, **disabled**, and **loading**. Error-capable components add an **error** state.

### 5.1 Buttons

#### Variants

| Variant     | Background               | Text                   | Border                   | Use                              |
|-------------|--------------------------|------------------------|--------------------------|----------------------------------|
| `primary`   | `--color-brand-fill`     | `--color-on-brand`     | none                     | Main action per screen           |
| `secondary` | transparent              | `--color-brand`        | `--color-border-default` | Secondary / paired action        |
| `ghost`     | transparent              | `--color-text-primary` | none                     | Tertiary action, icon buttons    |
| `danger`    | `--color-status-danger-fg` (10% opacity) | `--color-status-danger-fg` | `--color-status-danger-border` | Destructive actions |

#### States — Primary button

| State          | Background                                  | Text             | Ring / Border                    |
|----------------|---------------------------------------------|------------------|----------------------------------|
| default        | `--color-brand-fill` (`#7c3aed`)            | `--color-on-brand` | none                           |
| hover          | `--color-brand-fill-hover` (`#6d28d9`)      | `--color-on-brand` | none                           |
| focus-visible  | `--color-brand-fill`                        | `--color-on-brand` | 2px offset ring, `--color-brand` |
| disabled       | `--color-bg-elevated`                       | `--color-text-tertiary` | none                      |
| loading        | `--color-brand-fill` + spinner overlay      | transparent      | none                             |
| error          | n/a — show error callout instead            | —                | —                                |

#### Sizing

| Size | Height | Padding H | Font size | Border radius   |
|------|--------|-----------|-----------|-----------------|
| `sm` | 32px   | 12px      | `--text-sm` | `--radius-md` |
| `md` | 40px   | 16px      | `--text-base` | `--radius-lg` |
| `lg` | 48px   | 20px      | `--text-lg` | `--radius-lg`  |

#### Implementation notes

- Minimum touch target: 44×44px. Use padding to extend visual size to spec while keeping touch target accessible.
- Loading spinner replaces the button label; `aria-busy="true"` and `aria-label` with descriptive text.
- Disabled buttons: `disabled` attribute (not just `aria-disabled`) so they are skipped in tab order.
- All buttons: `cursor: not-allowed` when disabled; `cursor: wait` when loading.

---

### 5.2 Badges

Small inline status indicators. Used in tables, card headers, and address pills.

#### Variants

| Variant   | fg token                      | bg token                      | border token                   |
|-----------|-------------------------------|-------------------------------|--------------------------------|
| `safe`    | `--color-status-safe-fg`      | `--color-status-safe-bg`      | `--color-status-safe-border`   |
| `warning` | `--color-status-warning-fg`   | `--color-status-warning-bg`   | `--color-status-warning-border`|
| `danger`  | `--color-status-danger-fg`    | `--color-status-danger-bg`    | `--color-status-danger-border` |
| `info`    | `--color-status-info-fg`      | `--color-status-info-bg`      | `--color-status-info-border`   |
| `mainnet` | `--color-network-mainnet-fg`  | `--color-network-mainnet-bg`  | `--color-network-mainnet-border`|
| `testnet` | `--color-network-testnet-fg`  | `--color-network-testnet-bg`  | `--color-network-testnet-border`|
| `local`   | `--color-network-local-fg`    | `--color-network-local-bg`    | `--color-network-local-border` |

#### Anatomy

```
┌────────────────────────────────────┐
│  ● FROZEN                          │  ← 1px border, --radius-full
└────────────────────────────────────┘
   ↑ optional dot or icon (8px)
```

- Font: `--text-xs`, `--font-semibold`, `--tracking-widest` (all-caps labels)
- Padding: 2px top/bottom, 8px left/right
- Border radius: `--radius-full` (pill shape)
- Border: 1px solid border token
- Dot indicator: 8px circle in the fg color (optional; omit for compact mode)

#### States

Badges are display-only — they have no interactive states. When a badge label changes live (e.g., a timelock counting down), wrap it in an `aria-live="polite"` region.

---

### 5.3 Address Pills

Render Stellar StrKey addresses (`C...` / `G...` / `S...`) with middle truncation and copy-to-clipboard confirmation.

#### Anatomy

```
┌─────────────────────────────────────────────────────────┐
│  GBXY…K9AB  [copy icon]                                  │
└─────────────────────────────────────────────────────────┘
  ↑ monospace, truncated, with tooltip showing full address
```

#### Truncation rule

Display the first 4 characters + `…` + last 4 characters for inline contexts.
Display the first 6 + `…` + last 6 in expanded or hover contexts.
Full address is always available via tooltip and clipboard.

```
Full:     GBXYABCDEF1234LMNOPQRSTUVWXYZ56789ABCDE1K9AB
Inline:   GBXY…K9AB
Expanded: GBXYAB…1K9AB
```

#### Copy confirmation

1. User clicks copy icon → icon transitions to a checkmark (✓).
2. Checkmark persists for 1500ms, then transitions back to copy icon.
3. Use `--duration-base` (150ms) for the icon crossfade.
4. `aria-label` changes from "Copy address" to "Copied!" during the confirmation window.
5. Clipboard write uses the `navigator.clipboard.writeText()` API.

#### States

| State          | Behavior                                                              |
|----------------|-----------------------------------------------------------------------|
| default        | Truncated address, copy icon visible                                  |
| hover          | Copy icon increases opacity; tooltip with full address appears        |
| focus-visible  | 2px focus ring around pill container                                  |
| copying        | Copy icon → spinner (if clipboard write is async)                    |
| copied         | Copy icon → ✓ checkmark for 1500ms                                   |
| error          | Copy icon → ✗ icon for 1500ms; `aria-label` = "Copy failed"         |

#### CSS

```css
.address-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'zero' 1, 'ss01' 1;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-full);
  padding: var(--space-0_5) var(--space-3);
  cursor: pointer;
  transition: border-color var(--duration-base) var(--ease-default);
}

.address-pill:hover {
  border-color: var(--color-border-strong);
}

.address-pill:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}
```

---

### 5.4 Progress Bars

Used for: timelock countdowns, spending-limit utilization, signing threshold completion, passkey enrollment steps.

#### Anatomy

```
┌────────────────────────────────────────────────────────┐
│ Label                                        3 of 5 ▸  │
│ ████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  │
│ 60%                                                    │
└────────────────────────────────────────────────────────┘
```

Track: `--color-bg-elevated`, height 8px, `--radius-full`
Fill: color determined by value and semantic context (see below)
Corner radii: track and fill both `--radius-full`

#### Fill color by state

| Scenario                               | Fill token                        |
|----------------------------------------|-----------------------------------|
| Normal progress (< 80%)                | `--color-brand`                   |
| Nearing limit / expiry (≥ 80%)         | `--color-status-warning-fg`       |
| At limit / expired / failed            | `--color-status-danger-fg`        |
| Completed (100% enrolled / approved)   | `--color-status-safe-fg`          |
| In progress / loading                  | animated gradient on `--color-brand` |

#### Animated loading state

```css
.progress-bar--loading .progress-bar__fill {
  background: linear-gradient(
    90deg,
    var(--color-brand) 0%,
    var(--color-brand-hover) 50%,
    var(--color-brand) 100%
  );
  background-size: 200% 100%;
  animation: progress-shimmer 1.5s linear infinite;
}

@keyframes progress-shimmer {
  from { background-position: 200% 0; }
  to   { background-position: -200% 0; }
}
```

#### Accessibility

- Render as `<div role="progressbar" aria-valuenow="{n}" aria-valuemin="0" aria-valuemax="100" aria-label="{label}">`.
- Indeterminate loading bars: `aria-valuenow` omitted; `aria-label` describes the in-progress action.

---

### 5.5 Callout Banners

Inline contextual messages — not toast notifications. Used inside cards, drawers, and modal bodies to surface security-relevant information close to the action.

#### Anatomy

```
┌────────────────────────────────────────────────────────────────┐
│  ⚠  Timelock active — this account cannot transact until       │
│     2026-09-15 12:00 UTC.                                      │
│     [Dismiss]                           [View timelock ↗]      │
└────────────────────────────────────────────────────────────────┘
```

Left border: 3px solid border token for the variant.
Background: bg token for the variant.
Icon: 20px, same color as fg token.
Text: `--color-text-primary` for heading, `--color-text-secondary` for body.

#### Variants

| Variant   | Icon     | Semantic use                                                     |
|-----------|----------|------------------------------------------------------------------|
| `safe`    | ✓ check  | Successful enrollment, contract verified                         |
| `warning` | ⚠ triangle| Timelock pending, session expiring, TTL low, multisig incomplete|
| `danger`  | ✕ circle | Frozen account, failed verification, revoked key                 |
| `info`    | ℹ circle | Informational notices, in-progress states                        |

#### States

| State      | Behavior                                     |
|------------|----------------------------------------------|
| default    | Visible with icon, heading, optional body    |
| dismissible| Close (×) button in top-right corner        |
| collapsed  | Only icon + heading visible; expand on click |

```css
.callout {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-4);
  border-radius: var(--radius-lg);
  border-left: 3px solid;
}

.callout--warning {
  background: var(--color-status-warning-bg);
  border-color: var(--color-status-warning-border);
  color: var(--color-status-warning-fg);
}
/* safe / danger / info follow the same pattern */
```

---

### 5.6 Drawers

Slide-in side panels for detailed views — signer details, policy configuration, contract explorer, transaction history.

#### Layout

- Width: 480px (desktop), 100vw (mobile, breakpoint < 640px)
- Background: `--color-bg-raised`
- Border: 1px left border, `--color-border-default`
- Shadow: `--shadow-xl`
- Z-index: `--z-overlay` (300) or `--z-modal` (400) for drawers blocking interaction

#### Anatomy

```
┌────────────────── Drawer (480px) ──────────────────┐
│  ← Back   Signer Details                    [×]    │  ← header, 56px, --color-bg-raised
├────────────────────────────────────────────────────┤  ← --color-border-subtle
│                                                    │
│  Content area — scrollable                         │
│  padding: 24px                                     │
│                                                    │
├────────────────────────────────────────────────────┤  ← --color-border-subtle
│  [Cancel]                        [Save changes]   │  ← footer, 72px, --color-bg-raised
└────────────────────────────────────────────────────┘
```

#### Motion

| Transition    | Enter                                            | Exit                                              |
|---------------|--------------------------------------------------|---------------------------------------------------|
| Transform     | `translateX(100%)` → `translateX(0)`             | `translateX(0)` → `translateX(100%)`              |
| Duration      | `--duration-slow` (300ms)                        | `--duration-moderate` (200ms)                     |
| Easing        | `--ease-out` on enter                            | `--ease-in` on exit                               |

Scrim: `--color-bg-overlay`, fades in `--duration-moderate`.

#### Accessibility

- Focus trapped inside the open drawer.
- `role="dialog"`, `aria-modal="true"`, `aria-labelledby` pointing to drawer title.
- `Escape` closes the drawer.
- Return focus to the trigger element on close.
- Scroll lock on `<body>` while open.

---

### 5.7 Modals

Blocking dialogs for confirmations and critical security decisions — account freeze confirmation, upgrade authorization, emergency recovery, Mainnet transaction sign.

#### Anatomy

```
┌─────────────── Modal (560px max-width) ────────────────┐
│                                              [×]        │  ← header, --color-bg-raised
│  ⚠  Authorize Account Upgrade                          │  ← title, --text-xl, --font-semibold
├────────────────────────────────────────────────────────┤
│                                                        │
│  Content area — not scrollable by default;             │
│  use max-height + overflow-y: auto for long content.   │
│  padding: 24px                                         │
│                                                        │
├────────────────────────────────────────────────────────┤
│  [Cancel]                 [Authorize upgrade →]        │  ← footer, 72px
└────────────────────────────────────────────────────────┘
```

#### Sizing

| Variant  | Max-width | Use                                     |
|----------|-----------|-----------------------------------------|
| `sm`     | 400px     | Simple confirmations, destructive actions|
| `md`     | 560px     | Standard dialogs, form flows            |
| `lg`     | 720px     | Multi-step wizards, contract explorers  |
| `full`   | 100vw     | Mobile full-screen, complex reviewers   |

#### Critical security modals

Modals triggered by **Mainnet** actions or **irreversible** operations (account freeze, upgrade, emergency recovery) must include:

1. A `danger` or `warning` Callout Banner above the action buttons.
2. A Mainnet badge if the transaction targets Mainnet.
3. The primary action button styled as `danger` variant when destructive.
4. A required confirmation input (`type="text"` with `placeholder="Type CONFIRM to proceed"`) for truly irreversible operations.

#### Motion

Entrance: scale `0.95` → `1.0` + opacity `0` → `1`, `--duration-moderate` `--ease-out`.
Exit: scale `1.0` → `0.95` + opacity `1` → `0`, `--duration-base` `--ease-in`.
Scrim: fade in/out `--duration-moderate`.

#### Accessibility

Identical to Drawer: focus trap, `role="dialog"`, `aria-modal="true"`, `Escape` closes, return focus to trigger.

---

## 6. Network Indicators

Always display the active network prominently. Network context must be visible on every screen, not just the network settings page.

| Network  | Display text | fg token                       | bg token                       | Note                              |
|----------|--------------|--------------------------------|--------------------------------|-----------------------------------|
| Mainnet  | `MAINNET`    | `--color-network-mainnet-fg`   | `--color-network-mainnet-bg`   | Rose — heightened risk signal     |
| Testnet  | `TESTNET`    | `--color-network-testnet-fg`   | `--color-network-testnet-bg`   | Violet — clearly not production   |
| Local    | `LOCAL`      | `--color-network-local-fg`     | `--color-network-local-bg`     | Muted — development sandbox       |

### Mainnet Warning Pattern

Any screen where the user signs or submits a Mainnet transaction must include a persistent top-of-page warning banner using the `danger` Callout variant:

```
┌────────────────────────────────────────────────────────────────────────┐
│  🔴 MAINNET — Transactions on this network use real XLM and are       │
│     irreversible. Proceed carefully.                                   │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 7. Monospace & Address Formatting

### Disambiguation matrix

| Character | JetBrains Mono rendering | Why it matters                              |
|-----------|--------------------------|---------------------------------------------|
| `0`       | Slashed zero (`0̸`)       | Avoids confusion with uppercase `O`         |
| `O`       | Open oval                | No serifs that could be mistaken for `0`    |
| `1`       | Serif'd `1` (ss01)       | Clear stem and foot; no confusion with `l`  |
| `l`       | Curved descender         | Distinct from `1` and `I`                   |
| `I`       | Seriffed cap `I`         | Distinct from `1` and `l`                   |

### Address display rules

1. Never display a raw address without monospace font and OpenType settings.
2. Middle-truncate all addresses longer than 12 chars in table cells.
3. Full address always accessible via tooltip or expand control.
4. After copy, verify the clipboard contains the full un-truncated address.
5. When displaying address + network, always show the network badge adjacent to the address.

### WASM hash display

32-byte hashes display as 64 hex characters. Use `--text-xs` or `--text-sm`.
Chunk into groups of 8 characters separated by a thin space (`U+2009`) for readability:

```
e3b0c442 98fc1c14 9afbf4c8 996fb924 27ae41e4 649b934c a495991b 7852b855
```

---

## 8. Motion & Animation

| Duration token     | ms   | Use                                                    |
|--------------------|------|--------------------------------------------------------|
| `--duration-fast`  | 100  | Icon swaps, state dot changes                          |
| `--duration-base`  | 150  | Button hover/active, copy confirmation icon crossfade  |
| `--duration-moderate`| 200| Input focus rings, badge state transitions, scrim fade |
| `--duration-slow`  | 300  | Drawer enter, modal enter, full-panel transitions      |
| `--duration-slower`| 500  | Progress bar fill changes, complex choreography        |

Respect `prefers-reduced-motion`. Provide a no-motion fallback:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

---

## 9. Accessibility Checklist

Run this list before shipping any new UI surface.

### Color & contrast
- [ ] All foreground/background token pairs pass `node design-system/tokens/verify-contrast.js`
- [ ] No information conveyed by color alone (always pair color with shape, label, or icon)
- [ ] Network badge uses both color and text (`MAINNET` label alongside rose color)
- [ ] Status badges use both color and icon/label

### Typography
- [ ] All address / hash / amount text uses `--font-mono` with `tabular-nums` and `'zero' 1, 'ss01' 1`
- [ ] No text below 12px (`--text-xs`) used as the only source of critical information

### Keyboard navigation
- [ ] All interactive elements reachable via Tab in logical order
- [ ] All interactive elements have visible `:focus-visible` ring (2px, `--color-brand`, 2px offset)
- [ ] Drawers and modals trap focus while open and restore focus on close
- [ ] `Escape` closes drawers and modals
- [ ] Disabled elements use the `disabled` HTML attribute (not just `aria-disabled`)

### ARIA
- [ ] Drawers and modals: `role="dialog"`, `aria-modal="true"`, `aria-labelledby`
- [ ] Progress bars: `role="progressbar"`, `aria-valuenow`, `aria-valuemin`, `aria-valuemax`
- [ ] Live regions: status badges that update use `aria-live="polite"`
- [ ] Copy-to-clipboard: `aria-label` updated to reflect "Copied!" confirmation
- [ ] Buttons with icon-only content have `aria-label`
- [ ] Badges with icon-only have `aria-label` or adjacent visible text

### Motion
- [ ] `prefers-reduced-motion` media query applied globally

### Security-critical surfaces
- [ ] Mainnet banner present on all Mainnet-transaction screens
- [ ] Irreversible actions require a typed confirmation (`CONFIRM`)
- [ ] Frozen account state uses `danger` badge + `danger` callout — both not either
