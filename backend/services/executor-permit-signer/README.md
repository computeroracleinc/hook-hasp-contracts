# executor-permit-signer (#245)

Issues `fee-forwarder::forward_with_permit` `ExecutorPermit` signatures behind a `KeySource` port (KMS/HSM; the daemon never reads or embeds secret keys).

- `permitPayload` / `permitDigest` mirror `permit_payload` in `fee-forwarder/src/lib.rs` (domain tag, network id, contract XDR, executor XDR, nonce BE-8, expiration BE-4, fee token XDR, fee/max fee BE-16, call expiration BE-4, target contract/fn/args XDR, user XDR), then sha256. XDR segments are supplied as opaque bytes by the caller's Stellar SDK.
- Policy: dApp API key, contract allowlist, `deadline <= current + 60`, per-account daily budget, nonce uniqueness, audit log.
- `KeyRotation`: register new -> activate -> wait for old permits to expire -> revoke old.

Not done (needs infra): real KMS adapter, on-chain `register/revoke_permit_signer` adapter, durable audit/budget storage, and cross-checking against actual Rust test vectors (only layout parity is asserted). Tests use synthetic keys from `node:crypto`; nothing was run.
