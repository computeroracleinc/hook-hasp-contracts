# ttl-keeper (#254)

Worker core that checks `liveUntilLedgerSeq` for instance, code and persistent keys (200 keys per `getLedgerEntries`), renews entries below `minLedgersRemaining`, batches them under a footprint cap, enforces a daily stroop budget (persisted per UTC day via `SpendStore`), logs every renewal hash, alerts on archived entries and on critical entries within 7 days of archival. `run(targets, true)` is `--dry-run`: no submission, no spend recorded.

Ports: `Rpc`, `Submitter` (builds/signs/submits `ExtendFootprintTtl`; the key lives behind it, none here), `SpendStore`, `Alerter`.

Stubbed: XDR key construction from `deployments/ttl-targets.json` (contract ids, wasm hashes), PostgreSQL target/spend adapters, real RPC and submitter, scheduler and CLI flag parsing, and the `RestoreFootprint` path for archived entries (alert only; see `docs/ARCHIVE_RESTORATION.md`). The footprint cap default (100) is a conservative placeholder, not a measured network limit. Testnet dry-run was not performed.
