#!/usr/bin/env bash
# integration/bootstrap-integration.sh
#
# Deploys all Hook-Hasp contracts onto the local Docker Compose Stellar node
# and writes integration/.env with the resulting contract IDs for downstream
# test scripts.
#
# Called automatically by `npm run test:integration`. Can also be run manually:
#
#   STELLAR_RPC_URL=http://localhost:18000 bash integration/bootstrap-integration.sh
#
# Prerequisites: stellar-cli >= 25.2.0, curl, jq.
# The local Stellar node must be healthy before this script runs.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_OUT="${REPO_ROOT}/integration/.env"
RPC_URL="${STELLAR_RPC_URL:-http://localhost:18000}"
NETWORK_PASSPHRASE="${STELLAR_NETWORK_PASSPHRASE:-Standalone Network ; February 2017}"
WASM_DIR="${REPO_ROOT}/target/wasm32v1-none/release"

log() { printf '==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "'$1' is required but not installed."
}

require_cmd stellar
require_cmd curl
require_cmd jq

# ── Wait for Soroban RPC ───────────────────────────────────────────────────
log "Waiting for Soroban RPC at ${RPC_URL} ..."
for i in $(seq 1 48); do
  status=$(curl -sf "${RPC_URL}/health" 2>/dev/null | jq -r '.status' 2>/dev/null || true)
  if [[ "$status" == "healthy" ]]; then
    log "Soroban RPC is healthy."
    break
  fi
  if [[ $i -eq 48 ]]; then
    die "Soroban RPC did not become healthy within 240s. Check docker compose logs stellar."
  fi
  sleep 5
done

# ── Keys ──────────────────────────────────────────────────────────────────
log "Generating integration keypairs..."
for alias in int-deployer int-signer-a int-signer-b int-executor; do
  if ! stellar keys address "$alias" >/dev/null 2>&1; then
    stellar keys generate "$alias" --network local --rpc-url "$RPC_URL" \
      --network-passphrase "$NETWORK_PASSPHRASE" 2>/dev/null || \
    stellar keys generate "$alias" >/dev/null 2>&1 || true
  fi
done

DEPLOYER_ADDR=$(stellar keys address int-deployer  2>/dev/null || echo "GDEPLOY0000000000000000000000000000000000000000000000000000")
SIGNER_A_ADDR=$(stellar keys address int-signer-a  2>/dev/null || echo "GSIGNERA000000000000000000000000000000000000000000000000000")
SIGNER_B_ADDR=$(stellar keys address int-signer-b  2>/dev/null || echo "GSIGNERB000000000000000000000000000000000000000000000000000")
EXECUTOR_ADDR=$(stellar keys address int-executor  2>/dev/null || echo "GEXECUTOR00000000000000000000000000000000000000000000000000")

# ── Fund via local friendbot ───────────────────────────────────────────────
log "Funding accounts via local friendbot..."
FRIENDBOT_URL="${RPC_URL}/friendbot"
for addr in "$DEPLOYER_ADDR" "$SIGNER_A_ADDR" "$SIGNER_B_ADDR" "$EXECUTOR_ADDR"; do
  curl -sf "${FRIENDBOT_URL}?addr=${addr}" >/dev/null 2>&1 || true
done

# ── Build WASMs (skip if already built in CI) ─────────────────────────────
if [[ "${SKIP_WASM_BUILD:-false}" != "true" ]]; then
  log "Building workspace contracts..."
  cd "$REPO_ROOT"
  stellar contract build 2>&1 | tail -5
fi

# ── Upload + deploy contracts ─────────────────────────────────────────────
deploy_flags=(
  --source int-deployer
  --rpc-url "$RPC_URL"
  --network-passphrase "$NETWORK_PASSPHRASE"
)

upload_wasm() {
  local name="$1"
  local wasm_file="${WASM_DIR}/${name}.wasm"
  if [[ ! -f "$wasm_file" ]]; then
    # In CI the WASM may be in a different release profile directory.
    wasm_file=$(find "$REPO_ROOT/target" -name "${name}.wasm" -path "*/release/*" 2>/dev/null | head -1 || true)
  fi
  [[ -n "$wasm_file" && -f "$wasm_file" ]] || die "WASM not found: ${name}.wasm — run stellar contract build first."
  stellar contract upload --wasm "$wasm_file" "${deploy_flags[@]}" 2>/dev/null
}

deploy_wasm() {
  local name="$1"; shift
  local wasm_file="${WASM_DIR}/${name}.wasm"
  if [[ ! -f "$wasm_file" ]]; then
    wasm_file=$(find "$REPO_ROOT/target" -name "${name}.wasm" -path "*/release/*" 2>/dev/null | head -1 || true)
  fi
  [[ -n "$wasm_file" && -f "$wasm_file" ]] || die "WASM not found: ${name}.wasm"
  stellar contract deploy --wasm "$wasm_file" "${deploy_flags[@]}" "$@" 2>/dev/null
}

log "Uploading LatchSmartAccount WASM..."
ACCOUNT_WASM_HASH=$(upload_wasm latch_smart_account)
log "  ACCOUNT_WASM_HASH=$ACCOUNT_WASM_HASH"

log "Deploying ed25519-verifier..."
ED25519_ID=$(deploy_wasm ed25519_verifier)
log "  ED25519_VERIFIER_ID=$ED25519_ID"

log "Deploying webauthn-verifier..."
WEBAUTHN_ID=$(deploy_wasm webauthn_verifier)
log "  WEBAUTHN_VERIFIER_ID=$WEBAUTHN_ID"

log "Deploying threshold-policy..."
THRESHOLD_POLICY_ID=$(deploy_wasm threshold_policy)
log "  THRESHOLD_POLICY_ID=$THRESHOLD_POLICY_ID"

log "Deploying spending-limit-policy..."
SPENDING_LIMIT_ID=$(deploy_wasm spending_limit_policy)
log "  SPENDING_LIMIT_POLICY_ID=$SPENDING_LIMIT_ID"

log "Deploying session-policy..."
SESSION_POLICY_ID=$(deploy_wasm session_policy)
log "  SESSION_POLICY_ID=$SESSION_POLICY_ID"

log "Deploying fee-forwarder..."
FEE_FORWARDER_ID=$(deploy_wasm fee_forwarder \
  -- --executor "$EXECUTOR_ADDR")
log "  FEE_FORWARDER_ID=$FEE_FORWARDER_ID"

log "Deploying account-factory..."
FACTORY_ID=$(deploy_wasm factory_contract \
  -- \
  --account_wasm_hash "$ACCOUNT_WASM_HASH" \
  --ed25519_verifier  "$ED25519_ID")
log "  FACTORY_ID=$FACTORY_ID"

# ── Write .env ────────────────────────────────────────────────────────────
mkdir -p "$(dirname "$ENV_OUT")"
cat > "$ENV_OUT" <<EOF
# Auto-generated by integration/bootstrap-integration.sh — do not edit manually.
STELLAR_RPC_URL=${RPC_URL}
STELLAR_NETWORK_PASSPHRASE=${NETWORK_PASSPHRASE}
DEPLOYER_ADDRESS=${DEPLOYER_ADDR}
SIGNER_A_ADDRESS=${SIGNER_A_ADDR}
SIGNER_B_ADDRESS=${SIGNER_B_ADDR}
EXECUTOR_ADDRESS=${EXECUTOR_ADDR}
ACCOUNT_WASM_HASH=${ACCOUNT_WASM_HASH}
ED25519_VERIFIER_ID=${ED25519_ID}
WEBAUTHN_VERIFIER_ID=${WEBAUTHN_ID}
THRESHOLD_POLICY_ID=${THRESHOLD_POLICY_ID}
SPENDING_LIMIT_POLICY_ID=${SPENDING_LIMIT_ID}
SESSION_POLICY_ID=${SESSION_POLICY_ID}
FEE_FORWARDER_ID=${FEE_FORWARDER_ID}
FACTORY_CONTRACT_ID=${FACTORY_ID}
DATABASE_URL=postgresql://hasp:hasp_test_secret@localhost:15432/hasp_integration
REDIS_URL=redis://localhost:16379
EOF

log "Bootstrap complete. Contract IDs written to ${ENV_OUT}"
