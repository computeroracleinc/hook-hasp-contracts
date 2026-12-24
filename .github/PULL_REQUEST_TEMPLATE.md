<!--
  Thank you for contributing to hook-hasp-contracts!
  Per CONTRIBUTING.md, non-trivial changes must start with a discussed issue before opening a PR.
  SECURITY NOTICE: Never disclose an unpatched vulnerability in a public PR — report privately per SECURITY.md (superfranky@3k1labs.com).
-->

## Linked Issue

Fixes # <!-- Replace with issue number (or "N/A — trivial typo/link fix" per CONTRIBUTING.md) -->

## Summary & Motivation

<!-- Describe what this PR changes, why it is needed, and any design trade-offs. -->

## Affected Area(s)

- [ ] `latch-smart-account/` or `account-factory/`
- [ ] `latch-verifiers/` (`ed25519`, `p256`, `secp256k1`, `webauthn`)
- [ ] `policies/`, `templates/`, or `fee-forwarder/`
- [ ] `sdk/`, `client/`, or `demo/`
- [ ] `.github/`, `scripts/`, or `deployments/`
- [ ] `docs/` or root documentation

## Verification & Pre-Submission Checklist

<!-- Run these checks locally before marking the PR ready for review (see CONTRIBUTING.md). -->

- [ ] Linked to an approved issue with prior design discussion (or trivial typo/doc fix per `CONTRIBUTING.md`)
- [ ] Workspace formatting verified: `cargo +nightly fmt --all -- --check`
- [ ] Clippy lint passes with zero warnings in changed crate(s): `cargo clippy -- -D warnings` (full: `cargo clippy --all-targets --all-features -- -D warnings`)
- [ ] Unit and integration tests added/updated and passing: `cargo test`
- [ ] Deployable Soroban WASM build verified: `stellar contract build`
- [ ] Rustdoc builds cleanly without warnings: `cargo doc --no-deps`
- [ ] Anti-malware and supply-chain scanner passes: `./scripts/security_malware_check.sh`
- [ ] WASM size impact checked (ran `./scripts/check_wasm_size.sh` against `deployments/wasm-size-baseline.json` or N/A for non-contract changes)
- [ ] Docs updated (`README.md`, crate rustdoc, `docs/`, and ABI artifacts if public interfaces changed)
- [ ] Code conventions & AI-assisted review policy satisfied (human-reviewed line-by-line against `.claude/commands/code-quality.md` and `CONTRIBUTING.md`)

## Security & WASM Size Impact

<!--
  Note any changes to:
  - Authorization boundaries, signers, policies, or upgrade entrypoints
  - Persistent/instance/temporary storage keys or TTL extensions
  - Contract WASM byte size delta (from ./scripts/check_wasm_size.sh) or N/A
  - Breaking ABI/interface changes
-->
