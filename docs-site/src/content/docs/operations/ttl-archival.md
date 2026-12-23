---
title: TTL & Archival
description: Keeping Soroban contract state alive and restoring archived entries.
---

> Full document: [`docs/ARCHIVE_RESTORATION.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/ARCHIVE_RESTORATION.md)

## TTL Keeper

The `scripts/keepalive_singletons.sh` script extends the TTL of deployed
contract instances and WASM bytecode. Run it every 6 hours or more frequently
as a cron job.

Required environment variables:

| Variable | Description |
|---|---|
| `STELLAR_SECRET_KEY` | Funded signer account |
| `STELLAR_NETWORK` | `testnet` or `mainnet` |
| `STELLAR_TTL_TARGETS_FILE` | JSON file with `contract_ids` and `wasm_hashes` |

## Restoring archived state

If a contract instance or persistent storage entry has expired and been
archived, follow the procedure in `docs/ARCHIVE_RESTORATION.md`:

1. Identify the archived `LedgerKey` via `getLedgerEntries`.
2. Build a `RestoreFootprint` transaction.
3. Submit to the network.
4. Verify the entry is live again.
5. Optionally extend the TTL to avoid re-archival.

For a full walkthrough, see the [Operator Runbook](/operations/runbook/#74-singletonttlcritical).
