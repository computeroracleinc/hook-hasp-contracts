# @hook-hasp/sdk

TypeScript SDK for interacting with Hook-Hasp (Latch) Soroban smart accounts on the Stellar network.

## Table of Contents

- [Installation](#installation)
- [Peer Dependencies](#peer-dependencies)
- [ESM / CJS Usage](#esm--cjs-usage)
- [TypeScript Configuration](#typescript-configuration)
- [Quick Start](#quick-start)
- [API Reference](#api-reference)
  - [LatchSmartAccountClient](#latchsmartaccountclient)
  - [SessionPolicyClient](#sessionpolicyclient)
  - [encodeSessionPolicyParams](#encodesessionpolicyparams)
  - [encodeRecipientAllowlistParams](#encoderecipientallowlistparams)
  - [simulateSessionPolicyCall](#simulatesessionpolicycall)
  - [simulateTransactionWithSessionPolicy](#simulatetransactionwithsessionpolicy)
  - [Types](#types)
- [Recipes](#recipes)
  - [Counterfactual address lookup](#recipe-1-counterfactual-address-lookup)
  - [Adding a CallContract rule](#recipe-2-adding-a-callcontract-rule)
  - [Offline session permission pre-check](#recipe-3-offline-session-permission-pre-check)
  - [Parsing Soroban simulation errors](#recipe-4-parsing-soroban-simulation-errors)
  - [Multi-signer transaction assembly](#recipe-5-multi-signer-transaction-assembly)

---

## Installation

```bash
npm install @hook-hasp/sdk
# or
yarn add @hook-hasp/sdk
```

## Peer Dependencies

```bash
npm install @stellar/stellar-sdk@^13.1.0
```

`@stellar/stellar-sdk` is a peer dependency and must be installed separately. The SDK does not bundle it.

## ESM / CJS Usage

The compiled output lives in `dist/`. The package exposes:

| Field | Path |
|---|---|
| `main` | `dist/index.js` (CJS) |
| `types` | `dist/index.d.ts` |

```ts
// ESM (TypeScript, Vite, modern Node)
import { LatchSmartAccountClient, simulateSessionPolicyCall } from "@hook-hasp/sdk";

// CJS (plain Node.js)
const { LatchSmartAccountClient } = require("@hook-hasp/sdk");
```

## TypeScript Configuration

Minimum `tsconfig.json` settings:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "skipLibCheck": true
  }
}
```

If you use `"module": "ESNext"` with a bundler set `"moduleResolution": "Bundler"` instead.

---

## Quick Start

```ts
import { LatchSmartAccountClient } from "@hook-hasp/sdk";

const client = new LatchSmartAccountClient({
  contractId: "CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
});

const count = await client.getDeployedContractCount("GDXXXX...");
console.log("Deployed satellites:", count);
```

---

## API Reference

### `LatchSmartAccountClient`

Typed client for the `LatchSmartAccount` Soroban contract.

```ts
import { LatchSmartAccountClient } from "@hook-hasp/sdk";
```

#### Constructor

```ts
new LatchSmartAccountClient(options: SmartAccountClientOptions)
```

| Parameter | Type | Description |
|---|---|---|
| `options.contractId` | `string` | Strkey address (`C…`) of the deployed `LatchSmartAccount` |
| `options.rpcUrl` | `string` | Soroban RPC endpoint URL |
| `options.networkPassphrase` | `string` | Stellar network passphrase |

**Public properties:**

| Property | Type | Description |
|---|---|---|
| `contract` | `Contract` | Underlying `@stellar/stellar-sdk` `Contract` instance |
| `server` | `rpc.Server` | Soroban RPC server instance |
| `networkPassphrase` | `string` | Network passphrase used for transaction building |

---

#### `buildBatchAddSignerOp`

Builds a `batch_add_signer` XDR operation for adding multiple signers to an existing context rule. The returned operation must be included in a transaction and submitted by an authorized source account.

```ts
buildBatchAddSignerOp(contextRuleId: number, signers: SignerType[]): xdr.Operation
```

| Parameter | Type | Description |
|---|---|---|
| `contextRuleId` | `number` | `u32` ID of the context rule to update |
| `signers` | `SignerType[]` | One or more signers to add (see [`SignerType`](#signertype)) |

**Returns:** `xdr.Operation` — a Soroban `invokeHostFunction` operation ready to be added to a `TransactionBuilder`.

**Example:**

```ts
const op = client.buildBatchAddSignerOp(0, [
  { kind: "Delegated", address: "GDELEGATED..." },
]);
```

---

#### `buildAddContextRuleOp`

Builds an `add_context_rule` XDR operation. Use this to install a new context rule (and optional policies) on the smart account.

```ts
buildAddContextRuleOp(
  contextType: ContextRuleType,
  name: string,
  validUntil: number | undefined,
  signers: SignerType[],
  policies: Map<string, xdr.ScVal>
): xdr.Operation
```

| Parameter | Type | Description |
|---|---|---|
| `contextType` | `ContextRuleType` | Rule scope — `Default`, `CallContract`, or `CreateContract` |
| `name` | `string` | Human-readable label for the rule |
| `validUntil` | `number \| undefined` | Expiry ledger sequence, or `undefined` for no expiry |
| `signers` | `SignerType[]` | Signers authorized under this rule |
| `policies` | `Map<string, xdr.ScVal>` | Map of policy contract addresses to their encoded params |

**Returns:** `xdr.Operation`

**Example:**

```ts
import { encodeSessionPolicyParams } from "@hook-hasp/sdk";

const policies = new Map([
  ["CPOLICY...", encodeSessionPolicyParams(["transfer", "approve"])],
]);

const op = client.buildAddContextRuleOp(
  { kind: "CallContract", contractAddress: "CTARGET..." },
  "defi-session",
  undefined,
  [{ kind: "Delegated", address: "GDELEGATED..." }],
  policies
);
```

---

#### `buildDeployContractOp`

Builds a `deploy_contract` XDR operation to deploy a satellite contract from this smart account.

```ts
buildDeployContractOp(
  wasmHash: Uint8Array,
  salt: Uint8Array,
  constructorArgs?: xdr.ScVal[]
): xdr.Operation
```

| Parameter | Type | Description |
|---|---|---|
| `wasmHash` | `Uint8Array` | 32-byte SHA-256 hash of the uploaded Wasm |
| `salt` | `Uint8Array` | 32-byte deployment salt for address determinism |
| `constructorArgs` | `xdr.ScVal[]` | Optional constructor arguments (default: `[]`) |

**Returns:** `xdr.Operation`

---

#### `getDeployedContractCount`

Queries `get_deployed_contract_count` on-chain via Soroban RPC simulation.

```ts
async getDeployedContractCount(sourcePublicKey: string): Promise<number>
```

| Parameter | Type | Description |
|---|---|---|
| `sourcePublicKey` | `string` | Public key (`G…`) used as the transaction source |

**Returns:** `Promise<number>` — the total number of satellite contracts deployed from this smart account.

**Throws:** `Error` if the RPC simulation fails or returns no result.

---

#### `getDeployedContract`

Queries `get_deployed_contract(index)` on-chain via Soroban RPC simulation.

```ts
async getDeployedContract(sourcePublicKey: string, index: number): Promise<DeployedContractRecord>
```

| Parameter | Type | Description |
|---|---|---|
| `sourcePublicKey` | `string` | Public key used as the transaction source |
| `index` | `number` | Zero-based index into the deployed contracts list |

**Returns:** `Promise<DeployedContractRecord>` — `{ address: string; wasmHash: Uint8Array }`.

**Throws:** `Error` if simulation fails, or if the index is out of bounds (contract error `#4000`).

---

### `SessionPolicyClient`

Typed client for the `session-policy` Soroban contract.

```ts
import { SessionPolicyClient } from "@hook-hasp/sdk";
```

#### Constructor

```ts
new SessionPolicyClient(contractId: string, rpcUrl: string, networkPassphrase: string)
```

| Parameter | Type | Description |
|---|---|---|
| `contractId` | `string` | Strkey address of the `session-policy` contract |
| `rpcUrl` | `string` | Soroban RPC endpoint URL |
| `networkPassphrase` | `string` | Stellar network passphrase |

**Public properties:**

| Property | Type |
|---|---|
| `contract` | `Contract` |
| `server` | `rpc.Server` |
| `networkPassphrase` | `string` |

---

#### `getAllowedFns`

Reads the list of function names permitted under a given context rule for a smart account, by calling `get_allowed_fns` via RPC simulation.

```ts
async getAllowedFns(
  sourcePublicKey: string,
  contextRuleId: number,
  smartAccount: string
): Promise<string[]>
```

| Parameter | Type | Description |
|---|---|---|
| `sourcePublicKey` | `string` | Public key used as the transaction source |
| `contextRuleId` | `number` | `u32` ID of the context rule |
| `smartAccount` | `string` | Strkey address of the smart account |

**Returns:** `Promise<string[]>` — array of allowed function name symbols.

**Throws:** `Error` if simulation fails or returns no result.

**Example:**

```ts
const policyClient = new SessionPolicyClient(
  "CPOLICY...",
  "https://soroban-testnet.stellar.org",
  "Test SDF Network ; September 2015"
);

const fns = await policyClient.getAllowedFns("GSOURCE...", 0, "CACCOUNT...");
console.log(fns); // ["transfer", "approve"]
```

---

### `encodeSessionPolicyParams`

Encodes the `SessionAccountParams` map (`{ allowed_fns: [...] }`) as an `xdr.ScVal` for passing to `add_context_rule`.

```ts
function encodeSessionPolicyParams(allowedFns: string[]): xdr.ScVal
```

| Parameter | Type | Description |
|---|---|---|
| `allowedFns` | `string[]` | Function name symbols the session is permitted to call |

**Returns:** `xdr.ScVal` — a Soroban map `ScVal` encoding `{ allowed_fns: Symbol[] }`.

**Example:**

```ts
import { encodeSessionPolicyParams } from "@hook-hasp/sdk";

const params = encodeSessionPolicyParams(["transfer", "approve"]);
```

---

### `encodeRecipientAllowlistParams`

Encodes the `RecipientAllowlistParams` map (`{ allowed_recipients: [...] }`) as an `xdr.ScVal`.

```ts
function encodeRecipientAllowlistParams(allowedRecipients: string[]): xdr.ScVal
```

| Parameter | Type | Description |
|---|---|---|
| `allowedRecipients` | `string[]` | Strkey addresses (`G…` or `C…`) permitted as recipients |

**Returns:** `xdr.ScVal` — a Soroban map `ScVal` encoding `{ allowed_recipients: Address[] }`.

**Example:**

```ts
import { encodeRecipientAllowlistParams } from "@hook-hasp/sdk";

const params = encodeRecipientAllowlistParams([
  "GDEST1...",
  "GDEST2...",
]);
```

---

### `simulateSessionPolicyCall`

Pure client-side pre-validation of a contract call against a set of `session-policy` rules. No network request is made — this is entirely local.

```ts
function simulateSessionPolicyCall(
  rules: SessionPolicyRule[],
  call: SimulatedContractCall
): SessionSimulationResult
```

| Parameter | Type | Description |
|---|---|---|
| `rules` | `SessionPolicyRule[]` | Active rules fetched or cached for the smart account |
| `call` | `SimulatedContractCall` | The proposed call to validate |

**Returns:** [`SessionSimulationResult`](#sessionsimulationresult)

**Validation logic:**

1. Rejects immediately if `call.contextRuleType !== "CallContract"` → `SessionError(2)`.
2. Finds rules matching `call.targetContract`.
3. If none match → `SessionError(1)`.
4. For each matching rule, skips expired ones (ledger > `validUntilLedger`).
5. If `call.fnName` is in `rule.allowedFns` → `{ allowed: true, matchedRuleId }`.
6. If all rules are expired → expiry reason.
7. Otherwise → `SessionError(4)` (method not permitted).

**Example:**

```ts
import { simulateSessionPolicyCall } from "@hook-hasp/sdk";

const result = simulateSessionPolicyCall(
  [
    {
      smartAccount: "CACCOUNT...",
      contextRuleId: 0,
      allowedFns: ["transfer"],
      targetContract: "CTOKEN...",
      validUntilLedger: 999999,
    },
  ],
  {
    targetContract: "CTOKEN...",
    fnName: "transfer",
    currentLedger: 500000,
    contextRuleType: "CallContract",
  }
);

if (!result.allowed) {
  console.error(result.reason);
}
```

---

### `simulateTransactionWithSessionPolicy`

Combines local rule validation with an on-chain Soroban RPC `simulateTransaction` call. Only makes the network round-trip if the local check passes.

```ts
async function simulateTransactionWithSessionPolicy(
  server: rpc.Server,
  tx: Transaction,
  rules: SessionPolicyRule[],
  call: SimulatedContractCall
): Promise<SessionSimulationResult & { rpcSimulated?: boolean }>
```

| Parameter | Type | Description |
|---|---|---|
| `server` | `rpc.Server` | Soroban RPC server instance |
| `tx` | `Transaction` | Fully-built Stellar transaction |
| `rules` | `SessionPolicyRule[]` | Active session-policy rules |
| `call` | `SimulatedContractCall` | The proposed call descriptor |

**Returns:** `SessionSimulationResult` extended with `rpcSimulated: boolean` indicating whether the RPC round-trip was made.

**Throws:** Never throws — RPC errors are captured in `result.reason`.

---

### Types

#### `SignerType`

Discriminated union describing a signer attached to a context rule.

```ts
type SignerType =
  | { kind: "Delegated"; address: string }
  | { kind: "External"; verifier: string; keyData: Uint8Array };
```

| Variant | Fields | Description |
|---|---|---|
| `Delegated` | `address: string` | An on-chain Stellar account (`G…`) acting as a delegated signer |
| `External` | `verifier: string`, `keyData: Uint8Array` | An off-chain verifier contract plus raw key bytes (e.g. WebAuthn passkey) |

---

#### `ContextRuleType`

Discriminated union for the scope of a context rule.

```ts
type ContextRuleType =
  | { kind: "Default" }
  | { kind: "CallContract"; contractAddress: string }
  | { kind: "CreateContract"; wasmHash: Uint8Array };
```

| Variant | Fields | Description |
|---|---|---|
| `Default` | — | Applies to all calls not matched by a more specific rule |
| `CallContract` | `contractAddress: string` | Scoped to calls targeting a specific contract |
| `CreateContract` | `wasmHash: Uint8Array` | Scoped to deploying contracts with a specific Wasm hash |

---

#### `ContextRule`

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
| `id` | `number` | `u32` rule identifier |
| `contextType` | `ContextRuleType` | Scope of the rule |
| `name` | `string` | Human-readable label |
| `signers` | `SignerType[]` | Authorized signers |
| `policies` | `string[]` | Contract addresses of installed policies |
| `validUntil` | `number \| undefined` | Expiry ledger sequence (absent means no expiry) |

---

#### `SessionPolicyRule`

A single decoded entry from the `session-policy` contract's storage, used by the client-side simulator.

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
| `smartAccount` | `string` | Smart account this rule belongs to |
| `contextRuleId` | `number` | Matching context rule ID on the smart account |
| `allowedFns` | `string[]` | Permitted function names |
| `targetContract` | `string` | Permitted target contract address |
| `validUntilLedger` | `number \| undefined` | Expiry ledger; absent means no expiry |

---

#### `SimulatedContractCall`

Descriptor for a proposed contract call, used by `simulateSessionPolicyCall`.

```ts
interface SimulatedContractCall {
  targetContract: string;
  fnName: string;
  currentLedger: number;
  contextRuleType: ContextRuleType["kind"];
}
```

---

#### `SessionSimulationResult`

Result returned by `simulateSessionPolicyCall`.

```ts
interface SessionSimulationResult {
  allowed: boolean;
  reason?: string;
  matchedRuleId?: number;
}
```

| Field | Type | Description |
|---|---|---|
| `allowed` | `boolean` | Whether the call is permitted |
| `reason` | `string \| undefined` | Human-readable denial reason (present when `allowed` is `false`) |
| `matchedRuleId` | `number \| undefined` | ID of the rule that permitted the call (present when `allowed` is `true`) |

---

#### `DeployedContractRecord`

Returned by `LatchSmartAccountClient.getDeployedContract`.

```ts
interface DeployedContractRecord {
  address: string;
  wasmHash: Uint8Array;
}
```

---

## Recipes

### Recipe 1: Counterfactual address lookup

Compute the deterministic address a satellite contract will have before deploying it.

```ts
import { hash, StrKey, xdr } from "@stellar/stellar-sdk";
import * as crypto from "node:crypto";

/**
 * Derives the contract address that would result from a `deploy_contract` call
 * issued by `deployerAddress` with the given `salt` and `wasmHash`.
 */
function counterfactualContractAddress(
  deployerAddress: string,
  salt: Uint8Array,
  wasmHash: Uint8Array
): string {
  // Stellar contract IDs are SHA-256( 0x01 || networkId || preimage )
  // where preimage = ScContractExecutable + deployer + salt
  const networkId = hash(
    Buffer.from("Test SDF Network ; September 2015")
  );

  const deployerBytes = StrKey.decodeContract(deployerAddress);

  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: networkId,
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

  const contractId = hash(preimage.toXDR());
  return StrKey.encodeContract(contractId);
}

// Usage
const salt = crypto.getRandomValues(new Uint8Array(32));
const wasmHash = new Uint8Array(32); // replace with real hash
const future = counterfactualContractAddress("CDEPLOYER...", salt, wasmHash);
console.log("Will deploy to:", future);
```

---

### Recipe 2: Adding a CallContract rule

Install a scoped session that permits `transfer` and `approve` on a specific token contract, expiring at ledger 2 000 000.

```ts
import {
  LatchSmartAccountClient,
  encodeSessionPolicyParams,
  type SignerType,
} from "@hook-hasp/sdk";
import {
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
} from "@stellar/stellar-sdk";

const SESSION_POLICY_CONTRACT = "CPOLICY...";
const TOKEN_CONTRACT = "CTOKEN...";
const SMART_ACCOUNT = "CACCOUNT...";
const RPC_URL = "https://soroban-testnet.stellar.org";
const NETWORK = Networks.TESTNET;

const client = new LatchSmartAccountClient({
  contractId: SMART_ACCOUNT,
  rpcUrl: RPC_URL,
  networkPassphrase: NETWORK,
});

async function addCallContractRule(adminKeypair: Keypair, delegatePubkey: string) {
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(adminKeypair.publicKey());

  const signers: SignerType[] = [{ kind: "Delegated", address: delegatePubkey }];

  const policies = new Map([
    [SESSION_POLICY_CONTRACT, encodeSessionPolicyParams(["transfer", "approve"])],
  ]);

  const op = client.buildAddContextRuleOp(
    { kind: "CallContract", contractAddress: TOKEN_CONTRACT },
    "token-session",
    2_000_000, // validUntilLedger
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

  const simResult = await server.simulateTransaction(tx);
  const assembled = rpc.assembleTransaction(tx, simResult).build();
  assembled.sign(adminKeypair);

  const response = await server.sendTransaction(assembled);
  console.log("Context rule submitted:", response.hash);
}
```

---

### Recipe 3: Offline session permission pre-check

Before building or submitting a transaction, verify locally that a delegated signer's session allows the intended call.

```ts
import {
  simulateSessionPolicyCall,
  type SessionPolicyRule,
  type SimulatedContractCall,
} from "@hook-hasp/sdk";

// Rules would typically be fetched once and cached (e.g. from SessionPolicyClient.getAllowedFns)
const cachedRules: SessionPolicyRule[] = [
  {
    smartAccount: "CACCOUNT...",
    contextRuleId: 0,
    allowedFns: ["transfer", "approve"],
    targetContract: "CTOKEN...",
    validUntilLedger: 2_000_000,
  },
];

function checkPermission(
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
    throw new Error(`Permission denied: ${result.reason}`);
  }

  console.log(`Permitted by rule #${result.matchedRuleId}`);
}

// Before sending a transaction
checkPermission("transfer", "CTOKEN...", 1_500_000); // passes
checkPermission("burn", "CTOKEN...", 1_500_000);     // throws: SessionError(4)
```

---

### Recipe 4: Parsing Soroban simulation errors

Translate raw RPC error strings into user-facing messages in a dApp.

```ts
import { parseSorobanRpcError } from "@hook-hasp/client"; // from client/ package

async function submitWithFeedback(
  server: import("@stellar/stellar-sdk").rpc.Server,
  tx: import("@stellar/stellar-sdk").Transaction
): Promise<string> {
  try {
    const sim = await server.simulateTransaction(tx);

    if (import("@stellar/stellar-sdk").rpc.Api.isSimulationError(sim)) {
      const parsed = parseSorobanRpcError(sim.error);
      // Show parsed.message to the user; log parsed.raw for debugging
      throw new Error(parsed.message);
    }

    const assembled = import("@stellar/stellar-sdk").rpc
      .assembleTransaction(tx, sim)
      .build();

    const result = await server.sendTransaction(assembled);
    return result.hash;
  } catch (err) {
    const parsed = parseSorobanRpcError(err);
    console.error("[raw]", parsed.raw);
    throw new Error(parsed.message);
  }
}
```

---

### Recipe 5: Multi-signer transaction assembly

Add both a Delegated signer and an External (WebAuthn passkey) signer to a context rule, then build the transaction.

```ts
import {
  LatchSmartAccountClient,
  type SignerType,
} from "@hook-hasp/sdk";
import {
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
} from "@stellar/stellar-sdk";

const SMART_ACCOUNT = "CACCOUNT...";
const RPC_URL = "https://soroban-testnet.stellar.org";
const NETWORK = Networks.TESTNET;

const client = new LatchSmartAccountClient({
  contractId: SMART_ACCOUNT,
  rpcUrl: RPC_URL,
  networkPassphrase: NETWORK,
});

async function addMultiSignerRule(adminKeypair: Keypair) {
  const server = new rpc.Server(RPC_URL);
  const account = await server.getAccount(adminKeypair.publicKey());

  // Compressed P-256 public key from a passkey (65 bytes uncompressed)
  const passkeyPublicKey = new Uint8Array(65);
  // ... populate from WebAuthn registration response ...

  const signers: SignerType[] = [
    // On-chain delegated key (mobile wallet)
    { kind: "Delegated", address: "GDELEGATED..." },
    // Off-chain WebAuthn passkey verified by an external verifier contract
    {
      kind: "External",
      verifier: "CWEBAUTHN_VERIFIER...",
      keyData: passkeyPublicKey,
    },
  ];

  const op = client.buildAddContextRuleOp(
    { kind: "Default" },
    "multi-signer-default",
    undefined, // no expiry
    signers,
    new Map() // no policies on the default rule
  );

  const tx = new TransactionBuilder(account, {
    fee: "1000000",
    networkPassphrase: NETWORK,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();

  const simResult = await server.simulateTransaction(tx);
  const assembled = rpc.assembleTransaction(tx, simResult).build();
  assembled.sign(adminKeypair);

  const response = await server.sendTransaction(assembled);
  console.log("Multi-signer rule added:", response.hash);
}
```
