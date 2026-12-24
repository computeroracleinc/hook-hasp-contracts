# security-watchdog (#256)

Consumes indexed account events, alerts owners on high-risk mutations (signer proposals, timelock reductions, pause/unpause, recovery, upgrade, threshold/weight changes) with `eta`, remaining window and a Studio cancellation deep link. `tick()` emits one 50% and one 90% reminder per pending proposal; Cancelled/Executed events stop reminders. Replays are deduplicated by event id.

Ports: `Notifier` (webhook/email/Telegram/Slack adapters), `WatchState`. Never signs or submits transactions.

Stubbed: real channel adapters, subscription lookup, event name mapping to the final indexer schema (names follow the issue), persistent state, and the Studio URL (placeholder).
