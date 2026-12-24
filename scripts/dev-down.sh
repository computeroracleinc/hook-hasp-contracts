#!/usr/bin/env bash
set -euo pipefail

echo "==> Stopping Hook-Hasp local development stack..."
docker compose -f docker-compose.dev.yml --profile observability down
