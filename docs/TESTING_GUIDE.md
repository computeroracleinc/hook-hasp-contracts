# Soroban Testing, Fuzzing, and Mutation Testing Guide

This guide covers how to run, author, and debug each of the six verification layers in `hook-hasp-contracts`.

---

## 1. Unit & Integration Tests

Run the full workspace suite or scope to a single crate:

```bash
# Run all workspace tests
cargo test --workspace --locked

# Run tests for a specific crate (package names from Cargo.toml)
cargo test -p smart-account
cargo test -p fee-forwarder
cargo test -p ed25519-verifier
cargo test -p weighted-threshold-policy
```

**When to use:** On every change to contract logic, policies, verifiers, or factory deployment flows.

### `env.mock_all_auths()` vs. Real Cryptographic Signatures

- **`env.mock_all_auths()`**: Bypasses Soroban's host authorization enforcement so tests can focus on business logic, state transitions, and policy composition without constructing real signatures.
  - **Limitation:** It hides bugs in `__check_auth`, `AuthPayload` decoding, context-rule matching, and verifier dispatch.
- **Real cryptographic signature tests**: Construct actual `AuthPayload` structures, sign `payload_hash` with real keys (Ed25519, P-256, secp256k1, WebAuthn), and invoke `do_check_auth` / `__check_auth` without `mock_all_auths()`.
  - **Rule of thumb:** Use `mock_all_auths()` for setup and policy-composition unit tests, and always pair it with real signature tests in verifier suites (`latch-verifiers/*/src/test.rs`) and account auth tests (`latch-smart-account/src/test.rs`).

---

## 2. Property-Based Stateful Fuzzing (`proptest`)

Stateful property tests live in:
- `policies/weighted-threshold-policy/src/fuzz_test.rs`
- `fee-forwarder/src/fuzz_test.rs`

Run them with `cargo test`, optionally overriding the case count or replaying a failing seed:

```bash
# Run proptest suites with default case count
cargo test -p weighted-threshold-policy fuzz_
cargo test -p fee-forwarder fuzz_

# Increase cases for deeper local exploration
PROPTEST_CASES=1000 cargo test -p weighted-threshold-policy fuzz_

# Reproduce a specific failing seed reported by proptest
PROPTEST_SEED="<seed-from-failure-output>" cargo test -p fee-forwarder fuzz_
```

**When to use:** When modifying threshold arithmetic, weight updates, fee calculation, or stateful invariants.

---

## 3. Coverage-Guided Fuzzing

Coverage-guided fuzzing targets the Ed25519 signature/payload parser in `latch-verifiers/ed25519-verifier/fuzz/fuzz_targets/fuzz_ed25519_parser.rs`.

```bash
cd latch-verifiers/ed25519-verifier
cargo +nightly fuzz run fuzz_ed25519_parser -- -max_total_time=60
```

**When to use:** When modifying byte-level parsing, `AuthPayload` deserialization, or verifier input validation.

---

## 4. Mutation Testing (`cargo-mutants`)

Mutation testing is configured in `.cargo/mutants.toml` and automated in `.github/workflows/mutation-testing.yml` for `policies/**`.

```bash
# Run mutation testing locally across all policy crates
cargo mutants --file 'policies/**' --baseline=skip --no-shuffle
```

**Interpreting results:**
- **Caught:** At least one test failed when the mutant was introduced (desired).
- **Missed (surviving mutant):** All tests still passed despite the code change. Inspect `mutants.out/mutants.json` (or `mutants.out/missed.txt`) to see the exact diff, then add a negative or boundary test that kills it.
- **Unviable:** The mutated code did not compile; safely ignored.

**When to use:** Before merging changes to `policies/**` to verify boundary conditions and error paths.

---

## 5. Gas & WASM Size Benchmarks

### CPU & Memory Instruction Benchmarks

Instruction benchmarks live in `latch-smart-account/src/bench.rs` (gated behind the `bench` feature). See [BENCHMARKS.md](BENCHMARKS.md) for scaling curves.

```bash
cargo test -p smart-account --features bench bench_ -- --nocapture
```

### WASM Size Regression Check

Compare compiled release WASM artifacts against `deployments/wasm-size-baseline.json`:

```bash
stellar contract build
./scripts/check_wasm_size.sh
```

**When to use:** When optimizing `__check_auth`, adding dependencies, or changing release build profiles.

---

## 6. TypeScript & Shell Script Self-Tests

### TypeScript (`sdk/` and `client/`)

```bash
# SDK unit tests
cd sdk && npm test

# Client error-parser and multisig workflow tests
cd client && npm test
```

### Shell & Python Script Self-Tests (`scripts/`)

```bash
bash scripts/test_fee_forwarder_treasury_alert.sh
bash scripts/test_license_compliance_check.sh
bash scripts/test_security_malware_check.sh
python3 scripts/test_check_upstream_drift.py
```

For differential testing between the local Soroban SDK host and Soroban Testnet RPC, see [DIFFERENTIAL_TESTING.md](DIFFERENTIAL_TESTING.md).

---

## Common Soroban Test Pitfalls

1. **Ledger sequence & timestamp advancement:** Time-locked, vesting, rate-limit, and session policies depend on `env.ledger().sequence()` or `env.ledger().timestamp()`. Explicitly advance them with `env.ledger().with_mut(|li| { li.sequence_number += ...; li.timestamp += ...; })` rather than assuming state expires automatically.
2. **Auth mocking hiding `__check_auth` bugs:** `env.mock_all_auths()` skips `__check_auth` entirely. Never rely on mocked-auth tests alone to validate signer thresholds, context rules, or signature verification.
3. **Temporary vs. persistent TTL testing:** Soroban `Temporary` storage entries expire when their TTL reaches 0, whereas `Persistent` and `Instance` entries can be archived and restored. Test TTL extension (`extend_ttl`) across ledger jumps to ensure state does not silently vanish.
