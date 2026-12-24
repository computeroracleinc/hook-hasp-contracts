# Fee-forwarder sweep + revenue reconciler (#259)
Joins `SponsoredCallExecuted` events with Horizon fee records (fee-bump aware), appends immutable accounting rows, summarises P&L, exports integer-only CSV, and builds unsigned `sweep_tokens` proposals past a threshold.
Ports: `FeeSource` (Horizon), `BalanceSource` (SEP-41 balance), `AccountingStore` (PostgreSQL `relay_accounting_ledger`). Not included: event ingestion, SQL adapter, HTTP P&L endpoints, XDR building/simulation, price oracle. Tests not run.
