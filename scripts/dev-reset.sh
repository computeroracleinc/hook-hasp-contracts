#!/usr/bin/env bash
set -euo pipefail

echo "==> Wiping Hook-Hasp local development volumes and state..."
docker compose -f docker-compose.dev.yml --profile observability down -v
rm -rf .local

echo "==> Re-bootstrapping local development stack..."
exec "$(dirname "$0")/dev-up.sh" "$@"
