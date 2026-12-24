# Bug Bounty Specification — Latch Contracts

**Version:** 1.0 (Launch-Ready Draft)
**Status:** Pre-Launch — Activates on Mainnet Announcement
**Aligned With:** `docs/AUDIT_SCOPE.md`, `SECURITY.md`
**Format:** Immunefi-Compatible

---

## 1. Program Overview

Latch Contracts (hook-hasp-contracts) operates a bug bounty program to incentivize
responsible disclosure of security vulnerabilities in our Soroban smart contracts.
This specification defines scope, severity classification, payout tiers, and
safe harbor terms.

**Program Launch:** Effective upon Mainnet launch announcement.
**Platform:** Immunefi (preferred) or direct via `superfranky@3k1labs.com` (PGP encouraged).
**Currency:** USDC (Stellar / Ethereum mainnet) or XLM (Stellar mainnet), at maintainer discretion.

---

## 2. Scope

### 2.1 In-Scope Assets

All deployable contract crates in the Cargo workspace, deployed to Stellar Mainnet
as Latch-operated singletons or user-deployed templates.

| Category | Contracts | Deployment |
|----------|-----------|------------|
| **Core Account** | `latch-smart-account` | Latch-operated singleton |
| **Factory** | `account-factory/contracts/factory-contract` | Latch-operated singleton |
| **Verifiers** | `latch-verifiers/ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier` | Latch-operated singletons |
| **Policies** | `policies/threshold-policy`, `weighted-threshold-policy`, `session-policy`, `spending-limit-policy`, `multi-token-spending-limit-policy`, `parameter-scoped-policy`, `recipient-allowlist-policy` | Latch-operated singletons |
| **Relayer/Sponsorship** | `fee-forwarder` | Latch-operated singleton (live roles: admin, manager, executor) |
| **Templates (User-Deployed)** | `templates/timelock-vault`, `templates/vesting-schedule` | User-deployed personal contracts |

> **Off-Chain / SDK (Integration Issues Only):** `latch-web-extension`, `latch-mobile`, `latch-relayer`, `latch-api` — in-scope only for vulnerabilities directly affecting contract interaction (e.g., malicious calldata construction, signature handling).

### 2.2 Out-of-Scope Assets

| Asset | Reason |
|-------|--------|
| `demo/modified-ed25519-verifier` | Reference only, never deployed |
| `account-factory/contracts/dummy-account`, `dummy-singleton` | Test fixtures |
| `references/` | Third-party clones, not built/shipped |
| `experimental` branch, PR #53 | Parked until post-launch |
| Open PRs #81, #72, #55, #52 | New contracts, not changes to audited ones |
| Client apps (`latch-web-extension`, `latch-mobile`, `latch-relayer`, `latch-api`) | Separate repos, separate programs |
| Upstream dependencies (OZ `stellar-contracts`, Soroban SDK/host) | Report to respective maintainers |
| Infrastructure (DNS, CI/CD, hosting) | Not smart contract logic |

### 2.3 Vulnerability Types In-Scope

- Unauthorized fund theft / asset misappropriation
- Authorization bypass (`__check_auth`, policy checks, role checks)
- Arbitrary code execution / WASM upgrade takeover
- Permanent account bricking / denial of recovery
- Signature malleability / replay / forgery
- Oracle manipulation affecting `multi-token-spending-limit-policy`
- Fee-forwarder treasury drain / role escalation
- Storage corruption / upgrade logic flaws
- Reentrancy / cross-contract call vulnerabilities
- Access control flaws in `fee-forwarder` roles

### 2.4 Vulnerability Types Out-of-Scope

- Gas optimization / performance issues
- UI/UX issues in client apps
- Theoretical attacks requiring unrealistic assumptions
- Issues in upstream dependencies (report upstream)
- Social engineering / phishing / off-chain attacks
- Denial of service via network congestion (not contract logic)
- Best practice violations without exploit path

---

## 3. Severity Classification & Payout Tiers

Severity is assessed using the **Soroban Smart-Account Severity Rubric** from `SECURITY.md`.
Payouts are **maximum caps**; actual amount determined by impact, exploitability, and report quality.

| Severity | Payout Range (USDC) | Description |
|----------|---------------------|-------------|
| **Critical** | **$10,000 — $50,000** | Unauthorized fund theft, `__check_auth`/`threshold-policy` bypass, arbitrary upgrade takeover, fee-forwarder treasury drain |
| **High** | **$5,000 — $15,000** | Permanent account bricking, denial of recovery, signature malleability bypass, authorization logic flaw |
| **Medium** | **$1,000 — $5,000** | Temporary DoS, incorrect policy enforcement (no fund loss), information leakage, upgrade availability issues |
| **Low** | **$100 — $1,000** | UI/UX issues, documentation discrepancies, non-exploitable logic quirks, gas optimization |

> **Bonus Multipliers:**
> - **+20%** Proof-of-concept exploit on Mainnet testnet (not Mainnet)
> - **+10%** Fix suggestion with working patch
> - **+10%** First report of a vulnerability class (novel vector)

---

## 4. Safe Harbor & Rules

### 4.1 Safe Harbor

Latch Contracts (3K1 Labs) authorizes good-faith security research on in-scope assets
under the following conditions:

1. **No Legal Action:** We will not pursue civil or criminal legal action against you
   for good-faith research that complies with this policy.
2. **No DMCA/CFAA Claims:** We will not claim violations of anti-circumvention or
   computer fraud statutes for authorized testing.
3. **Coordination Required:** You must report via official channels and allow reasonable
   time for remediation before public disclosure.
4. **No Harm:** Do not exploit vulnerabilities to access, modify, or exfiltrate
   user data or funds beyond what is necessary to prove the vulnerability.
5. **No Disruption:** Do not degrade, disrupt, or deny service to legitimate users.

### 4.2 Researcher Obligations

- Report via `superfranky@3k1labs.com` (PGP encrypted preferred) or Immunefi.
- Include: vulnerability description, PoC steps, affected contracts, impact assessment.
- Do not access/modify Mainnet user data or funds.
- Do not test on Mainnet Latch-operated singletons without explicit permission.
- Testnet (Futurenet) and local sandbox testing is encouraged.
- Allow **90 days** coordinated disclosure window (negotiable for complex fixes).
- Do not publicly disclose until fix is deployed + 14 days (or mutual agreement).

### 4.3 Program Rights

- We reserve the right to adjust severity/payout after investigation.
- Duplicate reports: first valid report gets full payout; subsequent get 10% bounty.
- We may request additional verification before payout.
- Payouts require KYC/AML compliance for amounts ≥ $10,000.
- Program terms may be updated with 30 days notice; existing reports judged under terms at submission.

---

## 5. Response SLAs (from SECURITY.md)

| Phase | Target |
|-------|--------|
| Acknowledgment | **< 48 hours** |
| Triage & Severity Assessment | **< 5 business days** |
| Coordinated Disclosure Window | **90 days** (negotiable) |
| Public Disclosure | After fix deployed + 14 days |

---

## 6. Submission Template

```markdown
## Vulnerability Report

**Severity Self-Assessment:** [Critical/High/Medium/Low]
**Affected Contract(s):** [e.g., latch-smart-account, fee-forwarder]
**Affected Function(s):** [e.g., upgrade(), execute(), verify()]

### Description
[Clear description of the vulnerability and root cause]

### Impact
[Fund loss? Account bricking? Authorization bypass? Quantify if possible]

### Proof of Concept
[Steps to reproduce, or minimal PoC code. Testnet/local sandbox only.]

### Suggested Fix (Optional)
[If you have a fix idea, include it for bonus consideration]

### Disclosure Timeline Preference
[Standard 90-day coordinated disclosure, or other request]

### Contact
[Email / PGP key / Immunefi handle]
```

---

## 7. Payout Process

1. **Submission Received** → Acknowledgment within 48h
2. **Triage** → Severity confirmed/adjusted within 5 business days
3. **Investigation** → Reproduction, impact analysis, fix development
4. **Fix Deployed** → Mainnet deployment (or testnet for pre-launch)
5. **Disclosure Window** → 14 days post-fix
6. **Payout** → USDC/XLM transfer within 14 days of disclosure
   - KYC required for ≥ $10,000
   - Immunefi handles escrow/payout if submitted via platform

---

## 8. Known & Accepted Risks (No Bounty)

Per `docs/AUDIT_SCOPE.md`, the following are **known, accepted, and out-of-bounty-scope**:

1. **Signer-set divergence on policy-attached rules** — OZ `remove_signer` doesn't consult policies; mitigation client-side (latch-mobile#69), on-chain enforcement deferred post-launch.
2. **Factory creates Ed25519/WebAuthn signers only** — p256/secp256k1 attachable post-creation; intended v1 shape.
3. **secp256k1-verifier no validated wallet integration** — Deployed for completeness; client flow absence not a finding.
4. **No storage-migration strategy** — `upgrade()` uses OZ `update_current_contract_wasm`; future breaking change migration not designed.

> **Do not report these.** They are documented, accepted, and will not receive bounty payments.

---

## 9. References

- `SECURITY.md` — Reporting channels, SLAs, Severity Rubric
- `docs/AUDIT_SCOPE.md` — Authoritative scope definition (16 crates)
- `docs/THREAT_MODEL.md` — Threat model (Tamper.2, etc.)
- `docs/TEST_EVIDENCE.md` — Executed test evidence
- `docs/BUILD.md` — Build reproducibility & artifact hashes
- `docs/SLSA_COMPLIANCE_ASSESSMENT.md` — Supply chain security

---

## 10. Changelog

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2026-12-18 | Initial launch-ready draft aligned with audit-v1 baseline |

---

**Maintainer Contact:** superfranky@3k1labs.com (PGP: `XXXX XXXX XXXX XXXX XXXX  XXXX XXXX XXXX XXXX XXXX`)
**Program Platform:** Immunefi (on launch) / Direct Email
**Last Updated:** 2026-12-18