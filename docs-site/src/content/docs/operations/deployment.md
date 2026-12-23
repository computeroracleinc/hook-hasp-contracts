---
title: Deployment
description: Deploying Hook-Hasp contracts to Testnet and Mainnet.
---

> Full guide: [`docs/BUILD.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/BUILD.md)

## Testnet bootstrap

```bash
./scripts/bootstrap-testnet.sh
```

This script:
1. Funds a keypair via Friendbot.
2. Builds all contracts (`--release`).
3. Deploys factory, verifiers, and policies.
4. Writes contract IDs to `deployments/testnet.json`.

## Mainnet deployment

1. Build reproducibly: `./scripts/build-reproducible.sh`
2. Upload WASM: `stellar contract upload --wasm target/.../*.wasm --network mainnet`
3. Deploy factory with admin key.
4. Register verifiers and policies.
5. Add deployed IDs to `deployments/ttl-targets.json`.
6. Run the TTL Keeper immediately after deployment.

See the [Operator Runbook](/operations/runbook/) for post-deployment operations.
