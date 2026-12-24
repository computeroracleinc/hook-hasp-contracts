# event-indexer

Soroban event indexer (issue #246). Event types and field types are loaded at runtime from `docs/EVENT_INDEXING_SCHEMA.json` (`loadSchema`), so every event in the schema is accepted and anything else is dead-lettered.

- `event-indexer.ts`: decoder + validator, `EventIndexer` (backfill from `startLedger`, cursor resume, exponential backoff on RPC errors), ports (`EventRpc`, `ScValDecoder`, `ContractResolver`, `IndexerStore`) and an in-memory store.
- `schema.sql`: PostgreSQL migration (all tables from the issue, plus `events` and `dead_letter_events`, and the requested indexes). Exactly-once: `INSERT ... ON CONFLICT DO NOTHING` plus checkpoint upsert in one transaction (`commitBatch`).

Not done / needs infra: real XDR decoding (inject an `@stellar/stellar-sdk` backed `ScValDecoder`), a pg-backed `IndexerStore`, the typed projection tables (`accounts`, `account_signers`, ... are created but only the canonical `events` table is populated by the port contract), and Testnet/Postgres integration tests. Nothing here has been run.
