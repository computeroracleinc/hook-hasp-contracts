# fee-quote (#244)

Deterministic fee-token quoting using `bigint` only. Converts simulated Soroban resource fee (plus optional `GasTierConfig` refund component) to a SEP-41 token via a median of >=2 independent price feeds; rounds up everywhere.

- Fail-safe: <2 fresh feeds (stale > 60 s) or spread > 3% => `QuoteError` status 503. A throwing feed is skipped (failover).
- Margin + volatility buffer in bps; `recommendedMaxFeeCap` = fee * capMultiplierBps.
- HMAC-SHA256 quote token with ledger expiry, stored in a `QuoteCache` port (Redis adapter not included; in-memory provided). `verify()` is what `/v1/relay/submit` calls.
- Rates are exact rationals (token base units per stroop), so 6/7/18-decimal tokens share one code path.

Stubbed: real Soroban RPC `Simulator`, DEX/CoinGecko/Pyth/Reflector feed adapters, Redis. `GasTierConfig` is passed in config (not fetched from chain). Tests written, nothing was run.
