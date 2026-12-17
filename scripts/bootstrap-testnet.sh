#!/usr/bin/env bash
set -euo pipefail

# Single-command Stellar Testnet / Local bootstrapping script for Hook-Hasp (Latch) E2E testing.
# - Supports `--local` flag for local Stellar Quickstart node
# - Generates or loads deployer & test signer keypairs
# - Funds accounts via Friendbot
# - Builds/uses workspace WASMs and deploys singletons in canonical 5-step order
# - Outputs deployments/.testnet.env (or .local/.local.env + .local/deployments.json)

LOCAL_MODE=false
if [[ "${1:-}" == "--local" ]] || [[ "${STELLAR_NETWORK:-}" == "local" ]]; then
  LOCAL_MODE=true
fi

if [[ "$LOCAL_MODE" == "true" ]]; then
  NETWORK="${STELLAR_NETWORK:-local}"
  RPC_URL="${STELLAR_RPC_URL:-http://localhost:8000/soroban/rpc}"
  FRIENDBOT_URL="${FRIENDBOT_URL:-http://localhost:8000/friendbot}"
  ENV_OUT="${ENV_OUT:-.local/.local.env}"
  DEPLOYMENTS_JSON="${DEPLOYMENTS_JSON:-.local/deployments.json}"
else
  NETWORK="${STELLAR_NETWORK:-testnet}"
  RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
  FRIENDBOT_URL="${FRIENDBOT_URL:-https://friendbot.stellar.org}"
  ENV_OUT="${ENV_OUT:-deployments/.testnet.env}"
  DEPLOYMENTS_JSON="${DEPLOYMENTS_JSON:-}"
fi

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required but not installed." >&2
    exit 1
  fi
}

require_cmd stellar
require_cmd curl
require_cmd jq

echo "==> Ensuring Stellar Testnet keys exist..."
for alias in latch-deployer latch-signer-a latch-signer-b; do
  if ! stellar keys address "$alias" >/dev/null 2>&1; then
    stellar keys generate "$alias" --network "$NETWORK" >/dev/null
  fi
  PUB=$(stellar keys address "$alias")
  echo "  $alias -> $PUB"
  curl -sf "${FRIENDBOT_URL}?addr=${PUB}" >/dev/null || echo "  (Friendbot already funded or rate-limited for $PUB)"
done

echo "==> Building workspace contracts..."
stellar contract build

DEPLOYER_ADDR=$(stellar keys address latch-deployer)
WASM_DIR="target/wasm32v1-none/release"

echo "==> Uploading LatchSmartAccount WASM..."
ACCOUNT_WASM_HASH=$(stellar contract upload \
  --wasm "${WASM_DIR}/latch_smart_account.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
echo "  ACCOUNT_WASM_HASH=$ACCOUNT_WASM_HASH"

echo "==> Uploading & deploying Verifiers..."
ED25519_VERIFIER_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/ed25519_verifier.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
echo "  ED25519_VERIFIER_ID=$ED25519_VERIFIER_ID"

P256_VERIFIER_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/p256_verifier.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
echo "  P256_VERIFIER_ID=$P256_VERIFIER_ID"

SECP256K1_VERIFIER_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/secp256k1_verifier.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
echo "  SECP256K1_VERIFIER_ID=$SECP256K1_VERIFIER_ID"

WEBAUTHN_VERIFIER_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/webauthn_verifier.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
echo "  WEBAUTHN_VERIFIER_ID=$WEBAUTHN_VERIFIER_ID"

echo "==> Uploading & deploying Policies..."
THRESHOLD_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/threshold_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
WEIGHTED_THRESHOLD_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/weighted_threshold_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
SESSION_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/session_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
SPENDING_LIMIT_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/spending_limit_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
MULTI_TOKEN_SPENDING_LIMIT_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/multi_token_spending_limit_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
PARAMETER_SCOPED_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/parameter_scoped_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
RECIPIENT_ALLOWLIST_POLICY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/recipient_allowlist_policy.wasm" \
  --source latch-deployer \
  --network "$NETWORK")

echo "==> Uploading & deploying FeeForwarder..."
FEE_FORWARDER_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/fee_forwarder.wasm" \
  --source latch-deployer \
  --network "$NETWORK")
echo "  FEE_FORWARDER_ID=$FEE_FORWARDER_ID"

echo "==> Deploying factory-contract..."
FACTORY_ID=$(stellar contract deploy \
  --wasm "${WASM_DIR}/factory_contract.wasm" \
  --source latch-deployer \
  --network "$NETWORK" \
  -- \
  --account_wasm_hash "$ACCOUNT_WASM_HASH" \
  --ed25519_verifier "$ED25519_VERIFIER_ID")
echo "  FACTORY_ID=$FACTORY_ID"

mkdir -p "$(dirname "$ENV_OUT")"
cat > "$ENV_OUT" <<EOF
STELLAR_NETWORK=$NETWORK
STELLAR_RPC_URL=$RPC_URL
DEPLOYER_ADDRESS=$DEPLOYER_ADDR
SIGNER_A_ADDRESS=$(stellar keys address latch-signer-a)
SIGNER_B_ADDRESS=$(stellar keys address latch-signer-b)
ACCOUNT_WASM_HASH=$ACCOUNT_WASM_HASH
ED25519_VERIFIER_ID=$ED25519_VERIFIER_ID
P256_VERIFIER_ID=$P256_VERIFIER_ID
SECP256K1_VERIFIER_ID=$SECP256K1_VERIFIER_ID
WEBAUTHN_VERIFIER_ID=$WEBAUTHN_VERIFIER_ID
THRESHOLD_POLICY_ID=$THRESHOLD_POLICY_ID
WEIGHTED_THRESHOLD_POLICY_ID=$WEIGHTED_THRESHOLD_POLICY_ID
SESSION_POLICY_ID=$SESSION_POLICY_ID
SPENDING_LIMIT_POLICY_ID=$SPENDING_LIMIT_POLICY_ID
MULTI_TOKEN_SPENDING_LIMIT_POLICY_ID=$MULTI_TOKEN_SPENDING_LIMIT_POLICY_ID
PARAMETER_SCOPED_POLICY_ID=$PARAMETER_SCOPED_POLICY_ID
RECIPIENT_ALLOWLIST_POLICY_ID=$RECIPIENT_ALLOWLIST_POLICY_ID
FEE_FORWARDER_ID=$FEE_FORWARDER_ID
FACTORY_CONTRACT_ID=$FACTORY_ID
EOF

if [[ -n "${DEPLOYMENTS_JSON:-}" ]]; then
  mkdir -p "$(dirname "$DEPLOYMENTS_JSON")"
  cat > "$DEPLOYMENTS_JSON" <<EOF
{
  "network": "$NETWORK",
  "rpcUrl": "$RPC_URL",
  "deployer": "$DEPLOYER_ADDR",
  "accountWasmHash": "$ACCOUNT_WASM_HASH",
  "factory": "$FACTORY_ID",
  "feeForwarder": "$FEE_FORWARDER_ID",
  "verifiers": {
    "ed25519": "$ED25519_VERIFIER_ID",
    "p256": "$P256_VERIFIER_ID",
    "secp256k1": "$SECP256K1_VERIFIER_ID",
    "webauthn": "$WEBAUTHN_VERIFIER_ID"
  },
  "policies": {
    "threshold": "$THRESHOLD_POLICY_ID",
    "weightedThreshold": "$WEIGHTED_THRESHOLD_POLICY_ID",
    "session": "$SESSION_POLICY_ID",
    "spendingLimit": "$SPENDING_LIMIT_POLICY_ID",
    "multiTokenSpendingLimit": "$MULTI_TOKEN_SPENDING_LIMIT_POLICY_ID",
    "parameterScoped": "$PARAMETER_SCOPED_POLICY_ID",
    "recipientAllowlist": "$RECIPIENT_ALLOWLIST_POLICY_ID"
  }
}
EOF
  echo "==> Deployments JSON saved to $DEPLOYMENTS_JSON"
fi

echo "==> Bootstrap complete. Environment saved to $ENV_OUT"
