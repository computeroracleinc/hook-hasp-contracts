# Hook-Hasp Integration Test Harness

End-to-end integration tests and k6 load benchmarks for the full Hook-Hasp backend stack.

## Quick start

```bash
# From the repo root — boots all dependencies, deploys contracts, runs E2E tests, tears down.
npm run test:integration
```

## Directory layout

```
integration/
├── docker/
│   ├── docker-compose.yml      # PostgreSQL 16, Redis 7, Stellar Quickstart
│   ├── init-db.sql             # Schema applied to PostgreSQL on first start
│   ├── Dockerfile.stub         # Lightweight deterministic Soroban RPC stub image
│   └── stub-server.js          # Stub server implementation (Node.js)
├── test/
│   ├── helpers.ts              # Shared env loader, RPC client, crypto helpers
│   ├── account-creation.test.ts   # Account creation → indexer ingestion → query parity
│   ├── multisig-e2e.test.ts       # Multisig proposal → co-signing → threshold → execution
│   └── gasless-relay.test.ts      # Quote → forward → confirmation → webhook delivery
├── load/
│   ├── relayer-quote.js        # k6: 50 RPS /v1/relay/quote, p95 < 500ms
│   ├── account-events.js       # k6: 100 RPS /v1/accounts/:id/events, p95 < 300ms
│   └── websocket-subscribers.js# k6: 500 concurrent WebSocket connections
├── reports/                    # Generated benchmark reports (gitignored)
├── bootstrap-integration.sh    # Deploys contracts onto the local Stellar node
├── package.json
└── tsconfig.json
```

## Running the E2E tests

### Full stack (Docker Compose + contract deploy)

```bash
# From the repo root:
npm run test:integration

# Or, from the integration/ directory:
npm run docker:up          # start services
bash bootstrap-integration.sh   # deploy contracts
npm run test:e2e           # run TypeScript tests
npm run docker:down        # tear down
```

### Against an external stack

```bash
# Point at an already-running network:
SKIP_DOCKER=true \
SKIP_BOOTSTRAP=true \
STELLAR_RPC_URL=https://soroban-testnet.stellar.org \
  npm run test:integration
```

### Stub RPC mode (fastest, no Stellar node needed)

```bash
# Start the stub only:
docker compose -f integration/docker/docker-compose.yml --profile stub up -d rpc-stub

STELLAR_RPC_URL=http://localhost:18080 \
SKIP_BOOTSTRAP=true \
  npm run test:e2e
```

## Running the k6 load tests

Install k6: https://k6.io/docs/getting-started/installation/

```bash
# Individual scripts (from the repo root):
npm run load:quote    # 50 RPS relayer-quote benchmark
npm run load:events   # 100 RPS account-events benchmark
npm run load:ws       # 500 concurrent WebSocket subscribers

# All three sequentially:
npm run load:all
```

Reports are written to `integration/reports/` as JSON and HTML files.

### Thresholds

| Endpoint                     | RPS / connections | p95 latency | Error rate |
|------------------------------|-------------------|-------------|------------|
| `POST /v1/relay/quote`       | 50 RPS            | < 500ms     | < 0.1%     |
| `GET /v1/accounts/:id/events`| 100 RPS           | < 300ms     | < 0.1%     |
| WebSocket subscribers        | 500 concurrent    | ACK < 2s    | < 0.1%     |

## CI

The `.github/workflows/integration-benchmark.yml` workflow:
- Runs on every PR touching `integration/` or `scripts/` paths.
- Runs weekly on Monday 03:00 UTC for benchmark history.
- Can be triggered manually via **workflow_dispatch** with optional relayer/indexer URLs for load tests.

## Environment variables

| Variable                 | Default                            | Purpose                           |
|--------------------------|------------------------------------|-----------------------------------|
| `STELLAR_RPC_URL`        | `http://localhost:18000`           | Soroban RPC endpoint              |
| `RELAYER_URL`            | `http://localhost:4000`            | latch-relayer HTTP API            |
| `INDEXER_URL`            | `http://localhost:3000`            | Event indexer HTTP API            |
| `WS_URL`                 | `ws://localhost:4000/v1/ws`        | latch-relayer WebSocket           |
| `WEBHOOK_COLLECTOR_URL`  | `http://localhost:5000`            | Test webhook receiver             |
| `SKIP_DOCKER`            | `false`                            | Skip Docker Compose lifecycle     |
| `SKIP_BOOTSTRAP`         | `false`                            | Skip contract deployment          |
| `KEEP_DOCKER`            | `false`                            | Leave containers running after tests |
| `RUN_LOAD_TESTS`         | `false`                            | Run k6 smoke pass during `npm run test:integration` |
