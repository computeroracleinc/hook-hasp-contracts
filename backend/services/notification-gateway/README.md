# notification-gateway

Real-time push gateway (issue #249), node builtins only.

- SSE over `node:http`: `GET /v1/stream?channel=<account:C...:events|account:C...:proposals|relay:<id>:status>`, envelope `{ version: 1, channel, eventId, timestamp, data }`, `id:` per frame.
- Bus port (`Bus`) bridges publishers (indexer, aggregator, relayer) to gateway instances; `InMemoryBus` provided. Per-channel ring buffer (50) gives `Last-Event-ID` replay; per-IP connection cap (429); heartbeat comments and idle sweep.

Not done: WebSocket framing (not implemented; SSE only), a Redis adapter for `Bus` (needs a redis client dependency) and cross-instance event ids (the ring buffer is per-process; a Redis stream would be needed for gap-free replay across instances), channel authentication/authorization (channels are validated for format only), and the `<500ms` and 1,000-subscription load tests. Nothing has been run.
