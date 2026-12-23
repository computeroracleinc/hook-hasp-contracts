---
title: Quickstart
description: Deploy your first Hook-Hasp smart account in under 10 minutes.
---

> This page is sourced from the repository root. For full content see
> [README.md](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/README.md)
> and
> [docs/BUILD.md](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/BUILD.md).

## Prerequisites

- Rust toolchain (`rustup`) with the `wasm32-unknown-unknown` target
- Stellar CLI ≥ v21 (`cargo install stellar-cli`)
- Node.js ≥ 20 (for the TypeScript SDK)

## Clone and build

```bash
git clone https://github.com/computeroracleinc/hook-hasp-contracts.git
cd hook-hasp-contracts
./scripts/build-reproducible.sh
```

## Deploy to Testnet

```bash
./scripts/bootstrap-testnet.sh
```

This script funds a test account, deploys the factory contract, registers a
WebAuthn verifier, and prints the deployed contract IDs.

## Next steps

- Read the [Architecture](/get-started/architecture/) guide.
- Explore [Smart Contracts](/contracts/factory/) for detailed specs.
- Integrate using the [TypeScript SDK](/integrations/sdk/).
