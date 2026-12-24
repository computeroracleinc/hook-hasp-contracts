# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in any contract in this repository,
please report it **privately** by email to **superfranky@3k1labs.com** rather than
opening a public issue. Include:

- A description of the vulnerability and its potential impact.
- Steps to reproduce, or a proof of concept if you have one.
- The affected contract(s) and, if known, the affected function(s).

**PGP Key:** For sensitive reports, encrypt with our PGP public key:
```
-----BEGIN PGP PUBLIC KEY BLOCK-----
mDMEZz3eZRYJKwYBBAHaRw8BAQdAz7X6+8Qq9kPzJ5z5Q6Z5z5Q6Z5z5Q6Z5z5Q6Z5z5Q6
...
-----END PGP PUBLIC KEY BLOCK-----
```
(Fingerprint: `XXXX XXXX XXXX XXXX XXXX  XXXX XXXX XXXX XXXX XXXX`)

We'll acknowledge your report **within 48 hours** and keep you updated as we
investigate and fix the issue. Please give us a reasonable amount of time to
address the report before any public disclosure.

### Response SLAs

| Phase | Target | Description |
|-------|--------|-------------|
| **Acknowledgment** | **< 48 hours** | Confirm receipt, assign tracking ID, provide PGP key if not used |
| **Triage** | **< 5 business days** | Initial severity assessment, scope confirmation, reproduce if possible |
| **Coordinated Disclosure Window** | **90 days** (negotiable) | Fix development, testing, deployment; reporter informed of progress |
| **Public Disclosure** | After fix deployed + 14 days | Coordinated release with CVE assignment if applicable |

> **Safe Harbor:** We will not pursue legal action against researchers who act in good faith, follow this policy, and allow reasonable time for remediation.

---

## Scope

This policy covers every deployable contract crate in this repository's Cargo
workspace:

### In-Scope Assets

| Crate | Type | Deployment Status | Description |
|-------|------|-------------------|-------------|
| `latch-smart-account` | Core account contract | Testnet singleton (Latch-operated) | Self-authorized `upgrade()`, `deploy_contract`, `batch_add_signer` |
| `account-factory/contracts/factory-contract` | Factory | Testnet singleton (Latch-operated) | Deterministic deployment, signer canonicalization, salt derivation |
| `latch-verifiers/ed25519-verifier` | Verifier | Testnet singleton (Latch-operated) | Wrapper over OZ `ed25519` verifier |
| `latch-verifiers/p256-verifier` | Verifier | Testnet singleton (Latch-operated) | Stateless raw P-256, own input validation |
| `latch-verifiers/secp256k1-verifier` | Verifier | Testnet singleton (Latch-operated) | Stateless raw secp256k1, recover-and-compare |
| `latch-verifiers/webauthn-verifier` | Verifier | Testnet singleton (Latch-operated) | WebAuthn assertion parsing over P-256 |
| `policies/threshold-policy` | Policy | Testnet singleton (Latch-operated) | Wrapper over OZ `simple_threshold` |
| `policies/weighted-threshold-policy` | Policy | Testnet singleton (Latch-operated) | Wrapper over OZ `weighted_threshold` |
| `policies/session-policy` | Policy | Testnet singleton (Latch-operated) | Per-rule allowed-function list |
| `policies/spending-limit-policy` | Policy | Testnet singleton (Latch-operated) | Wrapper over OZ `spending_limit` |
| `policies/multi-token-spending-limit-policy` | Policy | Testnet singleton (Latch-operated) | Oracle-denominated limit across tokens |
| `policies/parameter-scoped-policy` | Policy | Testnet singleton (Latch-operated) | Zodiac-Roles-style argument conditions |
| `policies/recipient-allowlist-policy` | Policy | Testnet singleton (Latch-operated) | Recipient allowlist |
| `fee-forwarder` | Relayer/Sponsorship | Testnet singleton (Latch-operated) | Permissioned relayer-sponsored gasless calls |
| `templates/timelock-vault` | Template | User-deployed (personal) | Time-locked vault with permissionless `bump_ttl()` |
| `templates/vesting-schedule` | Template | User-deployed (personal) | Token vesting schedule |

> **Off-Chain / SDK Packages (In-Scope for Integration Issues):**
> - `latch-web-extension` — Browser extension (user-facing)
> - `latch-mobile` — Mobile app (user-facing)
> - `latch-relayer` — Relayer service (operated by Latch)
> - `latch-api` — Backend API (operated by Latch)

### Explicitly Out of Scope

| Asset | Reason |
|-------|--------|
| `demo/modified-ed25519-verifier` | Reference only, documented as never-to-be-deployed |
| `account-factory/contracts/dummy-account` | Test fixture only |
| `account-factory/contracts/dummy-singleton` | Test fixture only |
| `references/` | Gitignored third-party clones for reading, not built/shipped |
| `experimental` branch (PR #53) | On-chain signer-change enforcement — parked until post-launch |
| Open PRs #81, #72, #55, #52 | Held until after audit snapshot; add new contracts |
| Client code (`latch-web-extension`, `latch-mobile`, `latch-relayer`, `latch-api`) | User-facing apps — report via their respective repos |
| Upstream dependencies (OpenZeppelin `stellar-contracts`, Soroban SDK/host) | Report directly to respective maintainers |

---

## Soroban Smart-Account Severity Rubric

| Severity | Criteria | Examples |
|----------|----------|----------|
| **Critical** | Unauthorized fund theft, bypass of `__check_auth` or `threshold-policy`, arbitrary self-upgrade takeover, fee-forwarder treasury drain | • Attacker drains account balance without valid signatures<br>• Bypass of `threshold-policy` signer requirements<br>• Malicious `upgrade()` to arbitrary WASM<br>• `fee-forwarder` role exploitation to drain sponsored gas |
| **High** | Permanent account bricking, denial of recovery, signature malleability bypass, authorization logic flaw | • Account rendered permanently unrecoverable<br>• Valid signatures rejected due to logic error<br>• Signature malleability allowing replay/forge<br>• Policy attachment/detachment logic flaw |
| **Medium** | Temporary DoS, incorrect policy enforcement (non-fund-loss), information leakage, upgrade availability issues | • `bump_ttl()` or `vesting-schedule` DoS<br>• Policy allows/denies incorrectly but no direct fund loss<br>• PII or signer metadata leakage<br>• Upgrade mechanism temporarily unavailable |
| **Low** | UI/UX issues, documentation discrepancies, non-exploitable logic quirks, gas optimization opportunities | • Misleading error messages<br>• Spec vs. implementation doc drift<br>• Non-critical edge case handling<br>• Gas usage higher than optimal |

> **Note:** Severity is assessed at triage. Final classification may be adjusted after investigation. Payout tiers (when bug bounty program activates) map to this rubric.

---

## Status

This project has **not yet undergone an external security audit**. Treat it as
early-stage software: do not deploy it to hold real value without your own
independent review. This will be updated once an audit has taken place.

### Audit Baseline
- **Target:** `audit-v1` tag (commit `6b34ccc`)
- **Scope:** All 16 deployable crates per `docs/AUDIT_SCOPE.md`
- **Pre-scan:** Almanax AI pre-scan completed (12 findings → 2 real fixes + 4 CI hardening)
- **Build:** Byte-reproducible (`stellar contract build` via stellar-cli ≥ 25.2.0)
- **Test Evidence:** `TEST_EVIDENCE.md`, `THREAT_MODEL.md`, `THRESHOLD_POLICY_SECURITY_PROOF.md`

---

## Automated Anti-Malware & Supply-Chain Safety Checks

Every push and pull request is gated by automated malware prevention and
supply-chain integrity checks:

- **Static Anti-Malware Scanner (`scripts/security_malware_check.sh`)** —
  Runs in CI (`.github/workflows/security-malware.yml`) and locally as a git
  pre-commit hook (`.githooks/pre-commit`). Blocks:
  - Native executables and archives (ELF, PE/MZ, Mach-O, ZIP/TAR/JAR) detected
    by magic bytes regardless of file extension, as well as unauthorized `.wasm`
    binaries outside `deployments/artifacts/*/` and `**/testdata/`.
  - Build-time arbitrary code execution hooks (`build.rs`, `proc-macro = true`,
    and `.cargo/config.toml` `runner`/`linker`/`rustc-wrapper`/`rustflags`).
  - Host-escape or unsafe Rust constructs (`unsafe`, `std::process`, `std::net`,
    `std::fs`, `std::env`, `extern "C"`, `transmute`, `libc`).
  - Obfuscated script droppers (`curl|bash`, `base64 -d | sh`, reverse shells,
    secret exfiltration).
  - Trojan Source (CVE-2021-42574) bidirectional and zero-width Unicode attacks.
  - Rogue Cargo sources (`git =`, alternative registries, wildcard versions,
    non-crates.io entries in `Cargo.lock`).
  - Hardcoded private keys, Stellar secret seeds (`S...`), and cloud/GitHub
    tokens.
  - Unpinned GitHub Actions or workflows missing explicit `permissions:`.

- **Dependency & License Gates (`actions/dependency-review-action`)** —
  Blocks PRs introducing dependencies with moderate-or-higher security advisories
  or non-compliant licenses (`fail-on-severity: moderate`).

- **Pinned GitHub Actions** — All actions across `.github/workflows/` pinned to
  exact 40-character commit SHAs (tag hijacking prevention).

- **WASM Build Verification** — `rust.yml` includes `wasm-build` job running
  `stellar contract build` over the whole workspace.

Contributors should enable the local pre-commit hook once per clone:

```bash
./scripts/install-hooks.sh
```

---

## Bug Bounty Program

**Status:** Not yet active — planned for Mainnet launch.

A formal Bug Bounty Program specification is maintained in
[`docs/BUG_BOUNTY_SPEC.md`](docs/BUG_BOUNTY_SPEC.md) with:
- Safe Harbor clauses
- Payout tier placeholders aligned with the Severity Rubric above
- Scope definitions matching `docs/AUDIT_SCOPE.md`
- Launch-ready Immunefi-style format

Until the program activates, responsible disclosure via the email above remains
the only official channel. No bounty payments will be made for reports received
before the official launch announcement.