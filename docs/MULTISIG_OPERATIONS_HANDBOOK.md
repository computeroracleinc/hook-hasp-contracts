# Multisig Treasury Operations Handbook

Operational guide for deploying, configuring, rotating signers on, and recovering multi-signer **hook-hasp** (`LatchSmartAccount`) treasuries.

For formal cryptographic guarantees of the threshold enforcement model, see [`docs/THRESHOLD_POLICY_SECURITY_PROOF.md`](THRESHOLD_POLICY_SECURITY_PROOF.md). For an end-to-end disconnected-client multisig signing workflow example, see [`client/test/multisig-workflow.test.ts`](../client/test/multisig-workflow.test.ts).

---

## 1. Policy Comparison: `threshold-policy` vs. `weighted-threshold-policy`

| Feature | `threshold-policy` | `weighted-threshold-policy` |
| :--- | :--- | :--- |
| **Model** | Equal-weight M-of-N (`1` vote per signer) | Custom weight per signer + minimum total weight |
| **Factory Auto-Install** | Yes — automatically installed by `account-factory` when `AccountInitParams.threshold` is set | No — must be installed post-deploy via `add_policy` |
| **Key Functions** | `set_threshold`, `get_threshold` | `set_signer_weight`, `set_threshold`, `get_signer_weights`, `get_threshold` |
| **Best For** | Flat committees (e.g., 2-of-3, 3-of-5) | Role-tiered treasuries (e.g., `CEO=100, CTO=75, CFO=75, threshold=150`) |
| **Divergence Risk** | High if signers are removed without updating threshold | High if signers are added/removed without updating weights & threshold |

---

## 2. The Signer-Set-Divergence Footgun

`LatchSmartAccount` stores signers on the account's context rule, while `threshold-policy` and `weighted-threshold-policy` store threshold/weight state separately in the policy contract. Removing a signer from the account **does not** automatically update the policy's threshold or weights.

### Concrete Before / After Example

**Before (3-of-3 Equal Threshold):**
- Signers on `context_rule_id = 0`: `[Alice, Bob, Carol]` (`N = 3`)
- `threshold-policy`: `threshold = 3`

**Unsafe Action (Bricks the Account):**
1. Carol leaves; operators remove Carol from the context rule (`N = 2`).
2. `threshold-policy` still has `threshold = 3`.
3. **Result:** Only 2 signers exist, but 3 signatures are required. **The account is permanently bricked.**

**Safe Action (Update Policy First):**
1. Call `threshold-policy::set_threshold(context_rule_id = 0, threshold = 2)` (so `threshold <= 2`).
2. Now remove Carol (`N = 2`).
3. **Result:** 2-of-2 quorum remains valid and reachable.

The same applies to `weighted-threshold-policy`: if `CEO=100, CTO=75, CFO=75, threshold=150` and the CEO is removed, `CTO + CFO = 150` still meets `150`, but if `CFO` is also removed, `CTO = 75 < 150` bricks the account unless `set_threshold` is lowered first.

---

## 3. Safe Ordered Rotation Runbooks

`LatchSmartAccount` supports timelocked signer proposals (`propose_signer` -> wait `eta` -> `accept_signer`) when `SignerTimelockDelay > 0`, as well as direct `batch_add_signer` / `remove_signer` when no timelock is active.

### 3.1 Adding a New Signer
1. **Propose:** Call `LatchSmartAccount::propose_signer(context_rule_id, SignerAction::Add(new_signer))` -> returns `proposal_id`.
2. **Wait:** Wait until `ledger.timestamp() >= proposal.eta` (inspect via `get_signer_proposal(proposal_id)`).
3. **Execute:** Call `LatchSmartAccount::accept_signer(proposal_id)` to add `new_signer` to the context rule.
4. **Assign Weight (weighted policy only):** Call `weighted-threshold-policy::set_signer_weight(context_rule_id, new_signer, weight)`.
5. **Adjust Threshold:** Call `set_threshold(context_rule_id, new_threshold)` if the quorum should increase (e.g., 2-of-3 -> 3-of-4).

### 3.2 Removing a Compromised or Departing Signer
> [!IMPORTANT]
> Always adjust threshold/weights **before** (or atomically with) removing the signer so quorum never becomes unreachable.

1. **Adjust Policy First:**
   - For `threshold-policy`: ensure `new_threshold <= (current_signers - 1)` via `set_threshold`.
   - For `weighted-threshold-policy`: verify remaining signers' total weight `>= threshold`; if not, lower `threshold` via `set_threshold` first, and optionally zero out the departing signer's weight via `set_signer_weight`.
2. **Propose Removal:** Call `LatchSmartAccount::propose_signer(context_rule_id, SignerAction::Remove(signer_id))`.
3. **Wait & Execute:** Wait until `proposal.eta`, then call `LatchSmartAccount::accept_signer(proposal_id)`.

---

## 4. Emergency Playbooks

### 4.1 Freezing the Account (`pause` / `unpause`)
`LatchSmartAccount` implements `Pausable`. `pause()` and `unpause()` are self-authorized (caller must be the smart account itself via `require_auth()`).
- **Freeze:** Execute a self-call to `pause()` through the account's `execute` entrypoint. While paused, state-mutating operations are blocked.
- **Unfreeze:** Once the incident is resolved and compromised signers are rotated out, execute a self-call to `unpause()`.

### 4.2 Cancelling Unauthorized Pending Proposals
During the timelock window (`ledger.timestamp() < proposal.eta`), any authorized signer set on the account can cancel a malicious or erroneous `SignerProposal`:
- Call `LatchSmartAccount::cancel_signer_proposal(proposal_id)`.
- Verify `get_signer_proposal(proposal_id).status == ProposalStatus::Cancelled`.
- For unauthorized timelock delay reductions, call `cancel_timelock_delay_change()`.

### 4.3 Guardian Fallback Recovery
If primary signers are lost or unresponsive, configured recovery guardians can replace the primary signer set after `inactivity_delay_ledgers` (default: `DEFAULT_RECOVERY_INACTIVITY_DELAY_LEDGERS = 241,920` ledgers, ~14 days):
1. **Check Eligibility:** Confirm `LatchSmartAccount::is_recovery_eligible()` returns `true`.
2. **Compute Digest:** Call `get_recovery_digest(context_rule_id, new_signers, nonce)` (using `get_recovery_nonce()`).
3. **Collect Guardian Signatures:** Gather at least `RecoveryConfig.threshold` distinct guardian signatures over the digest.
4. **Execute Recovery:** Call `LatchSmartAccount::recover_signers(context_rule_id, new_signers, guardian_signatures)`.
5. **Post-Recovery:** Immediately verify and update `threshold-policy` or `weighted-threshold-policy` to match `new_signers`.

---

## 5. Pre-Deployment Multisig Configuration Checklist

- [ ] **Threshold Sizing:** Use at least `2-of-3` for small treasuries and `3-of-5` (or weighted equivalent) for institutional DAOs. Avoid `N-of-N` in production.
- [ ] **Signer Diversity:** Mix signer types across independent failure domains (e.g., hardware-backed WebAuthn/passkey + Ed25519 cold key + P-256/secp256k1).
- [ ] **Timelock Delay:** Configure `set_signer_timelock_delay` with enough lead time (e.g., 24–72 hours) to detect and cancel unauthorized `SignerProposal`s.
- [ ] **Recovery Guardians:** Configure `set_recovery_config` with independent guardians (`MAX_RECOVERY_SIGNERS = 20`) and an `inactivity_delay_ledgers` long enough to prevent premature takeover.
- [ ] **Dry-Run Verification:** Test detached multi-party signing off-chain (see [`client/test/multisig-workflow.test.ts`](../client/test/multisig-workflow.test.ts)) before funding the treasury.
