# webhook-delivery (#255)

Outbound webhook engine: subscription CRUD (as methods), event filters, `X-HookHasp-Signature: t=<unix>,v1=<hmac>` (HMAC-SHA256 over `t.body`; a second `v1` is added for the previous secret during the rotation grace window), `X-HookHasp-Event-Id`, SSRF guard (private/loopback/link-local/mapped IPv6, non-HTTPS in production, DNS re-check via a resolver port, re-checked at send time), 5 retries at 10s/1m/5m/30m/2h, DLQ with `replay`. Non-retryable 4xx (except 408/429) go straight to the DLQ.

Ports: `Transport` (HTTP POST), clock, DNS resolver. Queue and DLQ are in memory.

Stubbed: HTTP routes, BullMQ/Postgres `SKIP LOCKED` queue adapter, persisted secrets (production should encrypt at rest), `webhook_dlq` table, a real transport that pins the resolved IP.
