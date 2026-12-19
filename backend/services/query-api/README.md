# query-api

Read API over indexer state (issue #247).

- `query-api.ts`: `QueryService` (validation, 100 item page cap, stable `(ledgerSeq DESC, eventId DESC)` keyset cursors, 2s fee-analytics cache), `handleRest` dispatcher for `GET /v1/accounts/:address`, `/events`, `/v1/signers/:hash/accounts`, `/v1/analytics/fee-forwarder`, `/docs`, and a `makeResolvers` GraphQL resolver map.
- `schema.graphql`: GraphQL SDL, hand written.

Honest status: no GraphQL library is in the repo, so there is no GraphQL server; wire `schema.graphql` + `makeResolvers` into graphql-js/yoga when one is added. `checkGraphqlDepth` is a naive brace counter, not a complexity analysis. The OpenAPI 3.1 document is hand-maintained, not generated or validated. The store is a port with an in-memory adapter; a Postgres adapter, the `<50ms` p95 target and supertest-style HTTP tests are not done. Nothing has been run.
