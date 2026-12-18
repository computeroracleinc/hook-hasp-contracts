# Hook-Hasp Studio — Design System

This package contains the complete design token specification and visual style guide for
Hook-Hasp Studio: the Web3 dashboard covering biometric passkey enrollment, multisig governance,
gasless fee sponsorship, and emergency account recovery.

## Contents

```
design-system/
├── tokens/
│   ├── tokens.json          # Source-of-truth token definitions (W3C Design Token format)
│   ├── tokens.css           # CSS custom properties for direct browser use
│   ├── tailwind-tokens.js   # Tailwind CSS v3/v4 theme extension
│   └── verify-contrast.js   # WCAG 2.1 AA automated contrast checker
└── docs/
    └── STYLE_GUIDE.md       # Full component spec, typography, motion, and a11y rules
```

## Quick start

### CSS (vanilla / any framework)

```html
<link rel="stylesheet" href="design-system/tokens/tokens.css" />
<!-- Default: dark theme. Add data-theme="light" to <html> for light. -->
```

### Tailwind CSS

```js
// tailwind.config.js
const { hookHaspTokens } = require('./design-system/tokens/tailwind-tokens');
module.exports = {
  theme: { extend: hookHaspTokens },
};
```

## Run the contrast verifier

```bash
node design-system/tokens/verify-contrast.js
```

All 46 foreground/background token pairs must pass WCAG 2.1 AA (≥ 4.5:1) before shipping.
The script exits 0 on full pass, 1 if any pair fails.

## Design decisions

### Dark-first

Hook-Hasp Studio's primary audience is developers and power users working in a security-sensitive
Web3 context. Dark mode is the default; it reduces eye strain during extended sessions and makes
security-state colors (rose for danger, amber for warning, emerald for safe) pop against the deep
navy canvas without competing with ambient UI chrome.

### Semantic security palette

Standard UI design systems use `success / warning / error`. This system extends that model with
names that map directly to on-chain security states:

- `status-safe` — verified contracts, enrolled signers, completed timelocks
- `status-warning` — active timelocks counting down, expiring TTLs, pending multisig
- `status-danger` — frozen accounts, failed auth, unverified/undeployed contracts
- `status-info` — in-progress transactions, informational notices

Network context (Mainnet vs. Testnet) gets its own separate tokens — rose for Mainnet (high-stakes
real-asset environment) and violet for Testnet (non-production) — so the two can never be
confused visually.

### Monospace address rendering

Stellar addresses (`C...` / `G...`) and 32-byte WASM hashes are security-critical. A single
transposed character is a lost transaction. The monospace token stack (`JetBrains Mono → Fira Code
→ Cascadia Code → Consolas → system monospace`) with `font-feature-settings: 'zero' 1, 'ss01' 1`
eliminates all ambiguous glyph pairs (`0`/`O`, `1`/`l`/`I`). `tabular-nums` aligns decimal
columns in token-amount tables without letter-spacing hacks.

## WCAG 2.1 AA verification

All 46 token pairs tested across both dark and light themes pass ≥ 4.5:1 contrast ratio.
See [`docs/STYLE_GUIDE.md § Accessibility Checklist`](docs/STYLE_GUIDE.md#9-accessibility-checklist)
for the full manual checklist to run before shipping any new UI surface.

## Relationship to `hook-hasp-frontend`

These tokens are the shared specification layer. The `hook-hasp-frontend` repository imports
`tokens.css` and `tailwind-tokens.js` directly. Component implementations (React / Svelte / Vue
atoms) live in that repo; this repo owns the token values and the written spec those components
must conform to.
