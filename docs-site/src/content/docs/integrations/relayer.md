---
title: Gasless Relayer
description: Submit sponsored transactions without requiring users to hold XLM.
---

The Latch Relayer is an off-chain service that wraps user permit-signed
operations in a Soroban transaction and pays the fee from the executor account.

## Integration pattern

1. The dApp builds an operation and requests the user's signature (WebAuthn or
   hardware wallet).
2. The signed operation is `POST`ed to the relayer's `/relay` endpoint.
3. The relayer wraps it in a sponsored transaction, signs with the executor
   key, and submits it to the Soroban RPC.
4. The relayer returns the transaction hash.

## Endpoint

```
POST /relay
Content-Type: application/json

{
  "operation": "<base64-encoded permit-signed op>",
  "signature": "<base64-encoded verifier signature>"
}
```

Response:

```json
{ "txHash": "..." }
```

## Self-hosting

See [Operator Runbook](/operations/runbook/) for deployment, sizing, and
incident response.
