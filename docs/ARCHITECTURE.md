# Hook-Hasp Protocol Architecture

This document provides a visual and technical deep-dive into the **Hook-Hasp** (`latch-contracts`) Soroban smart account protocol, its workspace crates, runtime authorization lifecycle, and key architectural decisions.

---

## 1. Workspace Crate Inventory

Every member crate in the root [`Cargo.toml`](../Cargo.toml) maps to a specific layer of the protocol:

| Layer | Crate | Role |
|---|---|---|
| **Core Account** | `latch-smart-account` | Programmable wallet implementing `CustomAccountInterface`, `SmartAccount`, `ExecutionEntryPoint`, and `Upgradeable` |
| **Factory** | `account-factory/contracts/factory-contract` | Deterministic account deployment, canonical signer sorting, and salt derivation |
| **Verifiers (Singletons)** | `latch-verifiers/ed25519-verifier` | Stateless Ed25519 signature verification |
| | `latch-verifiers/p256-verifier` | Stateless raw P-256 signature verification |
| | `latch-verifiers/secp256k1-verifier` | Stateless raw secp256k1 recover-and-compare verification |
| | `latch-verifiers/webauthn-verifier` | Stateless WebAuthn / passkey assertion verification over P-256 |
| **Policies (Singletons)** | `policies/threshold-policy` | M-of-N equal-weight threshold policy |
| | `policies/weighted-threshold-policy` | Weighted M-of-N threshold policy |
| | `policies/session-policy` | Method-allowlist session key policy with per-account revocation bitmap |
| | `policies/parameter-scoped-policy` | Argument-level condition enforcement (Zodiac-Roles-style) |
| | `policies/spending-limit-policy` | Rolling single-token spending cap |
| | `policies/multi-token-spending-limit-policy` | Oracle-denominated USD spending cap across multiple tokens |
| | `policies/recipient-allowlist-policy` | Destination address allowlist enforcement |
| | `policies/rate-limit-policy` | Sliding-window transaction rate limiting |
| | `policies/composite-policy` | Composable policy combinator |
| **Gas Abstraction** | `fee-forwarder` | Permissioned singleton for relayer-sponsored gasless transactions |
| **Templates** | `templates/timelock-vault` | User-deployed personal timelock vault |
| | `templates/vesting-schedule` | User-deployed token vesting schedule |
| **Test & Demo** | `account-factory/contracts/dummy-account` | Test-only stub for factory tests |
| | `account-factory/contracts/dummy-singleton` | Test-only stub for factory tests |
| | `demo/modified-ed25519-verifier` | Reference-only wallet-popup wrapping demo (never deployed) |

---

## 2. System Component Topology

```mermaid
flowchart TB
    subgraph OffChain["Off-Chain Clients & Infrastructure"]
        Studio["Hook-Hasp Studio / SDK"]
        Relayer["latch-relayer (Executor)"]
    end

    subgraph OnChainCore["On-Chain Core"]
        Factory["factory-contract"]
        Account["latch-smart-account"]
        Forwarder["fee-forwarder"]
    end

    subgraph Verifiers["Stateless Singleton Verifiers"]
        V_Ed["ed25519-verifier"]
        V_P256["p256-verifier"]
        V_Secp["secp256k1-verifier"]
        V_Web["webauthn-verifier"]
    end

    subgraph Policies["Singleton Policies"]
        P_Thresh["threshold-policy / weighted-threshold-policy"]
        P_Session["session-policy"]
        P_Param["parameter-scoped-policy"]
        P_Spend["spending-limit / multi-token-spending-limit"]
        P_Other["recipient-allowlist / rate-limit / composite"]
    end

    subgraph Satellites["User-Deployed Satellite Templates"]
        T_Vault["timelock-vault"]
        T_Vest["vesting-schedule"]
    end

    Studio -->|"create_account"| Factory
    Studio -->|"direct tx"| Account
    Studio -->|"meta-tx"| Relayer
    Relayer -->|"forward()"| Forwarder
    Forwarder -->|"nested auth call"| Account
    Factory -->|"deterministic deploy + init"| Account

    Account -->|"verify()"| V_Ed
    Account -->|"verify()"| V_P256
    Account -->|"verify()"| V_Secp
    Account -->|"verify()"| V_Web

    Account -->|"enforce()"| P_Thresh
    Account -->|"enforce()"| P_Session
    Account -->|"enforce()"| P_Param
    Account -->|"enforce()"| P_Spend
    Account -->|"enforce()"| P_Other

    Account -->|"execute()"| T_Vault
    Account -->|"execute()"| T_Vest
```

---

## 3. Deterministic Deployment Sequence

`factory-contract` ensures that identical signer sets and salts always resolve to the same Soroban contract address, regardless of the order in which signers are submitted.

```mermaid
sequenceDiagram
    actor User as Client / Studio
    participant Factory as factory-contract
    participant Host as Soroban Host
    participant Account as latch-smart-account
    participant Policy as threshold-policy

    User->>Factory: create_account(signers, account_salt, threshold, ...)
    Factory->>Factory: Validate & canonicalize signers (sort deterministically)
    Factory->>Factory: Derive deployment salt ("latch.factory.account.v2" + signers + account_salt)
    Factory->>Host: Check if contract already exists at derived address
    alt Account already deployed
        Host-->>Factory: Existing address
        Factory-->>User: Return existing address (idempotent)
    else New deployment
        Factory->>Host: Deploy latch-smart-account WASM with derived salt
        Host-->>Account: Contract instantiated
        Factory->>Account: Initialize default context rules & signers
        opt Multi-signer threshold > 1
            Factory->>Account: Attach threshold-policy to default rule
            Account->>Policy: Install threshold config for (account, rule_id)
        end
        Factory-->>User: Return deployed account address
    end
```

---

## 4. Runtime `__check_auth` Execution Flow

When a transaction requires authorization from a `latch-smart-account`, the Soroban host invokes `CustomAccountInterface::__check_auth(signature_payload, signatures, auth_contexts)`.

```mermaid
flowchart TD
    Start["Host invokes __check_auth(payload, sigs, auth_contexts)"] --> PauseCheck{"Account paused?"}
    PauseCheck -->|Yes| RejectPause["Revert: Account Paused"]
    PauseCheck -->|No| MatchRule["Match each auth_context to a ContextRule"]
    MatchRule -->|No matching rule| RejectRule["Revert: Unauthorized Context"]
    MatchRule -->|Rule matched| VerifySigs["Verify signatures against rule signers"]

    VerifySigs --> SignerType{"Signer kind?"}
    SignerType -->|"Delegated (Stellar Address)"| NativeAuth["Host native require_auth"]
    SignerType -->|"External (Verifier + Key)"| ExtVerify["Cross-contract call: verifier.verify(payload, key, sig)"]

    NativeAuth --> SigValid{"All required sigs valid?"}
    ExtVerify --> SigValid
    SigValid -->|No| RejectSig["Revert: Invalid Signature"]
    SigValid -->|Yes| PolicyLoop["Iterate attached policies on matched ContextRule"]

    PolicyLoop --> Enforce["Call policy.enforce(auth_context, signers, account, rule_id)"]
    Enforce -->|Policy rejects| RejectPolicy["Revert: Policy Violation"]
    Enforce -->|Policy passes| MorePolicies{"More policies?"}
    MorePolicies -->|Yes| PolicyLoop
    MorePolicies -->|No| Allow["Return Ok(()) — Host proceeds with execution"]
```

---

## 5. Gasless Sponsored Transaction Flow

`fee-forwarder` enables `latch-relayer` to pay XLM gas fees on behalf of users whose smart accounts hold no XLM, using Soroban's nested authorization tree (`SorobanAuthorizationEntry`).

```mermaid
sequenceDiagram
    actor User as User / Studio
    participant Relayer as latch-relayer
    participant Forwarder as fee-forwarder
    participant Account as latch-smart-account
    participant Token as Fee Token (e.g. USDC)
    participant Target as Target Contract

    User->>User: Sign nested auth tree (forward -> approve -> target call)
    User->>Relayer: Submit signed meta-tx payload
    Relayer->>Forwarder: forward(account, token, fee, target, fn, args)
    Note over Relayer,Forwarder: Relayer pays XLM network fee

    Forwarder->>Forwarder: Verify relayer has Executor role
    Forwarder->>Token: transfer_from / approve fee payment
    Token->>Account: Host triggers __check_auth for token sub-invocation
    Account-->>Token: Authorized

    Forwarder->>Target: Invoke target.fn(args)
    Target->>Account: Host triggers __check_auth for target sub-invocation
    Account-->>Target: Authorized
    Target-->>Forwarder: Execution result
    Forwarder-->>Relayer: Transaction succeeds
```

---

## 6. Self-Authorized Upgrade & Fallback Recovery Lifecycle

`latch-smart-account` has **no external admin**. Upgrades and recovery are authorized through the account's own `__check_auth` mechanism.

```mermaid
stateDiagram-v2
    [*] --> Active: Deployed via factory-contract

    Active --> UpgradePending: Owner/Multisig invokes upgrade(new_wasm_hash)
    UpgradePending --> Active: __check_auth passes -> host updates WASM

    Active --> SessionRevoked: Owner calls session_policy.revoke_session()
    SessionRevoked --> Active: Compromised session key blocked immediately

    Active --> RecoveryMode: Primary signer lost
    RecoveryMode --> Active: Fallback/Guardian ContextRule authorizes add_signer / remove_signer
```

---

## 7. Key Architectural Design Decisions

1. **Stateless & Shared Singleton Verifiers and Policies**
   - **Why:** Deploying a separate verifier or policy contract per user account would dramatically increase deployment costs and WASM storage bloat.
   - **How:** Verifiers (`ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier`) are completely stateless. Policies store state keyed by `(smart_account, rule_id)` inside the singleton contract, isolating each account's configuration while sharing a single audited WASM deployment.

2. **Self-Authorized Upgrades (No External Admin)**
   - **Why:** An external admin key introduces a centralized single point of failure and a rug-pull vector.
   - **How:** `latch-smart-account::upgrade()` calls `self.env().current_contract_address().require_auth()`, routing upgrade authorization through the account's own `__check_auth` rules and policies. See [`UPGRADE_PATH.md`](UPGRADE_PATH.md) for details.

3. **`Delegated` vs `External` Signers**
   - **`Delegated` signers** are native Stellar `Address`es (e.g., G-accounts or other smart contracts) whose signatures are verified natively by the Soroban host.
   - **`External` signers** pair a singleton verifier contract address with an arbitrary public key or credential ID (e.g., WebAuthn passkeys, raw P-256, secp256k1), enabling non-native cryptographic curves without modifying the core account contract.
