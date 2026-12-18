#!/usr/bin/env bash
# scripts/run-integration.sh
#
# Single-command integration test runner.
# Invoked by `npm run test:integration` from the repo root.
#
# Lifecycle:
#   1. Start Docker Compose stack (postgres, redis, stellar).
#   2. Wait for all services to become healthy.
#   3. Run bootstrap-integration.sh to deploy contracts and write integration/.env.
#   4. Install integration/ Node dependencies.
#   5. Run the TypeScript E2E test suite via tsx.
#   6. Tear down Docker Compose stack (always, even on failure).
#
# Prerequisites: docker, docker compose v2, node >= 20, tsx (installed by npm i).
# Optional: stellar-cli >= 25.2.0 for contract deploys (skipped if SKIP_BOOTSTRAP=true).
# Optional: k6 for load tests (not run here; use npm run load:all separately).
#
# Environment overrides:
#   SKIP_BOOTSTRAP=true   Skip contract deployment (use an already-bootstrapped .env).
#   SKIP_DOCKER=true      Skip docker compose (use externally managed services).
#   KEEP_DOCKER=true      Do not tear down containers after tests (useful for debugging).
#   STELLAR_RPC_URL       Override RPC URL (default: http://localhost:18000).

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${REPO_ROOT}/integration/docker/docker-compose.yml"
INTEGRATION_DIR="${REPO_ROOT}/integration"

log()  { printf '\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[warn] %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

SKIP_BOOTSTRAP="${SKIP_BOOTSTRAP:-false}"
SKIP_DOCKER="${SKIP_DOCKER:-false}"
KEEP_DOCKER="${KEEP_DOCKER:-false}"

DOCKER_STARTED=false
EXIT_CODE=0

# ── Cleanup trap ─────────────────────────────────────────────────────────────
cleanup() {
  local ec=$EXIT_CODE
  if [[ "$DOCKER_STARTED" == "true" && "$KEEP_DOCKER" != "true" ]]; then
    log "Tearing down Docker Compose stack..."
    docker compose -f "$COMPOSE_FILE" down --volumes --remove-orphans 2>/dev/null || true
  elif [[ "$KEEP_DOCKER" == "true" ]]; then
    warn "KEEP_DOCKER=true — containers left running. Run 'docker compose -f integration/docker/docker-compose.yml down -v' to clean up."
  fi
  exit $ec
}
trap cleanup EXIT INT TERM

# ── Step 1: Docker Compose ────────────────────────────────────────────────────
if [[ "$SKIP_DOCKER" != "true" ]]; then
  command -v docker >/dev/null 2>&1 || die "docker is required. Install Docker Desktop or docker-ce."
  docker compose version >/dev/null 2>&1 || die "docker compose v2 is required."

  log "Starting integration stack (postgres, redis, stellar)..."
  docker compose -f "$COMPOSE_FILE" up --detach --wait --timeout 120 2>&1
  DOCKER_STARTED=true
  log "All services are healthy."
else
  warn "SKIP_DOCKER=true — assuming services are already running."
fi

# ── Step 2: Bootstrap contracts ───────────────────────────────────────────────
if [[ "$SKIP_BOOTSTRAP" != "true" ]]; then
  if ! command -v stellar >/dev/null 2>&1; then
    warn "stellar-cli not found — skipping contract deployment. Set SKIP_BOOTSTRAP=true to suppress this warning."
  else
    log "Deploying contracts via bootstrap-integration.sh..."
    export STELLAR_RPC_URL="${STELLAR_RPC_URL:-http://localhost:18000}"
    bash "${INTEGRATION_DIR}/bootstrap-integration.sh"
    log "Contracts deployed. integration/.env written."
  fi
else
  warn "SKIP_BOOTSTRAP=true — skipping contract deployment."
  [[ -f "${INTEGRATION_DIR}/.env" ]] || die "integration/.env not found and SKIP_BOOTSTRAP=true. Run bootstrap-integration.sh first."
fi

# ── Step 3: Install Node dependencies ─────────────────────────────────────────
log "Installing integration test dependencies..."
cd "$INTEGRATION_DIR"
if [[ -f "package.json" ]]; then
  npm install --silent 2>&1 || warn "npm install had warnings — continuing."
fi

# ── Step 4: Run E2E test suite ────────────────────────────────────────────────
log "Running E2E integration tests..."
mkdir -p reports

set +e
npx tsx --test test/*.test.ts 2>&1
EXIT_CODE=$?
set -e

if [[ $EXIT_CODE -eq 0 ]]; then
  log "✓ All integration tests passed."
else
  warn "✗ One or more integration tests failed (exit code $EXIT_CODE)."
fi

# ── Step 5: Optional k6 smoke (if k6 is available) ────────────────────────────
if command -v k6 >/dev/null 2>&1 && [[ "${RUN_LOAD_TESTS:-false}" == "true" ]]; then
  log "Running k6 load test smoke pass (10s abbreviated)..."
  RELAYER_URL="${RELAYER_URL:-http://localhost:4000}"
  INDEXER_URL="${INDEXER_URL:-http://localhost:3000}"

  # Abbreviated smoke: 10s at 10% of target RPS to verify k6 scripts parse correctly.
  k6 run \
    --duration 10s \
    --vus 5 \
    --env RELAYER_URL="$RELAYER_URL" \
    --out json=reports/smoke-relayer-quote.json \
    load/relayer-quote.js || warn "k6 smoke pass had failures (relayer may not be running)."
fi

exit $EXIT_CODE
