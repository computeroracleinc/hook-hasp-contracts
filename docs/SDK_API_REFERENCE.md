# @hook-hasp/sdk — Full API Reference and Developer Cookbook

This document is the canonical reference for every exported symbol in `@hook-hasp/sdk` (`sdk/src/index.ts`) and the JSON-RPC error parser in `client/src/error-parser.ts`. It supplements the [sdk/README.md](../sdk/README.md), which covers installation and quick-start recipes.

---

## Contents

1. [Package Overview](#1-package-overview)
2. [Module: `sdk/src/smart-account.ts`](#2-module-sdksrcsmart-accountts)
   - [SmartAccountClientOptions](#smartaccountclientoptions)
   - [LatchSmartAccountClient](#latchsmartaccountclient)
3. [Module: `sdk/src/policies.ts`](#3-module-sdksrcpoliciests)
   - [SessionPolicyClient](#sessionpolicyclient)
   - [encodeSessionPolicyParams](#encodesessionpolicyparams)
   - [encodeRecipientAllowlistParams](#encoderecipientallowlistparams)
4. [Module: `sdk/src/session-simulator.ts`](#4-module-sdksrcsession-simulatorts)
   - [simulateSessionPolicyCall](#simulatesessionpolicycall)
   - [simulateTransactionWithSessionPolicy](#simulatetransactionwithsessionpolicy)
5. [Module: `sdk/src/types.ts`](#5-module-sdksrctypests)
   - [SignerType](#signertype)
   - [ContextRuleType](#contextruletypes)
   - [ContextRule](#contextrule)
   - [SessionPolicyRule](#sessionpolicyrule)
   - [SimulatedContractCall](#simulatedcontractcall)
   - [SessionSimulationResult](#sessionsimulationresult)
   - [DeployedContractRecord](#deployedcontractrecord)
6. [Module: `client/src/error-parser.ts`](#6-module-clientsrcerror-parserts)
   - [ParsedSorobanError](#parsedsorobanerror)
   - [SOROBAN_ERROR_DICTIONARY](#soroban_error_dictionary)
   - [parseSorobanRpcError](#parsesorobanrpcerror)
7. [Developer Cookbook](#7-developer-cookbook)
   - [Recipe 1 — Counterfactual address lookup](#recipe-1--counterfactual-address-lookup)
   - [Recipe 2 — Adding a CallContract rule](#recipe-2--adding-a-callcontract-rule)
   - [Recipe 3 — Offline session permission pre-check](#recipe-3--offline-session-permission-pre-check)
   - [Recipe 4 — Parsing Soroban simulation errors](#recipe-4--parsing-soroban-simulation-errors)
   - [Recipe 5 — Multi-signer transaction assembly](#recipe-5--multi-signer-transaction-assembly)
8. [Error Code Catalog](#8-error-code-catalog)

---

## 1. Package Overview

```
@hook-hasp/sdk
├── sdk/src/smart-account.ts   → LatchSmartAccountClient
├── sdk/src/policies.ts        → SessionPolicyClient, encode*Params helpers
├── sdk/src/session-simulator.ts → simulate* functions
└── sdk/src/types.ts           → all shared interfaces and union types

client/src/error-parser.ts     → parseSorobanRpcError (separate package)
```

**Peer dependency:** `@stellar/stellar-sdk ^13.1.0`

---

## 2. Module: `sdk/src/smart-account.ts`

### `SmartAccountClientOptions`

```ts
interface SmartAccountClientOptions {
  contractId: string;
  rpcUrl: string;
  networkPassphrase: string;
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `contractId` | `string` | ✓ | Strkey address (`C…`) of the `LatchSmartAccount` contract |
| `rpcUrl` | `string` | ✓ | Soroban RPC endpoint (e.g. `https://soroban-testnet.stellar.org`) |
| `networkPassphrase` | `string` | ✓ | Stellar network passphrase (use `Networks.TESTNET` or `Networks.PUBLIC`) |

---

### `LatchSmartAccountClient`

Typed client for the `LatchSmartAccount` Soroban contract. Provides operation builders for state-changing calls and async query methods backed by RPC simulation.

```ts
class LatchSmartAccountClient {
  readonly contract: Contract;
  readonly server: rpc.Server;
  readonly networkPassphrase: string;

  constructor(options: SmartAccountClientOptions);

  buildBatchAddSignerOp(contextRuleId: number, signers: SignerType[]): xdr.Operation;

  buildAddContextRuleOp(
    contextType: ContextRuleType,
    name: string,
    validUntil: number | undefined,
    signers: SignerType[],
    policies: Map<string, xdr.ScVal>
  ): xdr.Operation;

  buildDeployContractOp(
    wasmHash: Uint8Array,
    salt: Uint8Array,
    constructorArgs?: xdr.ScVal[]
  ): xdr.Operation;

  getDeployedContractCount(sourcePublicKey: string): Promise<number>;

  getDeployedContract(
    sourcePublicKey: string,
    index: number
  ): Promise<DeployedContractRecord>;
}
```

#### `constructor(options)`

Creates a new client. Internally constructs a `Contract` object and an `rpc.Server` instance. No network calls are made.

**Example:**

```ts
import { LatchSmartAccountClient } from "@hook-hasp/sdk";
import { Networks } from "@stellar/stellar-sdk";

const client = new LatchSmartAccountClient({
  contractId: "CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
});
```

---

#### `buildBatchAddSignerOp(contextRuleId, signers)`

Returns an `invokeHostFunction` XDR operation for the contract's `batch_add_signer` entry point.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `contextRuleId` | `number` | `u32` ID of an existing context rule |
| `signers` | `SignerType[]` | Signers to add; each is encoded as a Soroban `ScVec` variant |

**Returns:** `xdr.Operation` — must be included in a `TransactionBuilder` and submitted by an authorized account.

**Encoding rules:**
- `Delegated` → `ScVec["Delegated", Address]`
- `External` → `ScVec["External", Address(verifier), Bytes(keyData)]`

---

#### `buildAddContextRuleOp(contextType, name, validUntil, signers, policies)`

Returns an `invokeHostFunction` XDR operation for the contract's `add_context_rule` entry point.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `contextType` | `ContextRuleType` | Rule scope (see §5) |
| `name` | `string` | Human-readable label stored on-chain |
| `validUntil` | `number \| undefined` | Ledger sequence expiry; `undefined` serialises as `ScvVoid` |
| `signers` | `SignerType[]` | Signers authorized under this rule |
| `policies` | `Map<string, xdr.ScVal>` | Policy contract address → encoded params (see §3) |

**Returns:** `xdr.Operation`

The `policies` map serialises as a Soroban `ScMap` where each key is an `Address` ScVal and each value is the opaque params blob returned by an `encode*Params` helper.

---

#### `buildDeployContractOp(wasmHash, salt, constructorArgs?)`

Returns an `invokeHostFunction` XDR operation for the contract's `deploy_contract` entry point. The resulting satellite contract address is deterministic given `(deployer, salt)`.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `wasmHash` | `Uint8Array` | 32-byte SHA-256 hash of the already-uploaded Wasm blob |
| `salt` | `Uint8Array` | 32-byte deployment salt |
| `constructorArgs` | `xdr.ScVal[]` | Optional; defaults to `[]` |

**Returns:** `xdr.Operation`

---

#### `getDeployedContractCount(sourcePublicKey)`

Queries `get_deployed_contract_count` on the smart account via `simulateTransaction`. Read-only; never submits a transaction.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `sourcePublicKey` | `string` | Strkey public key (`G…`) used as the fee-source for the simulated transaction |

**Returns:** `Promise<number>` — total satellite count.

**Throws:** `Error` with the raw `sim` JSON if `rpc.Api.isSimulationError(sim)` or `sim.result` is absent.

---

#### `getDeployedContract(sourcePublicKey, index)`

Queries `get_deployed_contract(index)` on the smart account via `simulateTransaction`.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `sourcePublicKey` | `string` | Fee-source public key |
| `index` | `number` | Zero-based index (must be < `getDeployedContractCount`) |

**Returns:** `Promise<DeployedContractRecord>`

**Throws:** `Error` on simulation failure. If `index` is out of bounds the contract returns error `#4000` which surfaces in the simulation error.

---

## 3. Module: `sdk/src/policies.ts`

### `SessionPolicyClient`

Typed client for the `session-policy` Soroban contract.

```ts
class SessionPolicyClient {
  readonly contract: Contract;
  readonly server: rpc.Server;
  readonly networkPassphrase: string;

  constructor(contractId: string, rpcUrl: string, networkPassphrase: string);

  getAllowedFns(
    sourcePublicKey: string,
    contextRuleId: number,
    smartAccount: string
  ): Promise<string[]>;
}
```

#### `constructor(contractId, rpcUrl, networkPassphrase)`

| Parameter | Type | Description |
|---|---|---|
| `contractId` | `string` | Strkey address of the `session-policy` contract |
| `rpcUrl` | `string` | Soroban RPC endpoint |
| `networkPassphrase` | `string` | Stellar network passphrase |

---

#### `getAllowedFns(sourcePublicKey, contextRuleId, smartAccount)`

Calls `get_allowed_fns(context_rule_id, smart_account)` on the `session-policy` contract via RPC simulation and returns the decoded list of permitted function names.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `sourcePublicKey` | `string` | Fee-source account key |
| `contextRuleId` | `number` | `u32` context rule ID |
| `smartAccount` | `string` | Strkey address of the smart account |

**Returns:** `Promise<string[]>` — symbol names of functions the session may call.

**Throws:** `Error("SessionPolicy simulation failed: …")` on RPC error or missing result.

**Example:**

```ts
import { SessionPolicyClient } from "@hook-hasp/sdk";
import { Networks } from "@stellar/stellar-sdk";

const policyClient = new SessionPolicyClient(
  "CPOLICY...",
  "https://soroban-testnet.stellar.org",
  Networks.TESTNET
);

const allowed = await policyClient.getAllowedFns(
  "GSOURCE...",
  0,
  "CACCOUNT..."
);
// ["transfer", "approve"]
```

---

### `encodeSessionPolicyParams`

```ts
function encodeSessionPolicyParams(allowedFns: string[]): xdr.ScVal
```

Encodes `{ allowed_fns: Symbol[] }` as a Soroban `ScMap` for use in the `policies` argument of `buildAddContextRuleOp`.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `allowedFns` | `string[]` | Names of contract functions the session may invoke |

**Returns:** `xdr.ScVal` — `scvMap([{ key: Symbol("allowed_fns"), val: scvVec([Symbol, …]) }])`

**Throws:** Nothing — pure encoding, no validation of function names.

**Example:**

```ts
import { encodeSessionPolicyParams } from "@hook-hasp/sdk";

const params = encodeSessionPolicyParams(["transfer", "approve"]);
```

---

### `encodeRecipientAllowlistParams`

```ts
function encodeRecipientAllowlistParams(allowedRecipients: string[]): xdr.ScVal
```

Encodes `{ allowed_recipients: Address[] }` as a Soroban `ScMap` for use with the `recipient-allowlist-policy` contract.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `allowedRecipients` | `string[]` | Strkey addresses (`G…` or `C…`) permitted as call recipients |

**Returns:** `xdr.ScVal` — `scvMap([{ key: Symbol("allowed_recipients"), val: scvVec([Address, …]) }])`

**Throws:** `Error` from `@stellar/stellar-sdk`'s `Address` constructor if any string is not a valid Strkey.

**Example:**

```ts
import { encodeRecipientAllowlistParams } from "@hook-hasp/sdk";

const params = encodeRecipientAllowlistParams([
  "GDEST1...",
  "GDEST2...",
]);
```

---

## 4. Module: `sdk/src/session-simulator.ts`

### `simulateSessionPolicyCall`

```ts
function simulateSessionPolicyCall(
  rules: SessionPolicyRule[],
  call: SimulatedContractCall
): SessionSimulationResult
```

Pure, synchronous, offline pre-validation of a proposed contract call against a set of `session-policy` rules. No network calls are made.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `rules` | `SessionPolicyRule[]` | Active rules for the smart account (fetch once; cache locally) |
| `call` | `SimulatedContractCall` | Descriptor of the call to validate |

**Returns:** [`SessionSimulationResult`](#sessionsimulationresult)

**Decision flow:**

```
call.contextRuleType !== "CallContract"
  → { allowed: false, reason: "SessionError(2): Only CallContract …" }

matchingRules = rules.filter(r => r.targetContract === call.targetContract)
matchingRules.length === 0
  → { allowed: false, reason: "SessionError(1): No session-policy rule …" }

for each rule in matchingRules:
  skip if currentLedger > rule.validUntilLedger
  skip if rule.allowedFns.length === 0
  if call.fnName in rule.allowedFns
    → { allowed: true, matchedRuleId: rule.contextRuleId }

all rules expired?
  → { allowed: false, reason: "ContextRule expired …" }

→ { allowed: false, reason: "SessionError(4): Method '…' is not in allowed_fns" }
```

**Example:**

```ts
import { simulateSessionPolicyCall } from "@hook-hasp/sdk";
import type { SessionPolicyRule, SimulatedContractCall } from "@hook-hasp/sdk";

const rules: SessionPolicyRule[] = [
  {
    smartAccount: "CACCOUNT...",
    contextRuleId: 0,
    allowedFns: ["transfer"],
    targetContract: "CTOKEN...",
    validUntilLedger: 2_000_000,
  },
];

const call: SimulatedContractCall = {
  targetContract: "CTOKEN...",
  fnName: "transfer",
  currentLedger: 1_500_000,
  contextRuleType: "CallContract",
};

const result = simulateSessionPolicyCall(rules, call);
// { allowed: true, matchedRuleId: 0 }
```

---

### `simulateTransactionWithSessionPolicy`

```ts
async function simulateTransactionWithSessionPolicy(
  server: rpc.Server,
  tx: Transaction,
  rules: SessionPolicyRule[],
  call: SimulatedContractCall
): Promise<SessionSimulationResult & { rpcSimulated?: boolean }>
```

Two-phase validation: first runs the local `simulateSessionPolicyCall` check; if that passes, calls `server.simulateTransaction(tx)` on the RPC node. The network round-trip is skipped when the local check fails.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `server` | `rpc.Server` | Soroban RPC server instance |
| `tx` | `Transaction` | Fully-built Stellar transaction wrapping the call |
| `rules` | `SessionPolicyRule[]` | Active session-policy rules |
| `call` | `SimulatedContractCall` | Call descriptor (same as passed to the local check) |

**Returns:** `SessionSimulationResult & { rpcSimulated?: boolean }`

| Extra field | Description |
|---|---|
| `rpcSimulated: false` | Local check failed; no RPC call was made |
| `rpcSimulated: true` | Local check passed and RPC simulation was attempted |

**Throws:** Never — RPC errors are wrapped in `result.reason`.

**Example:**

```ts
import { simulateTransactionWithSessionPolicy } from "@hook-hasp/sdk";

const result = await simulateTransactionWithSessionPolicy(server, tx, rules, call);
if (!result.allowed) {
  console.error(result.reason, "rpc?", result.rpcSimulated);
}
```

---

## 5. Module: `sdk/src/types.ts`

### `SignerType`

Discriminated union for the two signer models.

```ts
type SignerType =
  | { kind: "Delegated"; address: string }
  | { kind: "External"; verifier: string; keyData: Uint8Array };
```

| `kind` | Additional fields | On-chain representation |
|---|---|---|
| `"Delegated"` | `address: string` — Strkey `G…` account | `ScVec(["Delegated", Address])` |
| `"External"` | `verifier: string` — Strkey `C…` verifier contract; `keyData: Uint8Array` — raw public key bytes | `ScVec(["External", Address(verifier), Bytes(keyData)])` |

**Usage note:** External signers use `keyData` to store arbitrary authenticator-specific key material (e.g. the 65-byte uncompressed P-256 public key for a WebAuthn passkey). The verifier contract defines how `keyData` is interpreted.

---

### `ContextRuleType`

Discriminated union for the three rule scopes.

```ts
type ContextRuleType =
  | { kind: "Default" }
  | { kind: "CallContract"; contractAddress: string }
  | { kind: "CreateContract"; wasmHash: Uint8Array };
```

| `kind` | Additional fields | Meaning |
|---|---|---|
| `"Default"` | — | Catch-all rule; applies when no narrower rule matches |
| `"CallContract"` | `contractAddress: string` — target `C…` contract | Rule applies only when calling the named contract |
| `"CreateContract"` | `wasmHash: Uint8Array` — 32-byte hash | Rule applies only when deploying a Wasm with this hash |

---

### `ContextRule`

A fully-hydrated context rule as stored on the smart account.

```ts
interface ContextRule {
  id: number;
  contextType: ContextRuleType;
  name: string;
  signers: SignerType[];
  policies: string[];
  validUntil?: number;
}
```

| Field | Type | Description |
|---|---|---|
| `id` | `number` | `u32` rule identifier (auto-assigned at creation) |
| `contextType` | `ContextRuleType` | Scope of the rule |
| `name` | `string` | Human-readable label stored on-chain |
| `signers` | `SignerType[]` | All authorized signers |
| `policies` | `string[]` | Strkey addresses of installed policy contracts |
| `validUntil` | `number \| undefined` | Expiry ledger sequence; absent means no expiry |

---

### `SessionPolicyRule`

Decoded data from the `session-policy` contract's storage. Used by `simulateSessionPolicyCall` as a local cache.

```ts
interface SessionPolicyRule {
  smartAccount: string;
  contextRuleId: number;
  allowedFns: string[];
  targetContract: string;
  validUntilLedger?: number;
}
```

| Field | Type | Description |
|---|---|---|
| `smartAccount` | `string` | Smart account this rule applies to |
| `contextRuleId` | `number` | Matching `ContextRule.id` on the smart account |
| `allowedFns` | `string[]` | Function names the session may call |
| `targetContract` | `string` | Target contract address the rule covers |
| `validUntilLedger` | `number \| undefined` | Expiry ledger; absent means no expiry |

---

### `SimulatedContractCall`

Descriptor passed to `simulateSessionPolicyCall`.

```ts
interface SimulatedContractCall {
  targetContract: string;
  fnName: string;
  currentLedger: number;
  contextRuleType: ContextRuleType["kind"];
}
```

| Field | Type | Description |
|---|---|---|
| `targetContract` | `string` | Strkey address of the contract being called |
| `fnName` | `string` | Name of the function to invoke |
| `currentLedger` | `number` | Current ledger sequence (from `server.getLatestLedger()`) |
| `contextRuleType` | `"Default" \| "CallContract" \| "CreateContract"` | Type tag; `simulateSessionPolicyCall` only permits `"CallContract"` |

---

### `SessionSimulationResult`

```ts
interface SessionSimulationResult {
  allowed: boolean;
  reason?: string;
  matchedRuleId?: number;
}
```

| Field | Present when | Description |
|---|---|---|
| `allowed` | always | `true` if the call is permitted |
| `reason` | `allowed === false` | Human-readable denial reason including the `SessionError(N)` code |
| `matchedRuleId` | `allowed === true` | `contextRuleId` of the rule that approved the call |

---

### `DeployedContractRecord`

Returned by `LatchSmartAccountClient.getDeployedContract`.

```ts
interface DeployedContractRecord {
  address: string;
  wasmHash: Uint8Array;
}
```

| Field | Type | Description |
|---|---|---|
| `address` | `string` | Strkey `C…` address of the deployed satellite |
| `wasmHash` | `Uint8Array` | 32-byte SHA-256 Wasm hash the contract was deployed from |

---

## 6. Module: `client/src/error-parser.ts`

### `ParsedSorobanError`

```ts
interface ParsedSorobanError {
  code?: number;
  contract?: string;
  message: string;
  raw: string;
}
```

| Field | Type | Description |
|---|---|---|
| `code` | `number \| undefined` | Numeric contract error code, if matched |
| `contract` | `string \| undefined` | Reserved for future use (contract address extraction) |
| `message` | `string` | User-facing translated error message |
| `raw` | `string` | The original error string or JSON for debugging |

---

### `SOROBAN_ERROR_DICTIONARY`

```ts
const SOROBAN_ERROR_DICTIONARY: Record<number, string>
```

A static mapping from numeric contract error codes to user-facing strings. Covers:

| Code range | Contract |
|---|---|
| 1–5 | `session-policy` |
| 101–104 | Spending limit / multi-token spending limit |
| 3000–3119 | `SmartAccountError` (stellar-accounts) |
| 4000–4001 | `LatchSmartAccountError` (latch-smart-account) |

See the [full table](#8-error-code-catalog) in §8.

---

### `parseSorobanRpcError`

```ts
function parseSorobanRpcError(errorInput: unknown): ParsedSorobanError
```

Accepts any error value — a raw string from an RPC response, a JavaScript `Error`, or any JSON-serializable object — and returns a `ParsedSorobanError`.

**Parameters:**

| Name | Type | Description |
|---|---|---|
| `errorInput` | `unknown` | The error value to parse; accepts `string`, `Error`, or anything JSON-serializable |

**Returns:** `ParsedSorobanError`

**Matching rules (in priority order):**

1. `Error(Contract, #N)` regex → looks up `N` in `SOROBAN_ERROR_DICTIONARY`; falls back to `"Contract execution failed with error code #N."` for unknown codes.
2. `/tx_insufficient_fee/i` → fee too low message.
3. `/tx_bad_seq/i` → sequence number stale message.
4. No match → generic failure message.

**Throws:** Never — all errors are caught and represented in the returned object.

**Example:**

```ts
import { parseSorobanRpcError } from "@hook-hasp/client";

try {
  await server.sendTransaction(tx);
} catch (err) {
  const parsed = parseSorobanRpcError(err);
  // Show parsed.message in the UI
  // Log parsed.raw for telemetry
  console.error(parsed.message);
}
```

---

## 7. Developer Cookbook

### Recipe 1 — Counterfactual address lookup

Compute the deterministic contract address before submitting a `deploy_contract` call.

```ts
import { hash, StrKey, xdr } from "@stellar/stellar-sdk";
import * as crypto from "node:crypto";

/**
 * Returns the contract address that `deployerAddress` would produce when
 * calling deploy_contract with the given salt, on the named network.
 */
function counterfactualContractAddress(
  deployerAddress: string,
  salt: Uint8Array,
  networkPassphrase: string
): string {
  const networkId = hash(Buffer.from(networkPassphrase));
  const deployerBytes = StrKey.decodeContract(deployerAddress);

  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId,
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: xdr.ScAddress.scAddressTypeContract(
            xdr.Hash.fromXDR(deployerBytes)
          ),
          salt: Buffer.from(salt),
        })
      ),
    })
  );

  return StrKey.encodeContract(hash(preimage.toXDR()));
}

// Usage
const salt = crypto.getRandomValues(new Uint8Array(32));
const future = counterfactualContractAddress(
  "CDEPLOYER...",
  salt,
  "Test SDF Network ; September 2015"
);
console.log("Future address:", future);
```

---

### Recipe 2 — Adding a CallContract rule

Install a scoped session that permits `transfer` and `approve` on a specific token contract, expiring at ledger 2 000 000.

```ts
import {
  LatchSmartAccountClient,
  encodeSessionPolicyParams,
  type SignerType,
} from "@hook-hasp/sdk";
import { Keypair, Networks, TransactionBuilder, rpc } from "@stellar/stellar-sdk";

const SESSION_POLICY = "CPOLICY...";
const TOKEN_CONTRACT = "CTOKEN...";
const SMART_ACCOUNT  = "CACCOUNT...";
const RPC_URL        = "https://soroban-testnet.stellar.org";
const NETWORK        = Networks.TESTNET;

const client = new LatchSmartAccountClient({
  contractId: SMART_ACCOUNT,
  rpcUrl: RPC_URL,
  networkPassphrase: NETWORK,
});

async function addCallContractRule(
  adminKeypair: Keypair,
  delegatePubkey: string
): Promise<void> {
  const server  = new rpc.Server(RPC_URL);
  const account = await server.getAccount(adminKeypair.publicKey());

  const signers: SignerType[] = [{ kind: "Delegated", address: delegatePubkey }];

  const policies = new Map([
    [SESSION_POLICY, encodeSessionPolicyParams(["transfer", "approve"])],
  ]);

  const op = client.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: TOKEN_CONTRACT },
    "token-session",
    2_000_000,
    signers,
    policies
  );

  const tx = new TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: NETWORK,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();

  const sim      = await server.simulateTransaction(tx);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(adminKeypair);

  const response = await server.sendTransaction(prepared);
  console.log("Context rule added in tx:", response.hash);
}
```

---

### Recipe 3 — Offline session permission pre-check

Validate a proposed call locally before spending an RPC round-trip.

```ts
import {
  simulateSessionPolicyCall,
  type SessionPolicyRule,
  type SimulatedContractCall,
} from "@hook-hasp/sdk";

// Fetch once at session start (e.g. from SessionPolicyClient.getAllowedFns)
// and cache in app state.
const cachedRules: SessionPolicyRule[] = [
  {
    smartAccount:    "CACCOUNT...",
    contextRuleId:   0,
    allowedFns:      ["transfer", "approve"],
    targetContract:  "CTOKEN...",
    validUntilLedger: 2_000_000,
  },
];

function assertPermitted(
  fnName: string,
  targetContract: string,
  currentLedger: number
): void {
  const call: SimulatedContractCall = {
    targetContract,
    fnName,
    currentLedger,
    contextRuleType: "CallContract",
  };

  const result = simulateSessionPolicyCall(cachedRules, call);

  if (!result.allowed) {
    throw new Error(`Session denied: ${result.reason}`);
  }

  console.log(`Permitted by context rule #${result.matchedRuleId}`);
}

assertPermitted("transfer", "CTOKEN...", 1_500_000); // passes
assertPermitted("burn",     "CTOKEN...", 1_500_000); // throws SessionError(4)
```

---

### Recipe 4 — Parsing Soroban simulation errors

Translate raw RPC error values into user-facing feedback.

```ts
import { parseSorobanRpcError } from "@hook-hasp/client";
import { rpc } from "@stellar/stellar-sdk";
import type { Transaction } from "@stellar/stellar-sdk";

async function safeSimulate(
  server: rpc.Server,
  tx: Transaction
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const sim = await server.simulateTransaction(tx);

  if (rpc.Api.isSimulationError(sim)) {
    const parsed = parseSorobanRpcError(sim.error);
    // parsed.code  → numeric error code (e.g. 4 for "method not permitted")
    // parsed.message → user-facing string
    // parsed.raw   → original RPC string for logs/telemetry
    throw new Error(parsed.message);
  }

  return sim as rpc.Api.SimulateTransactionSuccessResponse;
}

// In a catch block:
try {
  await safeSimulate(server, myTx);
} catch (err) {
  const parsed = parseSorobanRpcError(err);
  displayToast(parsed.message);         // user sees a plain-English message
  logToTelemetry({ raw: parsed.raw });  // keep full detail for debugging
}
```

---

### Recipe 5 — Multi-signer transaction assembly

Add both a Delegated (mobile wallet) signer and an External (WebAuthn passkey) signer to a Default context rule.

```ts
import {
  LatchSmartAccountClient,
  type SignerType,
} from "@hook-hasp/sdk";
import { Keypair, Networks, TransactionBuilder, rpc } from "@stellar/stellar-sdk";

const SMART_ACCOUNT = "CACCOUNT...";
const RPC_URL       = "https://soroban-testnet.stellar.org";
const NETWORK       = Networks.TESTNET;

const client = new LatchSmartAccountClient({
  contractId: SMART_ACCOUNT,
  rpcUrl: RPC_URL,
  networkPassphrase: NETWORK,
});

/**
 * passkeyPublicKey — 65-byte uncompressed P-256 public key from the
 * WebAuthn registration response (response.getPublicKey()).
 */
async function addMultiSignerRule(
  adminKeypair: Keypair,
  delegatePubkey: string,
  passkeyPublicKey: Uint8Array
): Promise<void> {
  const server  = new rpc.Server(RPC_URL);
  const account = await server.getAccount(adminKeypair.publicKey());

  const signers: SignerType[] = [
    { kind: "Delegated", address: delegatePubkey },
    {
      kind:     "External",
      verifier: "CWEBAUTHN_VERIFIER...",
      keyData:  passkeyPublicKey,
    },
  ];

  const op = client.buildAddContextRuleOp(
    { kind: "Default" },
    "multi-signer-default",
    undefined,     // no expiry
    signers,
    new Map()      // no policy constraints on the Default rule
  );

  const tx = new TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: NETWORK,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();

  const sim      = await server.simulateTransaction(tx);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(adminKeypair);

  const response = await server.sendTransaction(prepared);
  console.log("Multi-signer rule added in tx:", response.hash);
}
```

---

## 8. Error Code Catalog

The following codes appear in `SOROBAN_ERROR_DICTIONARY` and are matched by `parseSorobanRpcError` via the `Error(Contract, #N)` pattern.

| Code | Contract | Message |
|---|---|---|
| 1 | session-policy | Session policy is not installed for this smart account rule. |
| 2 | session-policy | Session policy only supports CallContract context rules. |
| 3 | session-policy | Session policy allowed_fns list is empty or exceeds the maximum. |
| 4 | session-policy | This contract method is not permitted by the active session policy. |
| 5 | session-policy | Session policy is already installed for this context rule. |
| 101 | spending-limit | Spending limit exceeded for this asset. |
| 102 | spending-limit | Spending limit period has not been initialized. |
| 103 | spending-limit | Oracle price is stale or unavailable for this asset. |
| 104 | spending-limit | Token decimals or price conversion overflowed. |
| 3000 | stellar-accounts | Context rule not found on this smart account. |
| 3001 | stellar-accounts | Signer is not authorized for this context rule. |
| 3002 | stellar-accounts | Context rule has expired. |
| 3119 | stellar-accounts | Invalid WebAuthn public key length (expected ≥ 65 bytes). |
| 4000 | latch-smart-account | No deployed satellite contract found at the requested index. |
| 4001 | latch-smart-account | Deployed contract counter reached maximum capacity (u32::MAX). |

Any code not in the dictionary produces `"Contract execution failed with error code #N."` where `N` is the raw number.
