# Counterfactual Account Address Preview & Shareable Multisig Invite UX

Design specification for the **Counterfactual Account Studio** experience, grounded in the deterministic deployment guarantees of [`docs/factory-spec.md`](./factory-spec.md) and [`account-factory/contracts/factory-contract/src/lib.rs`](../account-factory/contracts/factory-contract/src/lib.rs).

---

## 1. Account State Model & Status Pill

Users can receive funds at a deterministic `C...` smart account address before `create_account` is ever called on-chain. The UI must clearly distinguish the two lifecycle states:

| State | Pill Label | Badge Style | Explorer Expectation |
| :--- | :--- | :--- | :--- |
| **Counterfactual (Not Yet On-Chain)** | `Ready to Receive • Deploys on First Send` | Amber/Gold outline, pulsing dot | Block explorers show *"Not yet created"* or *"Contract not found"* until the first outgoing transaction triggers deployment. |
| **Deployed On-Chain** | `Deployed On-Chain` | Emerald/Green solid, check icon | Contract instance is live on Soroban (`AccountRegistry` entry exists); explorer shows contract code and state. |

### Expandable Tooltip Copy (Counterfactual State)

> **Why does the block explorer say "Not yet created"?**
> Your `C...` address is mathematically derived from your signers, threshold, and salt using `get_account_address`. You can safely receive XLM and tokens here right now. The smart account contract is only deployed on-chain when you send your first transaction, saving you deployment fees until you actually use the account.

---

## 2. Canonical Signer Reordering Indicator

Because `factory-contract` canonicalizes and sorts signers before hashing the deployment salt (`docs/factory-spec.md` §8.2), any input order of the same signer set produces the exact same `C...` address.

### Visual & Interaction Spec

- **Header Indicator**: Next to the signer list, display a subtle **lock + sort icon** (`🔒⇅ Canonical Order Locked`) with a brief micro-animation (gentle pulse/shuffle settle) whenever a signer is added, removed, or reordered.
- **Inline Explainer**:
  > *"Signers are automatically sorted by type (`Delegated` → `Ed25519` → `WebAuthn`) and public key before deriving your address. Reordering signers here will always produce the same `C...` address."*
- **Deterministic Salt Field**:
  - Display `account_salt` (32-byte hex) with a **"Regenerate Salt"** action for creating multiple distinct accounts with the same signer set (`docs/factory-spec.md` §4.1, §6.4).
  - Clarify that `account_salt` is a cryptographic multiplicity input, not a display nickname.

---

## 3. Shareable Multisig Setup Invite Card

Allows a founder to draft a multisig account (e.g., 2-of-3 treasury) and share it with co-signers so each co-signer can independently verify the derived `C...` address before funding.

### Card Layout

```text
+---------------------------------------------------------------+
|  Latch Multisig Setup Invite       [Counterfactual • 2 of 3]  |
+---------------------------------------------------------------+
|  Derived Address:  CABC...XYZ9  [Copy]                        |
|                                                               |
|  +-------------+   Threshold: 2 of 3 signers                  |
|  |   QR CODE   |   Salt:      0x4f9a...12c8                   |
|  |  (Invite    |   Signers:                                   |
|  |   URL)      |    1. Ed25519   G...A1 (You / Founder)       |
|  +-------------+    2. Ed25519   G...B2 (Co-signer 1)         |
|                     3. WebAuthn  0x04... (Co-signer 2)        |
|                                                               |
|  [Verify Address Locally]   [Copy Invite Link]                |
+---------------------------------------------------------------+
```

### Co-Signer Verification View

When a co-signer opens the invite link or scans the QR code:

1. **Read-Only Parameter Summary**: Displays the exact `signers` (canonicalized), `threshold`, and `account_salt` encoded in the invite payload.
2. **Independent Address Check**: Calls `get_account_address(params)` against the factory contract (or local SDK) and compares the result to the invited `C...` address, showing a green **`Address Verified — Matches Factory Derivation`** banner.
3. **Safety Warning**: Reminds co-signers not to fund the address if any signer key or threshold looks unfamiliar.

---

## 4. Verification Against `docs/factory-spec.md`

- **Address Determinism (§4.1, §9.1)**: Confirmed that `get_account_address` depends only on canonicalized `signers`, `effective_threshold`, `account_salt`, and `version_tag` (`latch.factory.account.v2`), never on caller/relayer/fee-payer identity.
- **Signer-Order Invariance (§8.2)**: Confirmed signers are sorted by signer-family code (`Delegated = 0x00`, `Ed25519 = 0x01`, `WebAuthn = 0x02`) and key bytes, matching the Canonical Signer Reordering Indicator copy.
- **Explicit Threshold (§6.3)**: Confirmed multisig (`n > 1`) requires an explicit `threshold` in `1..=n`, reflected in the Shareable Setup Card summary.
