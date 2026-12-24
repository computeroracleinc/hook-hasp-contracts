# Idempotent submission ledger (#261)
State machine `QUEUED -> SIGNED -> BROADCAST -> CONFIRMED | FAILED | EXPIRED`, `Idempotency-Key` dedup, 5s reconciler.
Ports: `LedgerStore` (PostgreSQL, needs `UNIQUE(idempotency_key)`), `RpcPort` (Soroban RPC), `EventBus` (Redis Pub/Sub).
Only in-memory store is provided; SQL adapter, Redis adapter, and the `POST /v1/relay/submit` HTTP handler are not included. Tests were written but not run (`tsx --test`).
