# SEP-41 token registry cache (#260)
Verified allowlist + on-demand metadata (port `MetadataSource`, to be backed by Soroban `simulateTransaction`), 24h positive / 5m negative cache (port `CacheStore`, Redis+PostgreSQL), lookalike flagging, batch cap 50.
Not included: the curated allowlist data (contract IDs are network specific and must come from operators), Redis/PG/RPC adapters, HTTP routes, live Testnet lookup, the <30ms benchmark. Tests not run.
