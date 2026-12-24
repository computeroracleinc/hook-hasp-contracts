# Mainnet Launch Readiness & Cryptographic Verification Checklist

Pre-flight sign-off checklist for transitioning Latch Contracts v1 from Testnet to Stellar Mainnet. Every gate below must be marked **PASS** with an assigned owner and verifiable evidence before Mainnet deployment.

---

## Gate 1: Audit & Formal Verification

- [ ] **External Audit Closure** — All findings against [`docs/AUDIT_SCOPE.md`](AUDIT_SCOPE.md) closed and verified by the external audit team.
  - **Owner:** Security Lead
  - **Evidence:** [`docs/AUDIT_SCOPE.md`](AUDIT_SCOPE.md), [`docs/THREAT_MODEL.md`](THREAT_MODEL.md)
- [ ] **Zero Open Critical / High Findings** — No unresolved Critical or High severity issues remain in any in-scope crate.
  - **Owner:** Security Lead
  - **Evidence:** [`docs/TEST_EVIDENCE.md`](TEST_EVIDENCE.md)
- [ ] **Automated Pre-Scan Triage Complete** — All Almanax and Scout findings resolved or formally accepted.
  - **Owner:** Protocol Lead
  - **Evidence:** [`docs/almanax-triage.md`](almanax-triage.md), [`docs/scout-triage.md`](scout-triage.md)
- [ ] **Zero `unwrap()` / Bare `panic!` in Production Contracts** — Confirmed across all deployable crates; formal threshold invariants verified.
  - **Owner:** Protocol Lead
  - **Evidence:** [`docs/THRESHOLD_POLICY_SECURITY_PROOF.md`](THRESHOLD_POLICY_SECURITY_PROOF.md), [`.github/workflows/rust.yml`](../.github/workflows/rust.yml)

---

## Gate 2: Reproducible Build & Supply Chain

- [ ] **Bit-for-Bit Reproducible WASM Build** — `Dockerfile.reproducible` build matches canonical deployment artifacts SHA-256 hashes.
  - **Owner:** Release Manager
  - **Evidence:** [`Dockerfile.reproducible`](../Dockerfile.reproducible), [`scripts/build-reproducible.sh`](../scripts/build-reproducible.sh), [`scripts/verify-artifacts.sh`](../scripts/verify-artifacts.sh), [`docs/BUILD.md`](BUILD.md)
- [ ] **Dependency & License Compliance (`cargo-deny`)** — Zero banned, copyleft, or non-crates.io dependencies.
  - **Owner:** Release Manager
  - **Evidence:** [`deny.toml`](../deny.toml), [`docs/CARGO_DENY_SUPPLY_CHAIN_AUDIT.md`](CARGO_DENY_SUPPLY_CHAIN_AUDIT.md)
- [ ] **Vulnerability & Malware Gates (`cargo-audit` & Static Scanner)** — Zero known advisories and clean static anti-malware scan.
  - **Owner:** Security Lead
  - **Evidence:** [`docs/cargo-audit-ci.md`](cargo-audit-ci.md), [`scripts/security_malware_check.sh`](../scripts/security_malware_check.sh), [`.github/workflows/security-malware.yml`](../.github/workflows/security-malware.yml)
- [ ] **SLSA Level 3 & Signed Release Tag** — Provenance assessment reviewed and Mainnet release tag signed with Cosign.
  - **Owner:** Release Manager
  - **Evidence:** [`docs/SLSA_COMPLIANCE_ASSESSMENT.md`](SLSA_COMPLIANCE_ASSESSMENT.md)

---

## Gate 3: Canonical Mainnet Deployment

- [ ] **Exact 5-Step Singleton Deployment Order** — Executed in canonical sequence:
  1. Upload WASM binaries (`latch-smart-account`, templates)
  2. Deploy 4 verifiers (`ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier`)
  3. Deploy 7 policies (`threshold`, `weighted-threshold`, `session`, `spending-limit`, `multi-token-spending-limit`, `parameter-scoped`, `recipient-allowlist`)
  4. Deploy `factory-contract` with immutable constructor arguments (account WASM hash, verifiers, threshold policy)
  5. Deploy `fee-forwarder` and call `enable_fee_token` for Mainnet fee assets
  - **Owner:** Deployment Lead
  - **Evidence:** [`docs/BUILD.md`](BUILD.md), [`docs/factory-spec.md`](factory-spec.md)
- [ ] **Immutable Factory & WASM Hash Verification** — On-chain WASM hashes and factory constructor parameters verified against release artifacts.
  - **Owner:** Deployment Lead
  - **Evidence:** [`scripts/verify_wasm_hashes.sh`](../scripts/verify_wasm_hashes.sh)
- [ ] **`fee-forwarder` Multisig Role Separation** — `admin` and `manager` roles assigned to separate Mainnet multisig addresses (no single EOA).
  - **Owner:** Governance Lead
  - **Evidence:** [`docs/AUDIT_SCOPE.md`](AUDIT_SCOPE.md), [`fee-forwarder/src/lib.rs`](../fee-forwarder/src/lib.rs)

---

## Gate 4: Infrastructure & Monitoring

- [ ] **HA Soroban RPC Pool** — Multi-provider Mainnet Soroban RPC endpoints configured with automatic failover.
  - **Owner:** Infrastructure Lead
  - **Evidence:** Deployment runbook / RPC health dashboard
- [ ] **`latch-relayer` KMS Executors** — Relayer executor keys provisioned in hardware-backed KMS and registered in `fee-forwarder`.
  - **Owner:** Infrastructure Lead
  - **Evidence:** [`fee-forwarder/src/lib.rs`](../fee-forwarder/src/lib.rs)
- [ ] **Prometheus Alerts & Treasury Monitoring** — Fee-forwarder treasury balance alerts and event indexing active.
  - **Owner:** Infrastructure Lead
  - **Evidence:** [`scripts/fee_forwarder_treasury_alert.sh`](../scripts/fee_forwarder_treasury_alert.sh), [`docs/EVENT_INDEXING_SCHEMA.json`](EVENT_INDEXING_SCHEMA.json)
- [ ] **Singleton TTL Keepalive Active** — Scheduled Mainnet TTL extension configured for all deployed singletons.
  - **Owner:** Infrastructure Lead
  - **Evidence:** [`.github/workflows/singleton-ttl-keepalive.yml`](../.github/workflows/singleton-ttl-keepalive.yml), [`scripts/keepalive_singletons.sh`](../scripts/keepalive_singletons.sh), [`deployments/ttl-targets.json`](../deployments/ttl-targets.json)

---

## Gate 5: Frontend & SDK Verification

- [ ] **Mainnet Contract Manifest Verified** — SDK and client manifests updated with canonical Mainnet contract IDs and WASM hashes.
  - **Owner:** SDK Lead
  - **Evidence:** [`sdk/src/index.ts`](../sdk/src/index.ts), [`sdk/src/smart-account.ts`](../sdk/src/smart-account.ts)
- [ ] **Mainnet Warning Guardrails** — Production UI/SDK prompts and transaction simulation guardrails enabled for Mainnet network passphrase.
  - **Owner:** SDK Lead
  - **Evidence:** [`sdk/src/session-simulator.ts`](../sdk/src/session-simulator.ts)
- [ ] **WebAuthn Production RP ID** — `webauthn-verifier` and client passkey configuration bound to the production relying-party domain.
  - **Owner:** SDK Lead
  - **Evidence:** [`latch-verifiers/webauthn-verifier-spec.md`](../latch-verifiers/webauthn-verifier-spec.md)

---

## Gate 6: Incident Response & Bug Bounty

- [ ] **On-Call Rotation Staffed** — 24/7 engineering and security on-call rotation active for Mainnet launch window.
  - **Owner:** Operations Lead
  - **Evidence:** On-call schedule
- [ ] **Emergency Pause & Upgrade Drill Passed** — Simulated incident response, `fee-forwarder` executor revocation, and account upgrade path tested.
  - **Owner:** Security Lead
  - **Evidence:** [`docs/UPGRADE_PATH.md`](UPGRADE_PATH.md)
- [ ] **Disclosure Channels Live** — Vulnerability reporting email and scope published and monitored.
  - **Owner:** Security Lead
  - **Evidence:** [`SECURITY.md`](../SECURITY.md)

---

## Go / No-Go Sign-Off

| Gate | Owner | Status (`PENDING` / `PASS` / `FAIL`) | Sign-Off (Name & Date) |
|---|---|---|---|
| 1. Audit & Formal Verification | Security Lead | `PENDING` | |
| 2. Reproducible Build & Supply Chain | Release Manager | `PENDING` | |
| 3. Canonical Mainnet Deployment | Deployment Lead | `PENDING` | |
| 4. Infrastructure & Monitoring | Infrastructure Lead | `PENDING` | |
| 5. Frontend & SDK Verification | SDK Lead | `PENDING` | |
| 6. Incident Response & Bug Bounty | Operations Lead | `PENDING` | |

**Final Launch Decision:** `NO-GO` *(Requires `PASS` on all 6 gates from Maintainer Lead and Security Lead)*
