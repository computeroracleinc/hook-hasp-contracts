#!/usr/bin/env bash
set -euo pipefail

COMPOSE_FILE="docker-compose.dev.yml"
PROFILE_ARGS=()
if [[ "${1:-}" == "--observability" ]]; then
  PROFILE_ARGS=(--profile observability)
fi

echo "==> Starting Hook-Hasp local development stack..."
docker compose -f "$COMPOSE_FILE" "${PROFILE_ARGS[@]}" up -d

echo ""
echo "==> Waiting for contract-bootstrapper to finish..."
docker compose -f "$COMPOSE_FILE" wait contract-bootstrapper >/dev/null 2>&1 || true

echo ""
echo "Hook-Hasp Local Stack Ready:"
echo "  Soroban RPC:  http://localhost:8000/soroban/rpc"
echo "  Friendbot:    http://localhost:8000/friendbot"
echo "  Postgres:     postgresql://latch:latch_dev@localhost:5432/latch_indexer"
echo "  Redis:        redis://localhost:6379"
if [[ -f ".local/deployments.json" ]]; then
  echo "  Deployments:  .local/deployments.json"
  cat .local/deployments.json
fi
