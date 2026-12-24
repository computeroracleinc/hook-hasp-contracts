# Gasless Transaction Integration Guide

This guide explains how dApps integrate gasless (sponsored) transactions using the `fee-forwarder` contract and `latch-relayer`. Users pay transaction fees in an approved SEP-41 token (such as USDC) instead of holding XLM, while `latch-relayer` submits the Soroban transaction and pays the network XLM fee.

---

## Architecture & Flow

```mermaid
sequenceDiagram
    autonumber
    participant User as User / Smart Account Signer
    participant dApp as dApp Frontend (TypeScript)
    participant Relayer as latch-relayer
    participant RPC as Soroban RPC
    participant FF as fee-forwarder
    participant Target as Target Contract

    dApp->>Relayer: POST /quote (targetContract, targetFn, targetArgs, feeToken, user)
    Relayer-->>dApp: { estimated_fee, max_fee_cap, expiry_ledger, relayer_address }

    dApp->>dApp: Build nested SorobanAuthorizationEntry tree<br/>(forward -> fee_token.approve + target_fn)
    dApp->>User: Request signature (Passkey / WebAuthn or Ed25519)
    User-->>dApp: Signed SorobanAuthorizationEntry

    dApp->>Relayer: POST /relay (signedAuthEntry, callParams)
    Relayer->>RPC: Simulate & submit forward(...) paying XLM fee
    RPC->>FF: Execute forward(...)
    FF->>FF: Check fee_cap, circuit breaker, max_payload_size
    FF->>FF: Collect fee_amount (<= max_fee_amount) & invoke target_fn
    FF->>Target: target_fn(target_args)
    Target-->>FF: Result (or revert -> atomic rollback)
    RPC-->>Relayer: Transaction hash & status
    Relayer-->>dApp: { txHash }
    dApp->>RPC: Poll getTransaction(txHash) until SUCCESS / FAILED
```

---

## `fee-forwarder` Execution Modes

`fee-forwarder/src/lib.rs` exposes three forwarding entrypoints. Choose the mode that matches your relayer trust and front-running model:

| Entrypoint | Signature / Auth Model | When to Use |
| :--- | :--- | :--- |
| `forward` | Requires `user` auth + live `relayer` (`executor` role) auth | Standard flow when `latch-relayer` is the only active executor and front-running is not a concern. |
| `forward_restricted` | Binds `user` auth to `authorized_executor` (`relayer == authorized_executor`) + live `relayer` auth | Multi-relayer environments where the user must lock their authorization to a specific quoted relayer address to prevent front-running. |
| `forward_with_permit` | Accepts an off-chain Ed25519 `ExecutorPermit` signed by an admin-registered permit signer + `user` auth | Delegated / asynchronous execution where an authorized permit signer issues a one-time, domain-separated, call-bound permit for an enrolled executor. |

### Exact Contract Signatures (`fee-forwarder/src/lib.rs`)

- `forward(e: &Env, fee_token: Address, fee_amount: i128, max_fee_amount: i128, expiration_ledger: u32, target_contract: Address, target_fn: Symbol, target_args: Vec<Val>, user: Address, relayer: Address) -> Val`
- `forward_restricted(e: &Env, fee_token: Address, fee_amount: i128, max_fee_amount: i128, expiration_ledger: u32, target_contract: Address, target_fn: Symbol, target_args: Vec<Val>, user: Address, relayer: Address, authorized_executor: Address) -> Val`
- `forward_with_permit(e: &Env, permit: ExecutorPermit, fee_token: Address, fee_amount: i128, max_fee_amount: i128, expiration_ledger: u32, target_contract: Address, target_fn: Symbol, target_args: Vec<Val>, user: Address) -> Val`

---

## End-to-End TypeScript Integration (`@stellar/stellar-sdk` v13+)

### 1. Fetch a Fee Quote

Request a quote from `latch-relayer` before building the authorization tree. The relayer returns `estimated_fee`, `max_fee_cap`, `expiry_ledger`, and `relayer_address`.

```ts
import {
  Address,
  Contract,
  hash,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";

export interface FeeQuote {
  estimated_fee: string;   // i128 stroops/token units
  max_fee_cap: string;     // maximum fee_amount the user authorizes
  expiry_ledger: number;   // expiration_ledger for approval & quote
  relayer_address: string; // enrolled executor G.../C... address
}

async function fetchQuote(
  relayerUrl: string,
  params: {
    user: string;
    feeToken: string;
    targetContract: string;
    targetFn: string;
    targetArgs: xdr.ScVal[];
  }
): Promise<FeeQuote> {
  const res = await fetch(`${relayerUrl}/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      targetArgs: params.targetArgs.map((v) => v.toXDR("base64")),
    }),
  });
  if (!res.ok) {
    throw new Error(`Quote failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}
```

### 2. Build the Nested `SorobanAuthorizationEntry` Tree

`forward` (and `forward_restricted` / `forward_with_permit`) requires a nested authorization tree rooted at `fee-forwarder`:

1. **Root invocation**: `fee_forwarder.forward(...)` (or `forward_restricted` with `authorized_executor`).
2. **Sub-invocation 1**: `fee_token.approve(user, fee_forwarder, max_fee_amount, expiration_ledger)`.
3. **Sub-invocation 2**: `target_contract.target_fn(target_args)`.

```ts
function buildForwardAuthEntry(params: {
  feeForwarderId: string;
  feeTokenId: string;
  userAddress: string;
  relayerAddress: string;
  maxFeeAmount: bigint;
  expirationLedger: number;
  targetContractId: string;
  targetFn: string;
  targetArgs: xdr.ScVal[];
  nonce: bigint;
  signatureExpirationLedger: number;
}): xdr.SorobanAuthorizationEntry {
  const userScVal = new Address(params.userAddress).toScVal();
  const forwarderScVal = new Address(params.feeForwarderId).toScVal();

  // Sub-invocation 1: fee_token.approve(from, spender, amount, expiration_ledger)
  const approveInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(params.feeTokenId).toScAddress(),
        functionName: "approve",
        args: [
          userScVal,
          forwarderScVal,
          nativeToScVal(params.maxFeeAmount, { type: "i128" }),
          nativeToScVal(params.expirationLedger, { type: "u32" }),
        ],
      })
    ),
    subInvocations: [],
  });

  // Sub-invocation 2: target_contract.target_fn(target_args)
  const targetInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(params.targetContractId).toScAddress(),
        functionName: params.targetFn,
        args: params.targetArgs,
      })
    ),
    subInvocations: [],
  });

  // Root invocation: fee_forwarder.forward(...)
  // Note: fee_amount is 0 in the user's auth tree; the relayer supplies the actual fee_amount <= max_fee_amount.
  const rootInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(params.feeForwarderId).toScAddress(),
        functionName: "forward",
        args: [
          new Address(params.feeTokenId).toScVal(),
          nativeToScVal(0n, { type: "i128" }),
          nativeToScVal(params.maxFeeAmount, { type: "i128" }),
          nativeToScVal(params.expirationLedger, { type: "u32" }),
          new Address(params.targetContractId).toScVal(),
          nativeToScVal(params.targetFn, { type: "symbol" }),
          xdr.ScVal.scvVec(params.targetArgs),
          userScVal,
          new Address(params.relayerAddress).toScVal(),
        ],
      })
    ),
    subInvocations: [approveInvocation, targetInvocation],
  });

  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(params.userAddress).toScAddress(),
        nonce: xdr.Int64.fromString(params.nonce.toString()),
        signatureExpirationLedger: params.signatureExpirationLedger,
        signature: xdr.ScVal.scvVoid(),
      })
    ),
    rootInvocation,
  });
}
```

### 3. Sign with a Smart Account Signer (Passkey or Ed25519)

Hash the `HashIdPreimage` for `sorobanAuthorization` with the network passphrase, then sign the 32-byte digest using either a WebAuthn Passkey or an Ed25519 keypair:

```ts
async function signAuthEntry(
  entry: xdr.SorobanAuthorizationEntry,
  networkPassphrase: string,
  signer: {
    signDigest: (digest: Buffer) => Promise<xdr.ScVal>;
  }
): Promise<xdr.SorobanAuthorizationEntry> {
  const creds = entry.credentials().address();
  const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
    new xdr.HashIdPreimageSorobanAuthorization({
      networkId: hash(Buffer.from(networkPassphrase)),
      nonce: creds.nonce(),
      signatureExpirationLedger: creds.signatureExpirationLedger(),
      invocation: entry.rootInvocation(),
    })
  );
  const digest = hash(preimage.toXDR());
  creds.signature(await signer.signDigest(digest));
  return entry;
}
```

### 4. Submit to `latch-relayer` and Poll for Confirmation

```ts
async function submitAndConfirm(
  relayerUrl: string,
  server: rpc.Server,
  signedAuthEntry: xdr.SorobanAuthorizationEntry,
  callParams: Record<string, unknown>
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const res = await fetch(`${relayerUrl}/relay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      authEntryXdr: signedAuthEntry.toXDR("base64"),
      ...callParams,
    }),
  });
  if (!res.ok) {
    throw new Error(`Relay failed (${res.status}): ${await res.text()}`);
  }
  const { txHash } = (await res.json()) as { txHash: string };

  for (let i = 0; i < 30; i++) {
    const tx = await server.getTransaction(txHash);
    if (tx.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return tx;
    }
    if (tx.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed: ${txHash}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for transaction ${txHash}`);
}
```

---

## Limits, Circuit Breakers & Fallback

Before submitting a gasless transaction, dApps should check on-chain limits via Soroban RPC simulation:

- **Payload size limit (`max_payload_size()`)**: Returns `Option<u32>`. If set, `target_args` XDR-serialized byte length must not exceed this value, otherwise `forward*` reverts with `PayloadTooLarge` (`#7`).
- **Per-transaction fee cap (`get_fee_cap()`)**: Returns `i128` (defaults to `DEFAULT_FEE_CAP = 1_000_000` stroops). `fee_amount` must not exceed this cap (`FeeCapExceeded = #1`).
- **Hourly outflow circuit breaker (`get_circuit_breaker_paused(token)`)**: Returns `bool`. If `true`, or if `fee_amount` would exceed the token's rolling 1-hour `EmergencyBudget`, `forward*` reverts with `CircuitBreakerTripped` (`#3`).

### Error Codes (`FeeForwarderError`)

| Code | Variant | Meaning |
| :--- | :--- | :--- |
| `1` | `FeeCapExceeded` | `fee_amount` exceeds `get_fee_cap()` |
| `3` | `CircuitBreakerTripped` | Circuit breaker is paused or hourly outflow budget exceeded |
| `7` | `PayloadTooLarge` | XDR-serialized `target_args` exceeds `max_payload_size()` |
| `8` | `PermitExpired` | `ExecutorPermit.expiration_ledger` has passed |
| `9` | `PermitNonceUsed` | `ExecutorPermit.nonce` was already consumed |
| `10` | `UnauthorizedPermitSigner` | `permit.signer_pubkey` is not an authorized permit signer |
| `8001` | `UnauthorizedExecutor` | Submitting relayer is not the authorized/enrolled executor |
| `9001` | `ReentrantCall` | Re-entrant call to `forward*` detected |

### Graceful Fallback to Direct XLM Submission

If `get_circuit_breaker_paused(feeToken)` is `true`, `latch-relayer` is unavailable, or the quote fails:
1. Inform the user that gasless relaying is temporarily unavailable.
2. Fall back to building a standard `TransactionBuilder` transaction invoking `target_contract.target_fn(target_args)` directly, funded by the user's XLM balance (or a connected wallet's XLM fee payer).

---

## Security Guarantees & User-Protection Invariants

- **Atomic fee + call rollback**: `fee-forwarder` collects the fee and invokes `target_contract.target_fn` in a single atomic Soroban transaction. If the target call fails or panics, the fee collection is rolled back.
- **Strict `max_fee_amount` bound**: The user signs `max_fee_amount` in both the `forward*` authorization and the `fee_token.approve` sub-invocation. The relayer can never charge more than `min(max_fee_amount, get_fee_cap())`.
- **Call parameter integrity**: `target_contract`, `target_fn`, and `target_args` are bound into the user's `SorobanAuthorizationEntry` digest. Any alteration by the relayer invalidates the signature.
- **Executor & permit binding**: `forward_restricted` binds the user's auth to `authorized_executor`; `forward_with_permit` binds `network_id`, contract address, `executor`, `nonce`, `expiration_ledger`, and all call parameters into a domain-separated Ed25519 signature with one-time nonce consumption.
