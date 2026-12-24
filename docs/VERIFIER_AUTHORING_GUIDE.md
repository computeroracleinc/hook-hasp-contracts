# Cryptographic Verifier Authoring Guide

This guide explains how to implement, test, fuzz, and benchmark new cryptographic verifiers for Latch smart accounts using the EIP-7913-inspired `Verifier` trait from `stellar-accounts`.

## Why New Verifiers Require Zero Changes to `latch-smart-account`

`latch-smart-account` delegates external signature verification through `Signer::External(verifier_address, key_data)`. Because the smart account stores only the verifier contract's `Address` and opaque `key_data: Bytes`, adding a new signature scheme (e.g., BLS12-381, RSA-PSS, Groth16, or Email/DKIM) is **purely additive**:

1. Deploy a new stateless verifier contract implementing `stellar_accounts::verifiers::Verifier`.
2. Register `Signer::External(verifier_address, key_data)` in an account's context rule.
3. No changes to `latch-smart-account` or `factory-contract` are required.

## The `Verifier` Trait & Stateless Singleton Model

Every verifier implements `stellar_accounts::verifiers::Verifier`:

```rust
pub trait Verifier {
    type KeyData: FromVal<Env, Val>;
    type SigData: FromVal<Env, Val>;

    fn verify(e: &Env, hash: Bytes, key_data: Self::KeyData, sig_data: Self::SigData) -> bool;
    fn canonicalize_key(e: &Env, key_data: Self::KeyData) -> Bytes;
    fn batch_canonicalize_key(e: &Env, key_data: Vec<Self::KeyData>) -> Vec<Bytes>;
}
```

### Deployment Model

- **Stateless singleton:** Verifiers hold **no contract storage**, have **no constructor**, and expose **no admin or upgrade entrypoint**.
- **Pure functions:** `verify`, `canonicalize_key`, and `batch_canonicalize_key` are pure functions of their inputs, allowing a single deployed contract instance to be shared safely across all accounts on the network.

## Key & Signature Serialization Conventions

| Verifier | `KeyData` | `SigData` | Hash Handling |
|---|---|---|---|
| `ed25519-verifier` | `BytesN<32>` (raw Edwards point) | `BytesN<64>` (`r \|\| s`) | Raw 32-byte auth hash |
| `p256-verifier` | `BytesN<65>` (`0x04 \|\| X \|\| Y`) | `BytesN<64>` (low-S `r \|\| s`) | Raw 32-byte auth hash |
| `secp256k1-verifier` | `BytesN<65>` (`0x04 \|\| X \|\| Y`) | `BytesN<65>` (`r \|\| s \|\| v`, `v in {0, 1}`) | Raw 32-byte auth hash |
| `webauthn-verifier` | `BytesN<65>` (`0x04 \|\| X \|\| Y`) | WebAuthn assertion struct | Re-hashed per WebAuthn spec |

### Best Practices

- **Prefer fixed-size `BytesN<N>`** for `KeyData` and `SigData` whenever key/signature lengths are fixed. This lets the Soroban host enforce length bounds at deserialization time.
- **Sign the raw 32-byte Soroban auth payload hash** directly unless the protocol itself mandates structured wrapping (as WebAuthn does). Avoid double-hashing.
- **Require canonical encodings** (e.g., uncompressed SEC1 `0x04 || X || Y` for P-256 and secp256k1) and reject compressed or non-canonical variants.
- **Preserve input order** in `batch_canonicalize_key`.

## Security Checklist

1. **Strict length & canonical format validation:**
   - Validate `hash.len() == 32` before calling host crypto primitives.
   - Validate key prefixes/encodings (e.g., `key_data.get(0) == Some(0x04)`) and signature bounds (e.g., `recovery_id <= 1` rather than Ethereum `27`/`28`).
2. **Hash-collision prevention for variable-length keys:**
   - If a scheme supports variable-length `KeyData`, `canonicalize_key` must produce a collision-free canonical byte representation (e.g., length-prefixed or fixed-width) so two distinct keys cannot map to the same canonical bytes.
3. **Signature malleability protection:**
   - Enforce low-S normalization on ECDSA curves (P-256, secp256k1) and canonical S on Ed25519. Soroban's host primitives (`secp256r1_verify`, `secp256k1_recover`, `ed25519_verify`) enforce this natively.
4. **Structured `#[contracterror]` & zero unguarded panics:**
   - Define a `#[contracterror]` enum starting at `= 1` (e.g., `P256VerifierError`, `Secp256k1VerifierError`) and use `panic_with_error!(e, ...)` for input-validation and key-mismatch failures.
   - Never use `unwrap()` or `assert!()` on untrusted `hash`, `key_data`, or `sig_data` bytes.
5. **Use native Soroban Host crypto primitives:**
   - Always prefer `e.crypto()` / `e.crypto_hazmat()` host functions (`ed25519_verify`, `secp256r1_verify`, `secp256k1_recover`, `sha256`, `keccak256`, `bls12_381`) over pure-WASM implementations to minimize CPU and memory budgets.

## Fuzzing Setup (AFL / Honggfuzz)

Every verifier should include an adversarial fuzz target that feeds arbitrary mutated byte sequences into `verify`, `canonicalize_key`, and `batch_canonicalize_key` to guarantee no memory faults or unguarded panics escape the contract boundary.

See [`latch-verifiers/ed25519-verifier/fuzz/fuzz_targets/fuzz_ed25519_parser.rs`](../latch-verifiers/ed25519-verifier/fuzz/fuzz_targets/fuzz_ed25519_parser.rs) for the reference harness pattern:
- Uses `std::panic::catch_unwind(AssertUnwindSafe(|| ...))` around `Env::default()` contract client calls.
- Supports AFL/Honggfuzz stdin execution, file input, and in-memory corpus replay.
- Tests truncated, oversized, and boundary-mutated `hash`, `key_data`, and `sig_data` slices.

## Gas & CPU Benchmarking

- Measure CPU instructions and memory bytes using Soroban's `Env::cost_estimate()` in unit/benchmark tests (see [`latch-smart-account/src/bench.rs`](../latch-smart-account/src/bench.rs) and [`docs/BENCHMARKS.md`](BENCHMARKS.md)).
- Compare your verifier's `verify` cost against `ed25519-verifier` and `p256-verifier` baselines to ensure it fits comfortably within Soroban per-transaction CPU/memory limits.
- Verify WASM binary size against [`deployments/wasm-size-baseline.json`](../deployments/wasm-size-baseline.json).

## Existing Verifier Specs & References

- [`latch-verifiers/ed25519-verifier-spec.md`](../latch-verifiers/ed25519-verifier-spec.md)
- [`latch-verifiers/p256-verifier-spec.md`](../latch-verifiers/p256-verifier-spec.md)
- [`latch-verifiers/secp256k1-verifier-spec.md`](../latch-verifiers/secp256k1-verifier-spec.md)
- [`latch-verifiers/webauthn-verifier-spec.md`](../latch-verifiers/webauthn-verifier-spec.md)
- [`latch-verifiers/email-recovery-verifier-spec.md`](../latch-verifiers/email-recovery-verifier-spec.md)
- [`docs/VERIFIER_USE_CASE_RESEARCH.md`](VERIFIER_USE_CASE_RESEARCH.md)
