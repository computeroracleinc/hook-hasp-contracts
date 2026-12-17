# Network Switcher & Mainnet Guardrails (UI/UX Spec)

This specification defines the persistent environment framing, Network Switcher popover, and Mainnet safety guardrails for Hook-Hasp Studio to prevent cross-network signing mistakes.

## 1. Persistent Environment Framing

| Environment | Top Micro-Stripe | Header Pill | Real-Value Reminder | Testnet Faucet |
|---|---|---|---|---|
| **Mainnet** | None (clean neutral) | Emerald/neutral `MAINNET` badge | Explicit confirmation on first transaction of a session | **Strictly hidden** |
| **Testnet** | `2px` Amber (`#F59E0B`) | `TESTNET • No Real Value` | None | Quick Faucet trigger |
| **Futurenet** | `2px` Violet (`#8B5CF6`) | `FUTURENET • No Real Value` | None | Quick Faucet trigger |
| **Local Standalone** | `2px` Violet (`#8B5CF6`) | `LOCAL • No Real Value` | None | Quick Faucet trigger |

- **Desktop & Mobile**: The `2px` top micro-stripe spans `100vw` at `z-index: 50`; the compact pill remains visible in the top bar on both viewports so users can identify the active network within 1 second.
- **Light & Dark Themes**: Badges use high-contrast foreground/background pairs meeting WCAG AA (`>= 4.5:1`).

## 2. Network Switcher Popover

Clicking the active network pill opens a popover containing:
1. **Environment Selector**: Local Standalone, Futurenet, Testnet, Mainnet.
2. **Live RPC Status**:
   - `Healthy (<latency>ms)` — emerald dot
   - `Degraded` — amber dot
   - `Offline` — red dot
3. **Current Ledger Height**: Live sequence number (e.g., `Ledger #54,120,889`).
4. **View Deployed Contract Addresses**: Opens a modal listing the active network's deployed contract IDs (Smart Account WASM hash, Factory, Verifiers, Policies, Fee Forwarder) sourced from `docs/BUILD.md` / `deployments/`.

## 3. Protective Guardrails

- **Unsaved Draft / Active Batch Cart**: Switching networks while a multisig draft is unsaved or the batch cart is non-empty triggers a blocking confirmation modal (*"Switch to Testnet? Your unsaved multisig draft on Mainnet will be cleared."*).
- **Mainnet First-Transaction Reminder**: On the first signing/submission action per session on Mainnet, display a clear real-value warning banner requiring explicit user acknowledgment.
