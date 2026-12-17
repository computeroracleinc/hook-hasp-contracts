# 10-Minute Developer Quickstart

Go from a clean machine to building the workspace, connecting to Stellar Testnet, deploying a deterministic smart account, attaching a policy, and inspecting on-chain storage.

> **Package naming note:** The Cargo package for the smart account contract is `latch-smart-account` (directory `latch-smart-account/`, WASM `latch_smart_account.wasm`), while some older docs and artifacts refer to `smart-account`.

---

## 1. Prerequisites & Toolchain Verification

Install and verify the required toolchain:

- **Rust** (`1.84.0` or `1.94.1`+) with the `wasm32v1-none` target
- **Stellar CLI** (`v25.2.0+`, tested with `27.1.0`)
- **Node.js** (`22+`) with `npm`
- **curl** & **jq** (used by `scripts/bootstrap-testnet.sh`)

```bash
rustc --version
rustup target add wasm32v1-none
stellar --version
node --version
```

Expected output:

```text
rustc 1.94.1 (...)
info: component 'rust-std' for target 'wasm32v1-none' is up to date
stellar 27.1.0 (...)
v22.x.x
```

---

## 2. Clone, Build & Run Your First Test

Clone the repository, run the smart account unit tests, and compile the workspace WASM artifacts:

```bash
git clone https://github.com/computeroracleinc/hook-hasp-contracts.git
cd hook-hasp-contracts
cargo test --package latch-smart-account
stellar contract build
```

Expected output:

```text
test result: ok. ... passed; 0 failed; 0 ignored
...
Build Complete
```

Compiled WASMs are written to `target/wasm32v1-none/release/` (including `latch_smart_account.wasm`, `factory_contract.wasm`, and `ed25519_verifier.wasm`).

---

## 3. Deploy or Connect to Testnet Singletons

You can either use the pre-deployed Testnet singletons listed in [`docs/BUILD.md`](BUILD.md) or bootstrap your own fresh Testnet deployment with [`scripts/bootstrap-testnet.sh`](../scripts/bootstrap-testnet.sh):

```bash
./scripts/bootstrap-testnet.sh
source deployments/.testnet.env
```

This script generates/funds `latch-deployer`, `latch-signer-a`, and `latch-signer-b` via Friendbot, builds the workspace, deploys `ed25519_verifier` and `factory_contract`, and writes `deployments/.testnet.env`.

Expected output:

```text
==> Ensuring Stellar Testnet keys exist...
  latch-deployer -> G...
  latch-signer-a -> G...
  latch-signer-b -> G...
==> Building workspace contracts...
==> Uploading LatchSmartAccount WASM...
  ACCOUNT_WASM_HASH=...
==> Uploading & deploying Ed25519Verifier...
  ED25519_VERIFIER_ID=C...
==> Deploying factory-contract...
  FACTORY_ID=C...
==> Bootstrap complete. Environment saved to deployments/.testnet.env
```

---

## 4. Derive & Deploy a Deterministic Smart Account

### Option A: Via Stellar CLI

Invoke `create_account` (or `deploy`) on your `FACTORY_CONTRACT_ID` using `latch-deployer`:

```bash
stellar contract invoke \
  --id "$FACTORY_CONTRACT_ID" \
  --source latch-deployer \
  --network testnet \
  -- \
  get_deployed_address \
  --salt 0000000000000000000000000000000000000000000000000000000000000007
```

### Option B: Via `@hook-hasp/sdk`

Install SDK dependencies and run [`sdk/examples/testnet-deploy-and-execute.ts`](../sdk/examples/testnet-deploy-and-execute.ts):

```bash
cd sdk && npm install && cd ..
export TESTNET_SECRET_KEY=$(stellar keys show latch-deployer)
export FACTORY_CONTRACT_ID="$FACTORY_CONTRACT_ID"
export SESSION_POLICY_ID="<SESSION_POLICY_CONTRACT_ID>"   # See docs/BUILD.md
export TARGET_CONTRACT_ID="<TARGET_CONTRACT_ID>"
npx tsx sdk/examples/testnet-deploy-and-execute.ts
```

Expected output:

```text
Submitted factory deploy tx: <tx-hash>
```

---

## 5. Attach a Policy & Inspect Storage

The SDK example above demonstrates configuring a session policy rule on the deployed smart account. Once your smart account is deployed (`<SMART_ACCOUNT_ID>`), inspect its on-chain instance metadata, WASM hash, and context rules with [`scripts/inspect-account.mjs`](../scripts/inspect-account.mjs):

```bash
node scripts/inspect-account.mjs --contract <SMART_ACCOUNT_ID>
```

Expected output:

```text
=== LatchSmartAccount Inspection: C... ===
RPC: https://soroban-testnet.stellar.org
Latest Ledger: ...

[Instance Metadata]
  Executable: contractExecutableWasm
  WASM Hash:  ...
  Instance Storage Entries (...):
    - ...
```

---

## 6. Next Steps

- **WebAuthn / Passkeys:** [`latch-verifiers/webauthn-verifier-spec.md`](../latch-verifiers/webauthn-verifier-spec.md) and [`demo/webauthn-passkey/README.md`](../demo/webauthn-passkey/README.md)
- **Gasless Fee Forwarder:** [`fee-forwarder/src/lib.rs`](../fee-forwarder/src/lib.rs) and [`docs/BUILD.md`](BUILD.md)
- **Multisig & Authorization:** [`docs/AUTHORIZATION_GUIDE.md`](AUTHORIZATION_GUIDE.md) and [`policies/threshold-policy/src/lib.rs`](../policies/threshold-policy/src/lib.rs)
- **Contributing:** [`CONTRIBUTING.md`](../CONTRIBUTING.md)
