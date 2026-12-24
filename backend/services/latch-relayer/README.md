# latch-relayer (#243)

Core relayer logic for gasless sponsorship via `fee-forwarder`, as a framework-free `handle(method, path, body)` router plus `LatchRelayer` class.

- `POST /v1/relay/quote`, `POST /v1/relay/submit`, `GET /v1/relay/status/:relayId` (PENDING/SUBMITTED/CONFIRMED/FAILED/EXPIRED).
- Submit order: payload size vs `max_payload_size()` -> token enabled -> `get_circuit_breaker_paused` -> quote MAC/expiry -> simulate -> signature + fee-cap checks -> only then executor sign + submit.
- Errors are RFC 7807 with the parsed `Error(Contract, #N)` code mapped through `CONTRACT_ERRORS` (mirrors `FeeForwarderError`).
- Only pre-signed auth entries are accepted; the executor key sits behind the `ExecutorSigner` port (KMS/HSM; env-secret adapter must be dev-only and is not included).
- The `QuoteVerifier` port is satisfied by the `fee-quote` service's `FeeQuoteEngine` (not imported, to keep this directory independent).

Stubbed / needs infra: real Soroban RPC adapter (simulate, submit, getTransaction), node:http server entrypoint, durable store, background confirmation poller, and the Testnet end-to-end acceptance item. Tests use mocked RPC; nothing was run.
