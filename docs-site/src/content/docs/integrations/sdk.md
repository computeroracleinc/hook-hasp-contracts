---
title: TypeScript SDK
description: Typed client library for integrating Hook-Hasp smart accounts into dApps.
---

> Source: `sdk/`

The TypeScript SDK provides typed bindings for all Hook-Hasp contracts and
helper utilities for constructing permit-signed operations.

```typescript
import { LatchClient } from '@hook-hasp/sdk';

const client = new LatchClient({
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  contractId: 'C...',
});

// Build a sponsored operation
const op = await client.buildOperation({ ... });
// Sign and submit via the relayer
await client.submitGasless(op, signerKey);
```

## Installation

```bash
npm install @hook-hasp/sdk
```
