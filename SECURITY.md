# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in any contract or package in this
repository, please report it privately rather than opening a public issue:

- **Email:** **superfranky@3k1labs.com**
- **GitHub Private Vulnerability Reporting:** Use the repository's **Security
  -> Advisories -> Report a vulnerability** tab.
- **PGP Encryption:** If your report contains sensitive exploit details, you
  may request our PGP public key via email or encrypt to the maintainer key
  published in the repository security advisory contact.

Please include:

- A description of the vulnerability and its potential impact.
- Steps to reproduce, or a proof of concept (PoC) if you have one.
- The affected contract(s) / package(s) and, if known, the affected function(s).

### Response SLAs & Coordinated Disclosure

| Milestone | Target SLA |
|---|---|
| Initial acknowledgment | `< 48 hours` |
| Triage & severity classification | `< 5 business days` |
| Status updates | Every `7 days` until resolution |
| Coordinated disclosure window | `90 days` from acknowledgment (or earlier by mutual agreement once a fix is deployed) |

## Scope

### In-Scope Assets

| Asset / Crate | Category | Network / Status |
|---|---|---|
| `latch-smart-account` | Core Smart Account (`__check_auth`, `upgrade()`, `deploy_contract`) | Testnet / Pre-Mainnet |
| `account-factory/contracts/factory-contract` | Account Factory & salt derivation | Testnet / Pre-Mainnet |
| `latch-verifiers/ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier` | Signature Verifiers | Testnet / Pre-Mainnet |
| `policies/threshold-policy`, `weighted-threshold-policy`, `session-policy`, `parameter-scoped-policy`, `spending-limit-policy`, `multi-token-spending-limit-policy`, `recipient-allowlist-policy`, `rate-limit-policy`, `composite-policy` | Authorization Policies | Testnet / Pre-Mainnet |
| `fee-forwarder` | Gasless Relayer Sponsorship (`admin` / `manager` / `executor`) | Testnet / Pre-Mainnet |
| `templates/timelock-vault`, `templates/vesting-schedule` | User-deployed Reference Templates | Testnet / Pre-Mainnet |
| `sdk/`, `client/` | Off-chain TypeScript SDK & error-parser/client packages | Pre-Mainnet |

### Out-of-Scope Assets

- `demo/` (including `demo/modified-ed25519-verifier` and `demo/webauthn-passkey`) — reference/demo code, never deployed to production.
- `account-factory/contracts/dummy-account`, `account-factory/contracts/dummy-singleton` — test-only fixtures.
- Upstream dependencies (`OpenZeppelin/stellar-contracts`, `soroban-sdk`, Stellar host) — report directly to their respective maintainers, though we appreciate a heads-up if it affects our integration.
- Issues already documented in [`docs/AUDIT_SCOPE.md`](docs/AUDIT_SCOPE.md) under *Known and accepted risks*.

## Soroban Smart-Account Severity Rubric

| Severity | Examples |
|---|---|
| **Critical** | Unauthorized fund theft; bypass of `__check_auth`, `threshold-policy`, or `weighted-threshold-policy`; arbitrary self-upgrade takeover (`upgrade()`); `fee-forwarder` treasury drain. |
| **High** | Permanent account bricking / loss of funds; denial of recovery; signature malleability bypass in any verifier; bypass of `spending-limit-policy`, `session-policy`, or `parameter-scoped-policy`. |
| **Medium** | Temporary DoS of account/relayer operations; griefing of `fee-forwarder` gas sponsorship; incorrect event emission or state-pruning edge cases without direct fund loss. |
| **Low** | Informational findings, gas/TTL optimization issues, or non-exploitable edge cases in off-chain `sdk/` or `client/` helpers. |

## Bug Bounty Program

A formal Bug Bounty Program is specified in [`docs/BUG_BOUNTY_SPEC.md`](docs/BUG_BOUNTY_SPEC.md) and will be activated upon Mainnet launch.

## Status

**Current Status:** Pre-Audit / Testnet (see [`docs/AUDIT_SCOPE.md`](docs/AUDIT_SCOPE.md)).

This project has not yet undergone an external security audit. Treat it as
early-stage software: do not deploy it to hold real value without your own
independent review.

<!-- Post-Audit Status Template (update upon audit completion):
**Audit Status:** Audited by `<Auditor Name>` (commit `<tag/sha>`, `<YYYY-MM-DD>`).
- **Report:** `<link to published audit report>`
- **Findings:** `<X Critical, Y High, Z Medium, W Low — all resolved/acknowledged>`
-->

## Automated Anti-Malware & Supply-Chain Safety Checks

Every push and pull request is gated by automated malware-prevention and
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
- **Dependency & License Gates (`deny.toml`, `cargo-audit`, Dependency Review,
  CodeQL)** — Blocks vulnerable, yanked, unsound, copyleft, or non-crates.io
  dependencies on every PR and weekly scheduled run.
- **Upstream OpenZeppelin Drift & Security Advisory Audit (`scripts/check_upstream_drift.py`)** —
  Continuously monitors upstream `OpenZeppelin/stellar-contracts` for new releases,
  security advisories (GHSA), and patch notifications. Alerts maintainers in CI
  whenever the pinned workspace dependency version drifts or requires an upstream
  security fix.

Contributors should enable the local pre-commit hook once per clone:

```bash
./scripts/install-hooks.sh
```
