# Troubleshooting & FAQ — Hook-Hasp Soroban Contracts

This guide catalogs the most common build, deployment, runtime, and WebAuthn errors encountered
when developing with Hook-Hasp. Each entry includes the exact error signature, root cause, and
verified fix.

**Quick navigation:**

1. [Rust & Soroban Build Errors](#1-rust--soroban-build-errors)
2. [Deployment & Network Issues](#2-deployment--network-issues)
3. [Runtime & Simulation Errors](#3-runtime--simulation-errors)
4. [WebAuthn & Wallet Integration Issues](#4-webauthn--wallet-integration-issues)
5. [Architecture FAQ](#5-architecture-faq)

---

## 1. Rust & Soroban Build Errors

### 1.1 `error[E0463]: can't find crate for 'std'` when targeting `wasm32-unknown-unknown`

**Error:**
```
error[E0463]: can't find crate for `std`
  --> src/lib.rs:1:1
   |
1  | #![no_std]
   | ^^^^^^^^^^ can't find crate for `std`
```

**Cause:** You ran `cargo build --target wasm32-unknown-unknown` directly. Soroban SDK 21+
requires the `wasm32v1-none` target (not `wasm32-unknown-unknown`) because
`experimental_spec_shaking_v2` relies on LLVM features only available in that target.

**Fix:** Always use the Stellar CLI to build Soroban contracts:

```bash
stellar contract build
```

This runs `cargo rustc --manifest-path <crate>/Cargo.toml --target wasm32v1-none --release ...`
per workspace member. Never pass `--target` manually for contract builds.

---

### 1.2 `error: failed to run custom build command for 'soroban-sdk'` / `experimental_spec_shaking_v2`

**Error:**
```
error: failed to run custom build command for `soroban-sdk v21.x.x`
...
error: the feature `experimental_spec_shaking_v2` is not in the list of allowed features
```

**Cause:** `soroban-sdk` enables `experimental_spec_shaking_v2` only when compiled via
`stellar contract build` (Stellar CLI ≥ v25.2.0). Running `cargo build` directly does not pass
the required `rustc` flags.

**Fix:**
```bash
# Install or upgrade stellar-cli to v25.2.0+
cargo install --locked stellar-cli --version 25.2.0

# Then build through the CLI
stellar contract build
```

---

### 1.3 Package name `smart-account` does not match directory `latch-smart-account`

**Error:**
```
error: package ID specification `latch-smart-account` did not match any packages
```

**Cause:** The Cargo package name in `latch-smart-account/Cargo.toml` is `smart-account`, not
`latch-smart-account`. The directory name and package name differ in this workspace.

**Fix:** Always use the Cargo package name, not the directory name:

```bash
# Correct
cargo test --package smart-account
cargo clippy --package smart-account

# Wrong
cargo test --package latch-smart-account  # fails
```

For a full list of package names, run `cargo metadata --no-deps --format-version 1 | jq '.packages[].name'`.

---

### 1.4 `nightly rustfmt` mismatch: `error[unstable]: this option requires a nightly build`

**Error:**
```
error[unstable]: the `imports_granularity` option is not stable
   --> <stdin>
  |
  = help: add `unstable_features = true` to your `rustfmt.toml`
  or use the nightly channel
```

**Cause:** `rustfmt.toml` in this repo uses `unstable_features = true` and nightly-only
formatting options. Running `cargo fmt` with stable `rustfmt` fails.

**Fix:** Always use `+nightly` for formatting:

```bash
# Check (CI style)
cargo +nightly fmt --all -- --check

# Apply
cargo +nightly fmt --all
```

If `nightly` is not installed: `rustup toolchain install nightly`.

---

### 1.5 `cargo-deny` rejection: `security_malware_check.sh` blocks a dependency

**Error:**
```
error[A]: security advisory RUSTSEC-20xx-xxxx
   = ID: RUSTSEC-20xx-xxxx
   = Advisory: ...
```

**Cause:** `cargo deny check advisories` (run via CI and `security_malware_check.sh`) found a
known vulnerable or yanked crate. The advisory check is configured in `deny.toml` with
`yanked = "deny"` and `unsound = "all"`.

**Fix:**
1. Check if an updated version of the dependency is available and update it.
2. If the advisory is a false positive for the Soroban context (off-chain dev-only path), add an
   `ignore` entry with justification to `deny.toml`:

```toml
[advisories]
ignore = [
    { id = "RUSTSEC-20xx-xxxx", reason = "Only used in off-chain test harness; on-chain path uses host syscalls" },
]
```

Do not ignore advisories affecting on-chain contract code paths without a security review.

---

### 1.6 `security_malware_check.sh` rejects a `build.rs` or `proc-macro` crate

**Error (from CI or pre-commit hook):**
```
[BUILD-HOOK] some-dep/build.rs: Unauthorized build.rs script (build-time arbitrary host code execution is banned)
[BUILD-HOOK] some-dep/Cargo.toml: Unauthorized proc-macro crate (compile-time arbitrary host execution is banned)
```

**Cause:** The scanner (`scripts/security_malware_check.sh`) blocks any crate that ships a
`build.rs` or is marked `proc-macro = true`. This is a supply-chain defense, not a bug.

**Fix:** If the crate is a legitimate dependency, add it to the allowlist after review:

1. Open `scripts/security_malware_check.sh` and locate the `WASM_ALLOWED_PATTERNS` or
   `SELF_EXEMPT_SCANNER_FILES` section.
2. Add a targeted exclusion for the specific file path with a comment explaining why it is safe.
3. Document the decision in `docs/CARGO_DENY_SUPPLY_CHAIN_AUDIT.md`.

---

### 1.7 `git dependency in Cargo.toml is banned` (supply-chain gate)

**Error:**
```
[SUPPLY-CHAIN] Cargo.toml:12: Git dependency in Cargo.toml is banned (use crates.io pinned versions)
```

**Cause:** `security_malware_check.sh` rejects all `git = "..."` dependencies in `Cargo.toml`.
All dependencies must use pinned crates.io versions.

**Fix:** Replace the git dependency with a published crates.io version:

```toml
# Wrong
stellar-accounts = { git = "https://github.com/OpenZeppelin/stellar-contracts" }

# Correct
stellar-accounts = { version = "=0.7.2" }
```

---

### 1.8 `cargo doc` fails: `rustdoc` link resolution error

**Error:**
```
error[E0433]: failed to resolve: use of undeclared crate or module `soroban_sdk`
 --> src/lib.rs:3:5
```

**Cause:** `cargo doc --no-deps` resolves doc-links against the local crate only. Cross-crate
doc-links must use fully qualified paths or be gated with `#[cfg(doc)]`.

**Fix:**
```bash
# Always run doc check with the same target context as the build
cargo doc --no-deps --package smart-account
```

If a doc-link legitimately crosses crates, use backtick-quoted symbol names rather than
angle-bracket intra-doc links for cross-workspace references.

---

## 2. Deployment & Network Issues

### 2.1 Singleton dependency order error: `contract not found`

**Error (during factory deploy):**
```
Error: Transaction simulation failed: Error(Contract, #3000)
   Contract not found at address C...
```

**Cause:** The factory requires verifier and policy contracts to already be deployed before it can
be initialized. Deploying the factory before its dependencies produces this error.

**Fix:** Follow the documented deployment order exactly:

```bash
# 1. Upload smart-account WASM (do not deploy — just upload and capture hash)
ACCOUNT_WASM_HASH=$(stellar contract upload \
  --wasm target/wasm32v1-none/release/smart_account.wasm \
  --source latch-deployer --network testnet)

# 2. Deploy verifiers (singletons)
ED25519_ID=$(stellar contract deploy --wasm target/wasm32v1-none/release/ed25519_verifier.wasm \
  --source latch-deployer --network testnet)

WEBAUTHN_ID=$(stellar contract deploy --wasm target/wasm32v1-none/release/webauthn_verifier.wasm \
  --source latch-deployer --network testnet)

# 3. Deploy threshold policy
THRESHOLD_ID=$(stellar contract deploy --wasm target/wasm32v1-none/release/threshold_policy.wasm \
  --source latch-deployer --network testnet)

# 4. Finally deploy the factory (passes the above addresses)
stellar contract deploy --wasm target/wasm32v1-none/release/factory_contract.wasm \
  --source latch-deployer --network testnet \
  -- \
  --account_wasm_hash "$ACCOUNT_WASM_HASH" \
  --ed25519_verifier "$ED25519_ID" \
  --webauthn_verifier "$WEBAUTHN_ID" \
  --threshold_policy "$THRESHOLD_ID"
```

The bootstrap script `scripts/bootstrap-testnet.sh` automates this sequence.

---

### 2.2 Testnet Friendbot rate-limit: `{"detail":"createAccountAlreadyExist"}`

**Error:**
```
{"detail":"createAccountAlreadyExist (HTTP 400)"}
```
or:
```
{"detail":"rate limit exceeded"}
```

**Cause:** Friendbot rejects duplicate funding requests for accounts that already have an XLM
balance, and enforces a per-IP rate limit.

**Fix:** This is not an error — the account is already funded. The bootstrap script handles this
gracefully with `|| echo "(Friendbot already funded or rate-limited)"`. If your account genuinely
needs more testnet XLM, use the web faucet at [https://laboratory.stellar.org/account-creator](https://laboratory.stellar.org/account-creator)
or wait a few minutes before retrying.

---

### 2.3 Network passphrase mismatch causes signature verification failure

**Error:**
```
Error: Transaction simulation failed
 HostError: Error(Auth, InvalidAction)
 value: status = InvalidSignature
```

**Cause:** The transaction was signed against the wrong network passphrase (e.g., mainnet
passphrase used against testnet RPC). Soroban auth includes the passphrase in the signed payload,
so a mismatch makes every signature invalid.

**Fix:** Match the passphrase constant to your target network:

```typescript
import { Networks } from "@stellar/stellar-sdk";

// Testnet
networkPassphrase: Networks.TESTNET   // "Test SDF Network ; September 2015"

// Mainnet
networkPassphrase: Networks.PUBLIC    // "Public Global Stellar Network ; September 2015"
```

Never hardcode passphrase strings. Always use `Networks.*` constants from `@stellar/stellar-sdk`.

---

### 2.4 `tx_bad_seq`: account sequence number is out of date

**Error (from `parseSorobanRpcError`):**
```
Transaction failed: tx_bad_seq
```

**Cause:** The sequence number embedded in a submitted transaction is stale — either because
another transaction from the same source account was submitted concurrently, or because a previous
simulation incremented a local counter that is now ahead of the network.

**Fix:** Always fetch the account fresh before building each transaction:

```typescript
// Wrong — reuses a stale account object
const tx1 = new TransactionBuilder(cachedAccount, ...).build();
const tx2 = new TransactionBuilder(cachedAccount, ...).build(); // seq is wrong

// Correct — fetches the current ledger sequence each time
const account1 = await server.getAccount(publicKey);
const tx1 = new TransactionBuilder(account1, ...).build();

const account2 = await server.getAccount(publicKey);
const tx2 = new TransactionBuilder(account2, ...).build();
```

---

## 3. Runtime & Simulation Errors

### 3.1 Archived instance/persistent entries: `Error(Storage, MissingValue)`

**Error:**
```
HostError: Error(Storage, MissingValue)
  or
Transaction simulation failed: MissingValue / EntryArchived
```

**Cause:** A contract's instance storage or persistent data entries have exceeded their TTL and
been evicted into the Soroban archive. All calls to the contract fail until the entries are
restored. See [docs/ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md) for the full runbook.

**Fix (quick):**
```bash
# Restore contract instance and WASM code
stellar contract restore \
  --id <CONTRACT_ID> \
  --source-account <OPERATOR_KEY> \
  --network testnet

# Extend TTL to prevent immediate re-archival (~30 days)
stellar contract extend \
  --id <CONTRACT_ID> \
  --ledgers-to-extend 500000 \
  --source-account <OPERATOR_KEY> \
  --network testnet
```

`RestoreFootprint` is permissionless — any funded account can pay to restore any public contract
entry. Full procedure including persistent-key restoration is in
[docs/ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md).

---

### 3.2 `HostError: Error(Budget, CpuLimitExceeded)` — budget exceeded

**Error:**
```
HostError: Error(Budget, CpuLimitExceeded)
  or
Error(Budget, MemLimitExceeded)
```

**Cause:** The contract invocation consumed more CPU instructions or memory than the per-ledger
budget allows. Common causes in Hook-Hasp accounts: very large `allowed_fns` lists in session
policy, deeply nested multi-signer authorization trees, or batch operations with too many elements.

**Fix:**
1. Reduce the size of `allowed_fns` in session policy — keep it to the minimum required function
   names.
2. Split large batch operations across multiple transactions.
3. For simulation only (not submission), increase the budget via `simulateTransaction` options if
   your RPC provider supports it; this does not change on-chain limits.

Refer to `docs/GAS_CALIBRATION_V22.md` for per-operation CPU and memory benchmarks.

---

### 3.3 `Error(Contract, #7)` — `SessionRevoked`

**Error:**
```
HostError: Error(Contract, #7)
  or via SDK: "Session has been explicitly revoked"
```

**Cause:** The account owner called `revoke_session(session_id, smart_account)` on the
session-policy contract to invalidate a specific session before its `valid_until` ledger. The
context rule still exists on the account, but the session's revocation bit is set in the policy's
persistent storage, so authorization fails immediately.

**Fix:** The session key is permanently invalidated. Create a new context rule with a fresh
session key:

```typescript
// 1. Remove the revoked context rule from the smart account
accountClient.buildRemoveContextRuleOp(revokedContextRuleId);

// 2. Add a new context rule with a new session key
const newSessionKey = Keypair.random();
accountClient.buildAddContextRuleOp(
  { kind: "CallContract", contractAddress: targetContract },
  "new-session",
  newValidUntilLedger,
  [{ kind: "Delegated", address: newSessionKey.publicKey() }],
  policyMap
);
```

---

### 3.4 `Error(Contract, #8)` — `CircuitBreakerTripped`

**Error:**
```
HostError: Error(Contract, #8)
```

**Cause:** The circuit breaker on the fee-forwarder or a policy contract has been tripped,
preventing further transactions until the breaker is manually reset by the contract manager.

**Fix:** This requires a manager-level transaction to reset the breaker. If you are the contract
deployer:

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source-account <MANAGER_KEY> \
  --network testnet \
  -- reset_circuit_breaker
```

Contact the Hook-Hasp team if you do not hold the manager role (see [Architecture FAQ §5.2](#52-can-the-hook-hasp-team-upgrade-my-account)).

---

### 3.5 Signer-threshold divergence lockout

**Symptom:** An account with a weighted-threshold or threshold policy silently loses the ability
to authorize transactions after a signer is removed — no error on removal, but all subsequent
`__check_auth` calls fail.

**Cause:** The threshold policy stores signer weights and the threshold value at install time.
Removing a signer via the smart account's `remove_signer` does not automatically update the
policy's internal weight registry. If the surviving signers' combined weight drops below the
threshold, the account is locked.

**Fix — before removing a signer:**
1. Call `set_signer_weight` on the weighted-threshold policy to adjust the remaining signers'
   weights, or
2. Call `set_threshold` to lower the required threshold, so it remains reachable after removal.

```bash
stellar contract invoke --id <POLICY_ID> --source-account <ADMIN_KEY> --network testnet \
  -- set_threshold --threshold 1
```

> **Warning:** A locked account cannot recover itself through normal auth. See
> [docs/UPGRADE_PATH.md](UPGRADE_PATH.md) for the upgrade path and recovery options.

---

### 3.6 `Error(Contract, #3000)` — `ContextRuleNotFound`

**Error:**
```
HostError: Error(Contract, #3000)
 = "Context rule not found on this smart account"
```

**Cause:** The `context_rule_id` passed to a session-policy, spending-limit, or invocation does
not exist on the target smart account. This happens when the wrong account address is used, the
context rule was deleted, or an ID was incremented incorrectly.

**Fix:** Enumerate the account's current context rules before invoking a policy:

```bash
stellar contract invoke --id <SMART_ACCOUNT_ID> --network testnet \
  -- get_context_rules
```

---

### 3.7 `Error(Contract, #3001)` — `SignerNotAuthorized`

**Error:**
```
HostError: Error(Contract, #3001)
 = "Signer is not authorized for this context rule"
```

**Cause:** The signing key used to authorize the transaction is not registered in the context
rule's signer list, or the verifier address recorded for the signer does not match the deployed
verifier singleton.

**Fix:**
1. Confirm the signer is registered: check the context rule's signer list.
2. Confirm the verifier address in the signer's `External(verifier, key_data)` struct matches
   the deployed singleton from `deployments/` or `docs/BUILD.md`.

---

### 3.8 `Error(Contract, #3002)` — expired context rule

**Error:**
```
HostError: Error(Contract, #3002)
 = "Context rule has expired"
```

**Cause:** The context rule was created with a `valid_until` ledger and the current ledger has
passed it. All signers registered under that rule are now unauthorized.

**Fix:** The rule is permanent until removed. Create a new context rule with an updated or no
expiry:

```typescript
accountClient.buildAddContextRuleOp(
  contextType,
  "refreshed-session",
  newValidUntilLedger,   // or undefined for no expiry
  signers,
  policyMap
);
```

---

## 4. WebAuthn & Wallet Integration Issues

### 4.1 `NotAllowedError: The operation either timed out or was not allowed`

**Error (browser console):**
```
NotAllowedError: The operation either timed out or was not allowed.
  at navigator.credentials.create(...)
```

**Cause:** WebAuthn credential creation or assertion was rejected by the browser or OS. Common
causes:

- The page origin is `http://` (non-HTTPS). WebAuthn requires a secure context (`https://` or
  `localhost`).
- The user dismissed the prompt or the authenticator timed out.
- A LAN IP address (e.g., `192.168.x.x`) was used as the origin — WebAuthn only trusts
  `localhost` as a non-HTTPS secure context.

**Fix:**
- Use `https://` for all non-localhost origins. Set up a local TLS proxy (e.g., `mkcert` +
  `nginx`) when testing on a LAN.
- Use exactly `http://localhost` or `https://localhost` for local development; never use
  `http://127.0.0.1` as it is not treated as a secure context in all browsers.

---

### 4.2 Safari / iOS RP ID mismatch

**Error:**
```
NotAllowedError: This request has been cancelled by the user.
  (Safari, iOS 16–17)
```
or no error but assertion silently fails signature verification.

**Cause:** WebAuthn's `rpId` must be a registrable domain suffix of the page origin. Safari and
iOS are stricter than Chrome: if `rpId` is set to a subdomain but credentials were created with
the apex domain, assertion fails silently or raises `NotAllowedError`.

**Fix:** Set `rpId` to exactly the same value used at credential creation time — either the apex
domain or the subdomain, never a mix:

```javascript
// Creation and assertion must both use the same rpId
const rpId = "yourapp.example.com"; // or just "example.com"

// Creation
navigator.credentials.create({
  publicKey: { rp: { id: rpId, name: "Your App" }, ... }
});

// Assertion
navigator.credentials.get({
  publicKey: { rpId, ... }
});
```

---

### 4.3 High-S DER signature rejected by `webauthn-verifier`

**Error:**
```
HostError: Error(Contract, #3001)  — SignerNotAuthorized
```
(From `webauthn-verifier` after a passkey assertion on some authenticators)

**Cause:** Some authenticators (notably Windows Hello on certain hardware) produce high-S ECDSA
signatures in DER encoding. The `webauthn-verifier` normalizes DER to raw `r || s` and applies
low-S normalization as required by `stellar-accounts`. If your client does not normalize before
calling the verifier, the signature will be rejected.

**Fix:** Normalize the DER signature to low-S raw format before passing it to `key_data` /
`sig_data`:

```typescript
import { p256 } from "@noble/curves/p256";

function normalizeDerToLowS(derBytes: Uint8Array): Uint8Array {
  const sig = p256.Signature.fromDER(derBytes);
  const normalized = sig.normalizeS(); // ensure low-S
  return new Uint8Array([
    ...normalized.r.toByteArray(32),
    ...normalized.s.toByteArray(32),
  ]);
}
```

---

### 4.4 MetaMask `v=27`/`v=28` recovery ID must be normalized to `0`/`1`

**Error:**
```
HostError: Error(Contract, #3001)  — SignerNotAuthorized
  (secp256k1-verifier)
```

**Cause:** Ethereum wallets (MetaMask, WalletConnect) return `v=27` or `v=28` for the ECDSA
recovery ID in their `personal_sign` / `eth_sign` responses. The `secp256k1-verifier` expects a
raw `0` or `1` recovery ID as the 65th byte of the `r[32] || s[32] || recovery_id[1]` signature.

**Fix:** Normalize the recovery ID off-chain before signing:

```typescript
function normalizeSecp256k1Sig(ethSig: string): Uint8Array {
  const bytes = hexToBytes(ethSig.replace("0x", ""));
  // bytes[64] is v — normalize 27/28 → 0/1
  bytes[64] = bytes[64] >= 27 ? bytes[64] - 27 : bytes[64];
  return bytes;
}
```

> **Note:** `secp256k1-verifier` does **not** support EIP-191 `personal_sign` message prefixing
> or `eth_sign` transaction encoding. It verifies a raw P-256-equivalent hash — the client must
> hash the hook-hasp auth digest directly without any Ethereum-specific wrapping.

---

### 4.5 `InvalidPublicKeyLength` — WebAuthn public key shorter than 65 bytes

**Error:**
```
HostError: Error(Contract, #3119)
 = "Invalid WebAuthn public key length (expected >= 65 bytes)"
```

**Cause:** The public key stored in the signer's `key_data` was encoded in compressed SEC1
format (33 bytes) or as a raw COSE key rather than an uncompressed SEC1 P-256 key (65 bytes
starting with `0x04`).

**Fix:** Always convert the COSE-encoded public key from the WebAuthn `AuthenticatorAttestationResponse`
to an uncompressed 65-byte SEC1 representation before registering the signer:

```typescript
import { p256 } from "@noble/curves/p256";
import { decode as cborDecode } from "cbor-x";

function extractUncompressedP256Key(coseKeyBytes: Uint8Array): Uint8Array {
  const coseKey = cborDecode(coseKeyBytes) as Map<number, Uint8Array>;
  const x = coseKey.get(-2)!; // x coordinate
  const y = coseKey.get(-3)!; // y coordinate
  return new Uint8Array([0x04, ...x, ...y]); // uncompressed SEC1
}
```

---

## 5. Architecture FAQ

### 5.1 Why didn't changing the signer order change my account address?

The account factory applies canonical sort to all signer inputs before deriving the address. This
means `[signerA, signerB]` and `[signerB, signerA]` produce the same address deterministically.
The sort is applied to the serialized XDR representation of each signer, ensuring consistent
address derivation regardless of how clients order the array. See `docs/factory-spec.md` §3 for
the full derivation formula.

---

### 5.2 Can the Hook-Hasp team upgrade my account?

No. The smart account has no external admin, owner key, or upgrade proxy. Only the account's own
signers — the same keys that authorize every other account mutation — can call `upgrade()`. The
Hook-Hasp team cannot upgrade, freeze, or access any user account.

The factory is similarly immutable per version: the team cannot change which WASM hash a deployed
factory uses. A new account version requires deploying a new factory and migrating (which the
user must authorize). See [docs/UPGRADE_PATH.md](UPGRADE_PATH.md).

---

### 5.3 What happens if `latch-relayer` goes offline?

Gasless (sponsored) transactions routed through the fee-forwarder will fail to submit, because
`latch-relayer` holds the `executor` role that calls `forward()`. The user's assets are unaffected:
the fee-forwarder never holds user funds. Users who have XLM in their smart account can submit
transactions directly with their own fee-payer at any time, bypassing the relayer. The relayer
going offline does not affect direct transactions or existing session keys.

---

### 5.4 Can I use the same signer set for two different accounts?

Yes. The factory accepts an explicit `account_salt` parameter. Providing different salts with the
same signer set produces different account addresses:

```bash
stellar contract invoke --id <FACTORY_ID> --network testnet \
  -- create_account \
  --signers '[{"Ed25519": "GABCD..."}]' \
  --account_salt 0

stellar contract invoke --id <FACTORY_ID> --network testnet \
  -- create_account \
  --signers '[{"Ed25519": "GABCD..."}]' \
  --account_salt 1  # different address, same signers
```

The factory is idempotent — calling `create_account` with identical params (including salt) a
second time returns the existing account without deploying a new one.

---

### 5.5 Why does `simulate_transaction` succeed but `send_transaction` fail?

The two calls happen at different ledger sequences. Simulation freezes the ledger state at the
moment of the RPC call; by the time `send_transaction` reaches the network, ledger state may have
advanced. Common causes of this split:

- A TTL extension or account sequence change happened between simulation and submission.
- An archived entry was present during simulation but was not in the `readWrite` footprint.
- Another transaction from the same source account submitted concurrently, advancing the
  sequence number.

**Fix:** Use `server.prepareTransaction(tx)` instead of calling `simulateTransaction` and
`assembleTransaction` manually — `prepareTransaction` combines simulation and footprint assembly
in one step, reducing the race window.

---

### 5.6 Does the session policy support time-based expiry or only ledger-based?

Session policy expiry is ledger-based (`valid_until` stores a ledger sequence number). Stellar
ledgers close approximately every 5 seconds, so a rough conversion is:

```
ledgers = desired_seconds / 5
```

For example, a 24-hour session:

```typescript
const ledgersPerDay = 17280; // 24h * 60min * 60s / 5s
const currentLedger = await server.getLatestLedger().then(r => r.sequence);
const validUntil = currentLedger + ledgersPerDay;
```

There is no wall-clock time expiry. If you need calendar-time semantics, convert on the client
side and pass the calculated ledger number.

---

### 5.7 How do I look up deployed satellite contracts for a smart account?

The smart account maintains an on-chain registry of contracts deployed via `deploy_contract`. Use
the SDK's `LatchSmartAccountClient`:

```typescript
const client = new LatchSmartAccountClient({
  contractId: smartAccountId,
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
});

const count = await client.getDeployedContractCount(sourcePublicKey);
for (let i = 0; i < count; i++) {
  const record = await client.getDeployedContract(sourcePublicKey, i);
  console.log(record.address, record.wasmHash);
}
```

---

### 5.8 Why is `stellar contract build` preferred over `cargo build --release`?

`stellar contract build` does three things `cargo build` does not:

1. **Targets `wasm32v1-none`** — the only target that supports `experimental_spec_shaking_v2`,
   which dead-strips unused Soroban spec entries and reduces WASM size.
2. **Strips debug symbols** — the CLI passes `--remap-path-prefix` and strip flags, keeping the
   WASM output reproducible and compact.
3. **Builds each workspace member independently** — avoids name collisions that occur when
   multiple contracts with the same exported function names are compiled in a single `--workspace`
   invocation.

---

### 5.9 Can policies be shared across multiple smart accounts?

Yes. All policy contracts (`session-policy`, `threshold-policy`, `spending-limit-policy`,
`weighted-threshold-policy`) are deployed as singletons shared across the network. Each stores
per-account state keyed by `(context_rule_id, smart_account_address)`. There is no per-account
deployment cost for policies — accounts point at the shared singleton contract address when
registering a context rule.

---

### 5.10 What is the maximum number of signers per context rule?

The smart account enforces `MAX_SIGNERS = 20` signers per context rule, inherited from
`stellar-accounts` (`stellar_accounts::smart_account::MAX_SIGNERS`). This applies to both
`Delegated` (Ed25519 key address) and `External` (verifier + key-data) signer types. Attempting
to add more than 20 signers raises a contract error at the `add_context_rule` or
`batch_add_signer` call.

---

*For archive-restoration procedures see [docs/ARCHIVE_RESTORATION.md](ARCHIVE_RESTORATION.md).
For upgrade and migration guidance see [docs/UPGRADE_PATH.md](UPGRADE_PATH.md). To report a
security issue, follow [SECURITY.md](../SECURITY.md).*
