# TODO

Tracking known gaps and follow-ups.

## Dependency hygiene

- [ ] **Set up a recurring OZ upstream drift check.** We manually audited
      the pinned `stellar-accounts` version against upstream once this
      session (see memory: `oz_stellar_contracts_drift_check`). Consider
      turning that into a scheduled check (e.g. via the `schedule` skill)
      instead of relying on remembering to do it by hand every few weeks.
      Now that the pin is a real crates.io version (`=0.7.2`) instead of a
      git rev, this is simpler than before — just compare against the
      latest published version and its own audit status.
- [x] **`ed25519-phantom-verifier`'s `assert!()`** (in `verify()`) —
      fixed 2026-08-22 as part of the verifier cleanup pass, alongside the
      crate's rename to `modified-ed25519-verifier`. Now
      `panic_with_error!(ModifiedEd25519VerifierError::InvalidHashLength)`.

## Code conventions (flagged, not yet applied)

- [x] **Retrofit `session-policy` and `factory-contract` to use `emit_*`
      event helpers** instead of inline `.publish(e)` calls, to match the
      target convention documented in `.claude/commands/code-quality.md`
      (marked "target, not yet universal" there). Done via the `emit_*`
      helper retrofit closing #216; `docs/EVENT_INDEXING_SCHEMA.json` now also
      records the previously undocumented `session_revoked` event, and tests
      assert topic symbols and payload fields against it.
- [x] **No test coverage tooling** — added `.github/workflows/coverage.yml` running `cargo-llvm-cov` across all production workspace crates with per-crate line/branch thresholds (`>= 85%` floor, `>= 90%` on core `latch-smart-account`, `factory-contract`, and `fee-forwarder`) and PR summary annotations.

## CI & Supply Chain Security

- [x] **Pin all GitHub Actions to exact full-length commit SHAs.** Tag hijacking prevention:
      all actions across `.github/workflows/` (`codeql.yml`, `rust.yml`, `security-malware.yml`,
      `typos.yml`) are pinned to 40-character commit SHAs, audited and verified by
      `./scripts/security_malware_check.sh`.
- [x] **Gate pull requests against vulnerable dependencies with GitHub Dependency Review.**
      PRs introducing dependencies with moderate or higher security advisories or non-compliant
      licenses are blocked in CI via `actions/dependency-review-action` (`fail-on-severity: moderate`)
      in `.github/workflows/security-malware.yml`.
- [x] **Add pre-commit and CI malware scanner checking for committed native binaries (#92).**
      Integrated `scripts/security_malware_check.sh` and adversarial self-test suite
      `scripts/test_security_malware_check.sh` into `.github/workflows/security-malware.yml`
      and `.githooks/pre-commit` (via `scripts/install-hooks.sh`). Blocks unauthorized
      native binaries (ELF, PE, Mach-O), disguised archives, unvetted WASM files,
      build execution hooks, unsafe host FFI/process execution, obfuscated script droppers,
      Trojan Source Unicode, rogue dependencies, unpinned GitHub Actions, and leaked secrets.
- [x] **CI never verifies the WASM build actually succeeds.** Closed
      2026-09-02: `rust.yml` now has a `wasm-build` job that runs
      `stellar contract build` over the whole workspace (prebuilt stellar-cli
      via the `stellar/stellar-cli` action). The OZ same-name-functions
      concern below turned out not to apply — stellar-cli builds each
      workspace member as a separate `cargo rustc --manifest-path`
      invocation, verified across all 19 crates locally. Original note kept
      for context: `rust.yml` only
      runs `cargo build`/`cargo test` (native/default target) — never
      `stellar contract build`. Tests don't need a compiled WASM artifact to
      run (`soroban-sdk`'s test utilities simulate the host in-process), so
      this passes today even when the actual deployable build would fail —
      we hit exactly this case firsthand (`experimental_spec_shaking_v2`
      failing under plain `cargo build --target wasm32v1-none`, only caught
      by manually running `stellar contract build`). `CONTRIBUTING.md`'s
      checklist makes `stellar contract build` a required manual step before
      opening a PR, so there's a human gate today, just not an automated one.
      **Before adding this to CI**, investigate whether it hits the same
      issue OpenZeppelin's own `stellar-contracts` CI has left unresolved —
      their `generic.yml` has a WASM build step commented out with:
      `"TODO: re-enable this after we find a stable solution to same name
      functions across multiple contracts."` We've only ever built one crate
      at a time (`--package <name>`); unclear whether building all 10 in one
      CI context would hit that same collision. Not urgent — revisit later.

## OSS readiness / contribution surface

Broader goal: get the repo clean, clear, and ready for outside contributors and an audit, with
well-scoped issues for the gaps rather than silent TODOs. Flesh these out into real issues later —
not yet drafted or filed.

- [x] **Re-scope issue #2 ("Implement secp256k1 verifier").** Updated 2026-08-22: the
      `secp256k1-verifier` stub crate has been deleted entirely (verifier cleanup pass), and
      `secp256k1-verifier-spec.md` was refactored with concrete implementation guidance for
      whoever picks this up. Issue body updated to match — not closed, since the underlying
      need still stands.
- [ ] **Draft contribution issues for the remaining verifier kinds** from OZ's EIP-7913-inspired
      `(verifier_address, public_key)` model (`Verifier` trait: `verify(e, hash, key_data,
      sig_data) -> bool`). None of these have issues yet:
      - ~~Secp256r1 (raw ECDSA, e.g. secure-enclave signing)~~ — shipped as
        `latch-verifiers/p256-verifier` (#78, 2026-08); follow-ups tracked in #19/#22/#23.
      - BLS
      - RSA (institutional keys)
      - ZK-proof-based signing
      - Email-based signing
      Each should note it's purely additive — new verifier crates, no changes to the smart account
      or factory core required, since `Signer::External(verifier, key_data)` is already generic.
- [ ] **Broader OSS-readiness audit pass** — docs clarity, contribution-friendliness, remaining
      gaps — once current in-flight work is done. Deliberately deferred, not started.

## Governance docs

- [x] **Update `SECURITY.md`** with post-audit status template, bug bounty scope,
      disclosure SLAs, in-scope/out-of-scope tables, and Soroban severity rubric.
      Done 2026-12-18 via PR for issue #322.
- [x] **Create `docs/BUG_BOUNTY_SPEC.md`** (Immunefi-style) with Safe Harbor clauses,
      payout tier placeholders aligned with Severity Rubric, and scope matching
      `docs/AUDIT_SCOPE.md`. Done 2026-12-18 via PR for issue #322.
- [ ] Revisit the bug-bounty question — **activated** via BUG_BOUNTY_SPEC.md;
      program goes live on Mainnet announcement.
- [x] **`CODEOWNERS` and repository governance automation (#304).** Added
      `.github/CODEOWNERS` mapping contract, verifier, policy, template,
      SDK/client, CI/script, and documentation paths to domain maintainer
      teams, alongside `.github/PULL_REQUEST_TEMPLATE.md`, structured
      `.github/ISSUE_TEMPLATE/` YAML forms (`config.yml` routing security
      reports to `SECURITY.md`), and
      `.github/rulesets/main-branch-ruleset.json`.

## Production readiness (from UPGRADE_PATH.md)

- [x] Smart account's self-authorized `upgrade()` — implemented 2026-08-20,
      built on OZ's `Upgradeable` trait. See `UPGRADE_PATH.md`.
- [ ] Storage migration strategy for a future breaking account change — no
      such change exists yet to migrate, so not decided. See
      `UPGRADE_PATH.md`'s "Still open" section.
- [x] Client-side (web extension / mobile / dApp) UX for surfacing "a new
      account version is available" and walking a user through
      authorizing the upgrade. Designed in `docs/UPGRADE_UX.md`.
- [ ] A test proving an upgrade actually changes behavior, not just that
      the mechanism succeeds — needs a second compiled contract fixture
      to upgrade *to*. Low urgency: OZ's own test suite doesn't test this
      depth either, since the mechanism is a thin, audited host call, not
      custom logic of ours.