---
title: Factory Contract
description: Deterministic deployment of Hook-Hasp smart accounts.
---

> Full specification: [`docs/factory-spec.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/factory-spec.md)

The Factory contract deploys new Latch smart accounts at deterministic
addresses derived from the deployer's public key and a user-supplied salt.
This allows dApps to predict the account address before it is funded.

## Key entry points

| Method | Auth | Description |
|---|---|---|
| `deploy_account(salt, verifier, policy)` | Anyone | Deploys a new smart account |
| `predict_address(deployer, salt)` | — | Returns the address without deploying |
| `upgrade(new_wasm_hash)` | Admin | Upgrades the factory WASM |
