#!/usr/bin/env bash
# deploy-testnet.sh
# Idempotent canonical 5-step Stellar Testnet deployment, live RPC verification,
# account-factory smoke test, and manifest/documentation updater for Hook-Hasp.
#
# Canonical 5-step topological order (18 production contracts):
#   1. Verifiers       : ed25519_verifier, p256_verifier, secp256k1_verifier, webauthn_verifier
#   2. Policies        : threshold_policy, weighted_threshold_policy, session_policy,
#                        spending_limit_policy, multi_token_spending_limit_policy,
#                        parameter_scoped_policy, recipient_allowlist_policy,
#                        rate_limit_policy, composite_policy
#   3. Fee Forwarder   : fee_forwarder (+ optional enable_fee_token)
#   4. WASM Installs   : smart_account, timelock_vault, vesting_schedule
#   5. Account Factory : factory_contract (referencing step 1, 2, 4 outputs)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

DRY_RUN=false
PLAN_JSON=""
CHECK_ONCHAIN=false
FORCE_REDEPLOY=false
SKIP_BUILD=false
SKIP_DOCS=false
SKIP_SMOKE_TEST=false
USE_FRIENDBOT=false

WASM_DIR="${REPO_ROOT}/target/wasm32v1-none/release"
HASHES_FILE=""
MANIFEST_PATH="${REPO_ROOT}/deployments/testnet-manifest.json"
TTL_TARGETS_PATH="${REPO_ROOT}/deployments/ttl-targets.json"
BUILD_DOC_PATH="${REPO_ROOT}/docs/BUILD.md"
ARTIFACTS_DIR="${REPO_ROOT}/deployments/artifacts"

RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
NETWORK="${STELLAR_NETWORK:-testnet}"
NETWORK_PASSPHRASE="${STELLAR_NETWORK_PASSPHRASE:-Test SDF Network ; September 2015}"
FRIENDBOT_URL="${FRIENDBOT_URL:-https://friendbot.stellar.org}"
SOURCE_ACCOUNT="${STELLAR_SOURCE_ACCOUNT:-latch-testnet-deployer}"
EXPLORER_BASE_URL="${EXPLORER_BASE_URL:-https://stellar.expert/explorer/testnet/contract}"

FEE_FORWARDER_ADMIN="${FEE_FORWARDER_ADMIN:-}"
FEE_FORWARDER_MANAGER="${FEE_FORWARDER_MANAGER:-}"
FEE_FORWARDER_EXECUTOR="${FEE_FORWARDER_EXECUTOR:-}"
FEE_FORWARDER_EXECUTORS_JSON="${FEE_FORWARDER_EXECUTORS_JSON:-}"
FEE_TOKEN_ADDRESS="${FEE_TOKEN_ADDRESS:-}"
APPROVED_DEFAULT_TOKENS_JSON="${APPROVED_DEFAULT_TOKENS_JSON:-[]}"

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Automates reproducible WASM builds, ordered 5-step Testnet deployment, live RPC
bytecode verification, account-factory smoke test, and manifest/docs updates.

Options:
  --dry-run, --plan               Compute and print the 5-step deployment plan without deploying
  --plan-json <path>              Write machine-readable JSON deployment plan to <path>
  --check-onchain                 In --dry-run mode, also query live RPC to detect expired singletons
  --force-redeploy                Deploy fresh singletons and re-upload WASMs even if unchanged
  --skip-build                    Skip running scripts/build-reproducible.sh; use --wasm-dir
  --wasm-dir <path>               Directory with compiled *.wasm files (default: target/wasm32v1-none/release)
  --hashes-file <path>            JSON map of contract -> sha256 produced by build-reproducible.sh
  --manifest <path>               Output manifest path (default: deployments/testnet-manifest.json)
  --ttl-targets <path>            Output TTL targets path (default: deployments/ttl-targets.json)
  --build-doc <path>              Markdown deployment index (default: docs/BUILD.md)
  --skip-docs                     Do not update docs/BUILD.md
  --skip-smoke-test               Skip post-deploy account-factory smoke test
  --rpc-url <url>                 Soroban RPC URL (default: https://soroban-testnet.stellar.org)
  --network <name>                Stellar network name (default: testnet)
  --network-passphrase <phrase>   Network passphrase (default: Test SDF Network ; September 2015)
  --source-account <alias>        Stellar CLI key alias (default: latch-testnet-deployer)
  --use-friendbot                 Generate and fund --source-account via Friendbot when STELLAR_SECRET_KEY is unset
  --fee-forwarder-admin <G...>    Admin address for fee_forwarder (default: deployer address)
  --fee-forwarder-manager <G...>  Manager address for fee_forwarder (default: deployer address)
  --fee-forwarder-executor <G...> Executor address for fee_forwarder (default: deployer address)
  --fee-token <C...>              Optional SEP-41 fee token contract ID to enable on fee_forwarder
  --approved-default-tokens <json> JSON array of approved default token addresses for factory (default: [])
  -h, --help                      Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run|--plan)
      DRY_RUN=true
      shift
      ;;
    --plan-json)
      PLAN_JSON="$2"
      shift 2
      ;;
    --check-onchain)
      CHECK_ONCHAIN=true
      shift
      ;;
    --force-redeploy)
      FORCE_REDEPLOY=true
      shift
      ;;
    --skip-build)
      SKIP_BUILD=true
      shift
      ;;
    --wasm-dir)
      WASM_DIR="$2"
      shift 2
      ;;
    --hashes-file)
      HASHES_FILE="$2"
      shift 2
      ;;
    --manifest)
      MANIFEST_PATH="$2"
      shift 2
      ;;
    --ttl-targets)
      TTL_TARGETS_PATH="$2"
      shift 2
      ;;
    --build-doc)
      BUILD_DOC_PATH="$2"
      shift 2
      ;;
    --skip-docs)
      SKIP_DOCS=true
      shift
      ;;
    --skip-smoke-test)
      SKIP_SMOKE_TEST=true
      shift
      ;;
    --rpc-url)
      RPC_URL="$2"
      shift 2
      ;;
    --network)
      NETWORK="$2"
      shift 2
      ;;
    --network-passphrase)
      NETWORK_PASSPHRASE="$2"
      shift 2
      ;;
    --source-account)
      SOURCE_ACCOUNT="$2"
      shift 2
      ;;
    --use-friendbot)
      USE_FRIENDBOT=true
      shift
      ;;
    --fee-forwarder-admin)
      FEE_FORWARDER_ADMIN="$2"
      shift 2
      ;;
    --fee-forwarder-manager)
      FEE_FORWARDER_MANAGER="$2"
      shift 2
      ;;
    --fee-forwarder-executor)
      FEE_FORWARDER_EXECUTOR="$2"
      shift 2
      ;;
    --fee-token)
      FEE_TOKEN_ADDRESS="$2"
      shift 2
      ;;
    --approved-default-tokens)
      APPROVED_DEFAULT_TOKENS_JSON="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required but not installed." >&2
    exit 1
  fi
}

require_cmd jq
require_cmd python3

if [[ "$DRY_RUN" == "false" ]]; then
  require_cmd stellar
  require_cmd curl
fi

sha256_file() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  else
    echo "Error: Neither sha256sum nor shasum found" >&2
    exit 1
  fi
}

sha256_text() {
  local text="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s' "$text" | sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    printf '%s' "$text" | shasum -a 256 | awk '{print $1}'
  else
    python3 -c 'import hashlib, sys; print(hashlib.sha256(sys.argv[1].encode()).hexdigest())' "$text"
  fi
}

# Validate JSON array inputs early
if ! jq -e 'type == "array" and all(.[]; type == "string")' <<<"$APPROVED_DEFAULT_TOKENS_JSON" >/dev/null 2>&1; then
  echo "Error: --approved-default-tokens must be a JSON array of strings" >&2
  exit 1
fi
if [[ -n "$FEE_FORWARDER_EXECUTORS_JSON" ]]; then
  if ! jq -e 'type == "array" and length > 0 and all(.[]; type == "string")' <<<"$FEE_FORWARDER_EXECUTORS_JSON" >/dev/null 2>&1; then
    echo "Error: FEE_FORWARDER_EXECUTORS_JSON must be a non-empty JSON array of strings" >&2
    exit 1
  fi
fi

TMP_WORK_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_WORK_DIR"
}
trap cleanup EXIT

# Canonical 5-step deployment metadata
CANONICAL_CONTRACTS=(
  "ed25519_verifier"
  "p256_verifier"
  "secp256k1_verifier"
  "webauthn_verifier"
  "threshold_policy"
  "weighted_threshold_policy"
  "session_policy"
  "spending_limit_policy"
  "multi_token_spending_limit_policy"
  "parameter_scoped_policy"
  "recipient_allowlist_policy"
  "rate_limit_policy"
  "composite_policy"
  "fee_forwarder"
  "smart_account"
  "timelock_vault"
  "vesting_schedule"
  "factory_contract"
)

declare -A CONTRACT_STEP=(
  ["ed25519_verifier"]=1
  ["p256_verifier"]=1
  ["secp256k1_verifier"]=1
  ["webauthn_verifier"]=1
  ["threshold_policy"]=2
  ["weighted_threshold_policy"]=2
  ["session_policy"]=2
  ["spending_limit_policy"]=2
  ["multi_token_spending_limit_policy"]=2
  ["parameter_scoped_policy"]=2
  ["recipient_allowlist_policy"]=2
  ["rate_limit_policy"]=2
  ["composite_policy"]=2
  ["fee_forwarder"]=3
  ["smart_account"]=4
  ["timelock_vault"]=4
  ["vesting_schedule"]=4
  ["factory_contract"]=5
)

declare -A CONTRACT_PHASE=(
  ["ed25519_verifier"]="verifiers"
  ["p256_verifier"]="verifiers"
  ["secp256k1_verifier"]="verifiers"
  ["webauthn_verifier"]="verifiers"
  ["threshold_policy"]="policies"
  ["weighted_threshold_policy"]="policies"
  ["session_policy"]="policies"
  ["spending_limit_policy"]="policies"
  ["multi_token_spending_limit_policy"]="policies"
  ["parameter_scoped_policy"]="policies"
  ["recipient_allowlist_policy"]="policies"
  ["rate_limit_policy"]="policies"
  ["composite_policy"]="policies"
  ["fee_forwarder"]="fee_forwarder"
  ["smart_account"]="wasm_installs"
  ["timelock_vault"]="wasm_installs"
  ["vesting_schedule"]="wasm_installs"
  ["factory_contract"]="account_factory"
)

declare -A CONTRACT_DISPLAY=(
  ["ed25519_verifier"]="Ed25519 Verifier"
  ["p256_verifier"]="P-256 Verifier"
  ["secp256k1_verifier"]="secp256k1 Verifier"
  ["webauthn_verifier"]="WebAuthn Verifier"
  ["threshold_policy"]="Threshold Policy"
  ["weighted_threshold_policy"]="Weighted Threshold Policy"
  ["session_policy"]="Session Policy"
  ["spending_limit_policy"]="Spending Limit Policy"
  ["multi_token_spending_limit_policy"]="Multi-Token Spending Limit Policy"
  ["parameter_scoped_policy"]="Parameter-Scoped Policy"
  ["recipient_allowlist_policy"]="Recipient Allowlist Policy"
  ["rate_limit_policy"]="Rate-Limit Policy"
  ["composite_policy"]="Composite Policy"
  ["fee_forwarder"]="Fee Forwarder"
  ["smart_account"]="Latch Smart Account"
  ["timelock_vault"]="Timelock Vault template"
  ["vesting_schedule"]="Vesting Schedule template"
  ["factory_contract"]="Account Factory"
)

declare -A CONTRACT_MODE=(
  ["ed25519_verifier"]="singleton"
  ["p256_verifier"]="singleton"
  ["secp256k1_verifier"]="singleton"
  ["webauthn_verifier"]="singleton"
  ["threshold_policy"]="singleton"
  ["weighted_threshold_policy"]="singleton"
  ["session_policy"]="singleton"
  ["spending_limit_policy"]="singleton"
  ["multi_token_spending_limit_policy"]="singleton"
  ["parameter_scoped_policy"]="singleton"
  ["recipient_allowlist_policy"]="singleton"
  ["rate_limit_policy"]="singleton"
  ["composite_policy"]="singleton"
  ["fee_forwarder"]="singleton"
  ["smart_account"]="wasm_only"
  ["timelock_vault"]="wasm_only"
  ["vesting_schedule"]="wasm_only"
  ["factory_contract"]="singleton"
)

# -----------------------------------------------------------------------------
# Phase A: Build reproducibly (unless --skip-build) & collect WASM SHA-256s
# -----------------------------------------------------------------------------
if [[ "$SKIP_BUILD" == "false" ]]; then
  echo "============================================================"
  echo "Step 0: Building all contracts reproducibly"
  echo "============================================================"
  CAPTURED_HASHES="${TMP_WORK_DIR}/reproducible-hashes.json"
  "${SCRIPT_DIR}/build-reproducible.sh" --skip-verify --hashes-out "$CAPTURED_HASHES"
  HASHES_FILE="$CAPTURED_HASHES"
fi

declare -A LOCAL_WASM_PATH
declare -A LOCAL_WASM_HASH
declare -A LOCAL_WASM_SIZE

find_artifact_fallback() {
  local name="$1"
  local match
  match="$(find "$ARTIFACTS_DIR" -maxdepth 2 -type f -name "${name}.wasm" 2>/dev/null | head -n 1 || true)"
  if [[ -n "$match" && -f "$match" ]]; then
    echo "$match"
    return 0
  fi
  return 1
}

for contract in "${CANONICAL_CONTRACTS[@]}"; do
  wasm_candidate="${WASM_DIR}/${contract}.wasm"
  if [[ -f "$wasm_candidate" ]]; then
    LOCAL_WASM_PATH["$contract"]="$wasm_candidate"
  elif [[ "$DRY_RUN" == "true" && "$SKIP_BUILD" == "true" ]]; then
    if fallback="$(find_artifact_fallback "$contract")"; then
      LOCAL_WASM_PATH["$contract"]="$fallback"
    else
      LOCAL_WASM_PATH["$contract"]=""
    fi
  else
    echo "[-] Error: Required WASM binary not found: ${wasm_candidate}" >&2
    exit 1
  fi

  if [[ -n "${LOCAL_WASM_PATH[$contract]}" ]]; then
    computed_hash="$(sha256_file "${LOCAL_WASM_PATH[$contract]}")"
    computed_size="$(wc -c < "${LOCAL_WASM_PATH[$contract]}" | tr -d '[:space:]')"
    if [[ -n "$HASHES_FILE" && -f "$HASHES_FILE" ]]; then
      recorded_hash="$(jq -r --arg c "$contract" '.[$c] // ""' "$HASHES_FILE")"
      if [[ -n "$recorded_hash" && "$recorded_hash" != "$computed_hash" ]]; then
        echo "[-] Error: Hash mismatch for ${contract}.wasm vs ${HASHES_FILE}: ${computed_hash} != ${recorded_hash}" >&2
        exit 1
      fi
    fi
    LOCAL_WASM_HASH["$contract"]="$computed_hash"
    LOCAL_WASM_SIZE["$contract"]="$computed_size"
  else
    LOCAL_WASM_HASH["$contract"]="PENDING_BUILD"
    LOCAL_WASM_SIZE["$contract"]="0"
  fi
done

# -----------------------------------------------------------------------------
# Phase B: Load existing manifest state & compute 5-step topological plan
# -----------------------------------------------------------------------------
declare -A PREV_HASH
declare -A PREV_CONTRACT_ID

if [[ -f "$MANIFEST_PATH" ]]; then
  for contract in "${CANONICAL_CONTRACTS[@]}"; do
    PREV_HASH["$contract"]="$(jq -r --arg c "$contract" '.contracts[$c].wasmHash // .wasmHashes[$c] // ""' "$MANIFEST_PATH")"
    PREV_CONTRACT_ID["$contract"]="$(jq -r --arg c "$contract" '.contracts[$c].contractId // .addresses[$c] // ""' "$MANIFEST_PATH")"
  done
  PREV_FF_ADMIN="$(jq -r '.feeForwarderConfig.admin // ""' "$MANIFEST_PATH")"
  PREV_FF_MANAGER="$(jq -r '.feeForwarderConfig.manager // ""' "$MANIFEST_PATH")"
  PREV_FF_EXECUTORS="$(jq -c '.feeForwarderConfig.executors // []' "$MANIFEST_PATH")"
  PREV_FF_TOKENS="$(jq -c '.feeForwarderConfig.enabledFeeTokens // []' "$MANIFEST_PATH")"
  PREV_FACTORY_SMART_ACCOUNT_HASH="$(jq -r '.factoryConfig.smartAccountWasmHash // ""' "$MANIFEST_PATH")"
  PREV_FACTORY_ED25519="$(jq -r '.factoryConfig.ed25519Verifier // ""' "$MANIFEST_PATH")"
  PREV_FACTORY_WEBAUTHN="$(jq -r '.factoryConfig.webauthnVerifier // ""' "$MANIFEST_PATH")"
  PREV_FACTORY_THRESHOLD="$(jq -r '.factoryConfig.thresholdPolicy // ""' "$MANIFEST_PATH")"
  PREV_FACTORY_TOKENS="$(jq -c '.factoryConfig.approvedDefaultTokens // []' "$MANIFEST_PATH")"
else
  for contract in "${CANONICAL_CONTRACTS[@]}"; do
    PREV_HASH["$contract"]=""
    PREV_CONTRACT_ID["$contract"]=""
  done
  PREV_FF_ADMIN=""
  PREV_FF_MANAGER=""
  PREV_FF_EXECUTORS="[]"
  PREV_FF_TOKENS="[]"
  PREV_FACTORY_SMART_ACCOUNT_HASH=""
  PREV_FACTORY_ED25519=""
  PREV_FACTORY_WEBAUTHN=""
  PREV_FACTORY_THRESHOLD=""
  PREV_FACTORY_TOKENS="[]"
fi

# Resolve deployer identity in live mode before planning fee-forwarder config diffs
DEPLOYER_ADDRESS=""
if [[ "$DRY_RUN" == "false" ]]; then
  if [[ -n "${STELLAR_SECRET_KEY:-}" ]]; then
    stellar keys add "$SOURCE_ACCOUNT" --overwrite >/dev/null
  elif ! stellar keys address "$SOURCE_ACCOUNT" >/dev/null 2>&1; then
    if [[ "$USE_FRIENDBOT" == "true" ]]; then
      echo "==> Generating Stellar Testnet keypair '${SOURCE_ACCOUNT}'..."
      stellar keys generate "$SOURCE_ACCOUNT" --network "$NETWORK" >/dev/null
    else
      echo "[-] Error: STELLAR_SECRET_KEY is not set and key alias '${SOURCE_ACCOUNT}' does not exist." >&2
      echo "    Set STELLAR_SECRET_KEY or pass --use-friendbot for an ephemeral Testnet deployer." >&2
      exit 1
    fi
  fi

  DEPLOYER_ADDRESS="$(stellar keys address "$SOURCE_ACCOUNT" | tr -d '[:space:]')"
  if [[ ! "$DEPLOYER_ADDRESS" =~ ^G[A-Z2-7]{55}$ ]]; then
    echo "[-] Error: Unexpected deployer public key format: ${DEPLOYER_ADDRESS}" >&2
    exit 1
  fi

  if [[ "$USE_FRIENDBOT" == "true" ]]; then
    curl -sf "${FRIENDBOT_URL}?addr=${DEPLOYER_ADDRESS}" >/dev/null || \
      echo "  (Friendbot skipped/rate-limited for ${DEPLOYER_ADDRESS})"
  fi

  [[ -n "$FEE_FORWARDER_ADMIN" ]] || FEE_FORWARDER_ADMIN="$DEPLOYER_ADDRESS"
  [[ -n "$FEE_FORWARDER_MANAGER" ]] || FEE_FORWARDER_MANAGER="$DEPLOYER_ADDRESS"
  if [[ -z "$FEE_FORWARDER_EXECUTORS_JSON" ]]; then
    if [[ -n "$FEE_FORWARDER_EXECUTOR" ]]; then
      FEE_FORWARDER_EXECUTORS_JSON="$(jq -cn --arg e "$FEE_FORWARDER_EXECUTOR" '[$e]')"
    else
      FEE_FORWARDER_EXECUTORS_JSON="$(jq -cn --arg e "$DEPLOYER_ADDRESS" '[$e]')"
    fi
  fi
else
  DEPLOYER_ADDRESS="${PREV_FF_ADMIN:-GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF}"
  [[ -n "$FEE_FORWARDER_ADMIN" ]] || FEE_FORWARDER_ADMIN="${PREV_FF_ADMIN:-$DEPLOYER_ADDRESS}"
  [[ -n "$FEE_FORWARDER_MANAGER" ]] || FEE_FORWARDER_MANAGER="${PREV_FF_MANAGER:-$DEPLOYER_ADDRESS}"
  if [[ -z "$FEE_FORWARDER_EXECUTORS_JSON" ]]; then
    if [[ -n "$FEE_FORWARDER_EXECUTOR" ]]; then
      FEE_FORWARDER_EXECUTORS_JSON="$(jq -cn --arg e "$FEE_FORWARDER_EXECUTOR" '[$e]')"
    elif [[ "$PREV_FF_EXECUTORS" != "[]" ]]; then
      FEE_FORWARDER_EXECUTORS_JSON="$PREV_FF_EXECUTORS"
    else
      FEE_FORWARDER_EXECUTORS_JSON="$(jq -cn --arg e "$DEPLOYER_ADDRESS" '[$e]')"
    fi
  fi
fi

declare -A PLANNED_ACTION
declare -A PLANNED_REASON

check_live_instance() {
  local cid="$1"
  local expected_hash="$2"
  local wasm_file="$3"
  local args=(
    check-instance
    --rpc-url "$RPC_URL"
    --contract-id "$cid"
    --expected-wasm-hash "$expected_hash"
    --allow-missing
    --quiet
  )
  if [[ -n "$wasm_file" ]]; then
    args+=(--wasm-file "$wasm_file")
  fi
  python3 "${SCRIPT_DIR}/soroban_rpc_verify.py" "${args[@]}"
}

check_live_wasm() {
  local expected_hash="$1"
  local wasm_file="$2"
  local args=(
    check-wasm
    --rpc-url "$RPC_URL"
    --wasm-hash "$expected_hash"
    --allow-missing
    --quiet
  )
  if [[ -n "$wasm_file" ]]; then
    args+=(--wasm-file "$wasm_file")
  fi
  python3 "${SCRIPT_DIR}/soroban_rpc_verify.py" "${args[@]}"
}

for contract in "${CANONICAL_CONTRACTS[@]}"; do
  mode="${CONTRACT_MODE[$contract]}"
  local_hash="${LOCAL_WASM_HASH[$contract]}"
  prev_hash="${PREV_HASH[$contract]}"
  prev_id="${PREV_CONTRACT_ID[$contract]}"
  wasm_path="${LOCAL_WASM_PATH[$contract]}"

  if [[ "$local_hash" == "PENDING_BUILD" ]]; then
    PLANNED_ACTION["$contract"]="DEPLOY"
    PLANNED_REASON["$contract"]="Not yet compiled locally (pending build)"
    continue
  fi

  if [[ "$FORCE_REDEPLOY" == "true" ]]; then
    if [[ "$mode" == "wasm_only" ]]; then
      PLANNED_ACTION["$contract"]="INSTALL_WASM"
    else
      PLANNED_ACTION["$contract"]="DEPLOY"
    fi
    PLANNED_REASON["$contract"]="--force-redeploy enabled"
    continue
  fi

  if [[ "$mode" == "wasm_only" ]]; then
    if [[ "$local_hash" == "$prev_hash" && -n "$prev_hash" ]]; then
      if [[ "$DRY_RUN" == "false" || "$CHECK_ONCHAIN" == "true" ]]; then
        set +e
        check_live_wasm "$local_hash" "$wasm_path"
        rc=$?
        set -e
        if [[ $rc -eq 0 ]]; then
          PLANNED_ACTION["$contract"]="REUSE_WASM"
          PLANNED_REASON["$contract"]="Verified live on-chain ContractCode"
        elif [[ $rc -eq 2 ]]; then
          PLANNED_ACTION["$contract"]="INSTALL_WASM"
          PLANNED_REASON["$contract"]="ContractCode missing or expired on-chain"
        else
          echo "[-] Error: On-chain ContractCode verification failed for ${contract} (${local_hash})" >&2
          exit 1
        fi
      else
        PLANNED_ACTION["$contract"]="REUSE_WASM"
        PLANNED_REASON["$contract"]="WASM hash unchanged vs manifest"
      fi
    else
      PLANNED_ACTION["$contract"]="INSTALL_WASM"
      if [[ -z "$prev_hash" ]]; then
        PLANNED_REASON["$contract"]="New WASM artifact"
      else
        PLANNED_REASON["$contract"]="WASM hash changed"
      fi
    fi
    continue
  fi

  # Singleton contract planning
  if [[ "$contract" == "factory_contract" ]]; then
    dep_changed=false
    dep_reasons=()
    for dep in "ed25519_verifier" "webauthn_verifier" "threshold_policy"; do
      if [[ "${PLANNED_ACTION[$dep]}" != "REUSE" ]]; then
        dep_changed=true
        dep_reasons+=("${dep}:${PLANNED_ACTION[$dep]}")
      fi
    done
    if [[ "${PLANNED_ACTION[smart_account]}" != "REUSE_WASM" ]]; then
      dep_changed=true
      dep_reasons+=("smart_account:${PLANNED_ACTION[smart_account]}")
    fi
    if [[ "${LOCAL_WASM_HASH[smart_account]}" != "$PREV_FACTORY_SMART_ACCOUNT_HASH" ]]; then
      dep_changed=true
      dep_reasons+=("smart_account_wasm_hash")
    fi
    if [[ "$APPROVED_DEFAULT_TOKENS_JSON" != "$PREV_FACTORY_TOKENS" ]]; then
      dep_changed=true
      dep_reasons+=("approved_default_tokens")
    fi
    if [[ "$dep_changed" == "true" ]]; then
      PLANNED_ACTION["$contract"]="REDEPLOY_DEPENDENCY_CHANGED"
      PLANNED_REASON["$contract"]="Upstream change (${dep_reasons[*]})"
      continue
    fi
  fi

  if [[ "$contract" == "fee_forwarder" && -n "$prev_id" && "$local_hash" == "$prev_hash" ]]; then
    if [[ "$FEE_FORWARDER_ADMIN" != "$PREV_FF_ADMIN" || \
          "$FEE_FORWARDER_MANAGER" != "$PREV_FF_MANAGER" || \
          "$FEE_FORWARDER_EXECUTORS_JSON" != "$PREV_FF_EXECUTORS" ]]; then
      PLANNED_ACTION["$contract"]="DEPLOY"
      PLANNED_REASON["$contract"]="Constructor roles (admin/manager/executors) changed"
      continue
    fi
  fi

  if [[ -n "$prev_id" && "$local_hash" == "$prev_hash" ]]; then
    if [[ "$DRY_RUN" == "false" || "$CHECK_ONCHAIN" == "true" ]]; then
      set +e
      check_live_instance "$prev_id" "$local_hash" "$wasm_path"
      rc=$?
      set -e
      if [[ $rc -eq 0 ]]; then
        PLANNED_ACTION["$contract"]="REUSE"
        PLANNED_REASON["$contract"]="Live instance matches WASM hash"
      elif [[ $rc -eq 2 ]]; then
        PLANNED_ACTION["$contract"]="DEPLOY"
        PLANNED_REASON["$contract"]="Instance missing or expired on-chain"
      else
        echo "[-] Error: On-chain instance hash mismatch for ${contract} (${prev_id})" >&2
        exit 1
      fi
    else
      PLANNED_ACTION["$contract"]="REUSE"
      PLANNED_REASON["$contract"]="WASM hash and config unchanged vs manifest"
    fi
  else
    PLANNED_ACTION["$contract"]="DEPLOY"
    if [[ -z "$prev_id" ]]; then
      PLANNED_REASON["$contract"]="Not yet recorded in manifest"
    else
      PLANNED_REASON["$contract"]="WASM hash changed"
    fi
  fi
done

echo ""
echo "============================================================"
echo "Canonical 5-Step Testnet Deployment Plan"
echo "Network: ${NETWORK} | RPC: ${RPC_URL}"
echo "============================================================"
printf '%-4s %-16s %-36s %-28s %-14s %s\n' "Step" "Phase" "Contract" "Action" "WASM SHA-256" "Reason"
printf '%-4s %-16s %-36s %-28s %-14s %s\n' "----" "----------------" "------------------------------------" "----------------------------" "--------------" "------"

for contract in "${CANONICAL_CONTRACTS[@]}"; do
  hash_short="${LOCAL_WASM_HASH[$contract]:0:12}"
  printf '%-4s %-16s %-36s %-28s %-14s %s\n' \
    "${CONTRACT_STEP[$contract]}" \
    "${CONTRACT_PHASE[$contract]}" \
    "$contract" \
    "${PLANNED_ACTION[$contract]}" \
    "$hash_short" \
    "${PLANNED_REASON[$contract]}"
done
echo ""

if [[ -n "$PLAN_JSON" ]]; then
  mkdir -p "$(dirname "$PLAN_JSON")"
  plan_entries="[]"
  for contract in "${CANONICAL_CONTRACTS[@]}"; do
    plan_entries="$(jq -cn \
      --argjson arr "$plan_entries" \
      --arg name "$contract" \
      --argjson step "${CONTRACT_STEP[$contract]}" \
      --arg phase "${CONTRACT_PHASE[$contract]}" \
      --arg mode "${CONTRACT_MODE[$contract]}" \
      --arg action "${PLANNED_ACTION[$contract]}" \
      --arg reason "${PLANNED_REASON[$contract]}" \
      --arg local_hash "${LOCAL_WASM_HASH[$contract]}" \
      --arg prev_hash "${PREV_HASH[$contract]}" \
      --arg prev_id "${PREV_CONTRACT_ID[$contract]}" \
      '$arr + [{
        name: $name,
        step: $step,
        phase: $phase,
        deployMode: $mode,
        action: $action,
        reason: $reason,
        localWasmHash: $local_hash,
        previousWasmHash: (if $prev_hash == "" then null else $prev_hash end),
        previousContractId: (if $prev_id == "" then null else $prev_id end)
      }]')"
  done
  jq -cn \
    --arg network "$NETWORK" \
    --arg rpcUrl "$RPC_URL" \
    --argjson dryRun "$DRY_RUN" \
    --argjson forceRedeploy "$FORCE_REDEPLOY" \
    --argjson steps "$plan_entries" \
    '{
      network: $network,
      rpcUrl: $rpcUrl,
      dryRun: $dryRun,
      forceRedeploy: $forceRedeploy,
      steps: $steps
    }' > "$PLAN_JSON"
  echo "[+] Wrote deployment plan JSON to ${PLAN_JSON}"
fi

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[+] Dry-run complete. No transactions submitted and no files modified."
  exit 0
fi

# -----------------------------------------------------------------------------
# Phase C: Live Testnet Execution & Atomic Manifest Checkpointing
# -----------------------------------------------------------------------------
SOURCE_COMMIT="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo "unknown")"
DEPLOYED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
STELLAR_VERSION="$(stellar --version 2>/dev/null | head -n 1 || echo "stellar-cli 27.1.0")"

declare -A ACTIVE_CONTRACT_ID
declare -A ACTIVE_WASM_HASH
declare -A ACTIVE_WASM_SIZE
declare -A ACTIVE_CONSTRUCTOR_ARGS
declare -A ACTIVE_ACTION

for contract in "${CANONICAL_CONTRACTS[@]}"; do
  ACTIVE_CONTRACT_ID["$contract"]="${PREV_CONTRACT_ID[$contract]}"
  ACTIVE_WASM_HASH["$contract"]="${LOCAL_WASM_HASH[$contract]}"
  ACTIVE_WASM_SIZE["$contract"]="${LOCAL_WASM_SIZE[$contract]}"
  ACTIVE_CONSTRUCTOR_ARGS["$contract"]="null"
  ACTIVE_ACTION["$contract"]="${PLANNED_ACTION[$contract]}"
done

write_manifest_checkpoint() {
  local smoke_json="${1:-null}"
  if [[ "$smoke_json" == "null" && -f "$MANIFEST_PATH" ]]; then
    smoke_json="$(jq -c '.smokeTest // {status:"not_run",derivedAccountAddress:null,deployedAccountAddress:null,accountSalt:null,verifiedAt:null}' "$MANIFEST_PATH")"
  elif [[ "$smoke_json" == "null" ]]; then
    smoke_json='{"status":"not_run","derivedAccountAddress":null,"deployedAccountAddress":null,"accountSalt":null,"verifiedAt":null}'
  fi

  local addresses_json="{}"
  local hashes_json="{}"
  local contracts_json="{}"

  for contract in "${CANONICAL_CONTRACTS[@]}"; do
    local cid="${ACTIVE_CONTRACT_ID[$contract]}"
    local whash="${ACTIVE_WASM_HASH[$contract]}"
    local wsize="${ACTIVE_WASM_SIZE[$contract]}"
    local mode="${CONTRACT_MODE[$contract]}"
    local cargs="${ACTIVE_CONSTRUCTOR_ARGS[$contract]}"
    local artifact_rel="deployments/artifacts/${contract}-${whash}/${contract}.wasm"

    hashes_json="$(jq -cn --argjson obj "$hashes_json" --arg k "$contract" --arg v "$whash" '$obj + {($k): $v}')"
    if [[ "$mode" == "singleton" && -n "$cid" ]]; then
      addresses_json="$(jq -cn --argjson obj "$addresses_json" --arg k "$contract" --arg v "$cid" '$obj + {($k): $v}')"
    fi

    contracts_json="$(jq -cn \
      --argjson obj "$contracts_json" \
      --arg name "$contract" \
      --arg display "${CONTRACT_DISPLAY[$contract]}" \
      --argjson step "${CONTRACT_STEP[$contract]}" \
      --arg phase "${CONTRACT_PHASE[$contract]}" \
      --arg mode "$mode" \
      --arg cid "$cid" \
      --arg whash "$whash" \
      --argjson wsize "$wsize" \
      --arg artifact "$artifact_rel" \
      --argjson cargs "$cargs" \
      '$obj + {($name): {
        name: $name,
        displayName: $display,
        step: $step,
        phase: $phase,
        deployMode: $mode,
        contractId: (if $cid == "" then null else $cid end),
        wasmHash: $whash,
        wasmSize: $wsize,
        artifactPath: $artifact,
        constructorArgs: $cargs
      }}')"
  done

  local enabled_tokens_json="$PREV_FF_TOKENS"
  if [[ -n "$FEE_TOKEN_ADDRESS" ]]; then
    enabled_tokens_json="$(jq -cn --argjson arr "$enabled_tokens_json" --arg tok "$FEE_TOKEN_ADDRESS" '($arr + [$tok]) | unique')"
  fi

  local tmp_manifest="${TMP_WORK_DIR}/testnet-manifest.json.tmp"
  mkdir -p "$(dirname "$MANIFEST_PATH")"
  jq -cn \
    --arg schemaVersion "1.0.0" \
    --arg network "$NETWORK" \
    --arg networkPassphrase "$NETWORK_PASSPHRASE" \
    --arg rpcUrl "$RPC_URL" \
    --arg explorerBaseUrl "$EXPLORER_BASE_URL" \
    --arg sourceCommit "$SOURCE_COMMIT" \
    --arg deployedAt "$DEPLOYED_AT" \
    --arg deployedBy "$DEPLOYER_ADDRESS" \
    --arg builtWith "$STELLAR_VERSION" \
    --argjson addresses "$addresses_json" \
    --argjson wasmHashes "$hashes_json" \
    --arg smartAccountWasmHash "${ACTIVE_WASM_HASH[smart_account]}" \
    --arg ed25519Verifier "${ACTIVE_CONTRACT_ID[ed25519_verifier]}" \
    --arg webauthnVerifier "${ACTIVE_CONTRACT_ID[webauthn_verifier]}" \
    --arg thresholdPolicy "${ACTIVE_CONTRACT_ID[threshold_policy]}" \
    --argjson approvedDefaultTokens "$APPROVED_DEFAULT_TOKENS_JSON" \
    --arg ffAdmin "$FEE_FORWARDER_ADMIN" \
    --arg ffManager "$FEE_FORWARDER_MANAGER" \
    --argjson ffExecutors "$FEE_FORWARDER_EXECUTORS_JSON" \
    --argjson ffTokens "$enabled_tokens_json" \
    --argjson contracts "$contracts_json" \
    --argjson smokeTest "$smoke_json" \
    '{
      schemaVersion: $schemaVersion,
      network: $network,
      networkPassphrase: $networkPassphrase,
      rpcUrl: $rpcUrl,
      explorerBaseUrl: $explorerBaseUrl,
      sourceCommit: $sourceCommit,
      deployedAt: $deployedAt,
      deployedBy: $deployedBy,
      builtWith: $builtWith,
      canonicalOrder: [
        {step: 1, phase: "verifiers", contracts: ["ed25519_verifier", "p256_verifier", "secp256k1_verifier", "webauthn_verifier"]},
        {step: 2, phase: "policies", contracts: ["threshold_policy", "weighted_threshold_policy", "session_policy", "spending_limit_policy", "multi_token_spending_limit_policy", "parameter_scoped_policy", "recipient_allowlist_policy", "rate_limit_policy", "composite_policy"]},
        {step: 3, phase: "fee_forwarder", contracts: ["fee_forwarder"]},
        {step: 4, phase: "wasm_installs", contracts: ["smart_account", "timelock_vault", "vesting_schedule"]},
        {step: 5, phase: "account_factory", contracts: ["factory_contract"]}
      ],
      addresses: $addresses,
      wasmHashes: $wasmHashes,
      factoryConfig: {
        smartAccountWasmHash: $smartAccountWasmHash,
        ed25519Verifier: (if $ed25519Verifier == "" then null else $ed25519Verifier end),
        webauthnVerifier: (if $webauthnVerifier == "" then null else $webauthnVerifier end),
        thresholdPolicy: (if $thresholdPolicy == "" then null else $thresholdPolicy end),
        approvedDefaultTokens: $approvedDefaultTokens
      },
      feeForwarderConfig: {
        admin: $ffAdmin,
        manager: $ffManager,
        executors: $ffExecutors,
        enabledFeeTokens: $ffTokens
      },
      contracts: $contracts,
      smokeTest: $smokeTest
    }' > "$tmp_manifest"
  mv "$tmp_manifest" "$MANIFEST_PATH"
}

upload_wasm_verified() {
  local contract="$1"
  local wasm_path="${LOCAL_WASM_PATH[$contract]}"
  local local_hash="${LOCAL_WASM_HASH[$contract]}"

  if [[ "$FORCE_REDEPLOY" == "false" ]]; then
    set +e
    check_live_wasm "$local_hash" "$wasm_path"
    local rc=$?
    set -e
    if [[ $rc -eq 0 ]]; then
      echo "  [=] ContractCode already installed on-chain: ${local_hash}"
      return 0
    elif [[ $rc -ne 2 ]]; then
      echo "[-] Error: On-chain ContractCode verification failed for ${contract}" >&2
      exit 1
    fi
  fi

  echo "  [↑] Uploading ${contract}.wasm (${local_hash})..."
  local uploaded_hash
  uploaded_hash="$(stellar contract upload \
    --wasm "$wasm_path" \
    --source-account "$SOURCE_ACCOUNT" \
    --rpc-url "$RPC_URL" \
    --network-passphrase "$NETWORK_PASSPHRASE" | tail -n 1 | tr -d '[:space:]"')"

  if [[ "$uploaded_hash" != "$local_hash" ]]; then
    echo "[-] Error: Uploaded WASM hash mismatch for ${contract}: expected=${local_hash}, uploaded=${uploaded_hash}" >&2
    exit 1
  fi
}

deploy_singleton() {
  local contract="$1"
  shift
  local local_hash="${LOCAL_WASM_HASH[$contract]}"

  if [[ "${PLANNED_ACTION[$contract]}" == "REUSE" ]]; then
    echo "  [=] Reusing ${contract}: ${ACTIVE_CONTRACT_ID[$contract]} (${local_hash})"
    return 0
  fi

  upload_wasm_verified "$contract"

  echo "  [+] Deploying ${contract}..."
  local deploy_cmd=(
    stellar contract deploy
    --wasm-hash "$local_hash"
    --source-account "$SOURCE_ACCOUNT"
    --rpc-url "$RPC_URL"
    --network-passphrase "$NETWORK_PASSPHRASE"
  )
  if [[ $# -gt 0 ]]; then
    deploy_cmd+=(-- "$@")
  fi

  local contract_id
  contract_id="$("${deploy_cmd[@]}" | tail -n 1 | tr -d '[:space:]"')"
  if [[ ! "$contract_id" =~ ^C[A-Z2-7]{55}$ ]]; then
    echo "[-] Error: Invalid contract ID returned for ${contract}: ${contract_id}" >&2
    exit 1
  fi

  ACTIVE_CONTRACT_ID["$contract"]="$contract_id"
  echo "  [+] Deployed ${contract}: ${contract_id}"
  write_manifest_checkpoint "null"
}

echo "============================================================"
echo "Step 1/5: Deploying Singleton Verifiers"
echo "============================================================"
for contract in ed25519_verifier p256_verifier secp256k1_verifier webauthn_verifier; do
  deploy_singleton "$contract"
done

echo ""
echo "============================================================"
echo "Step 2/5: Deploying Singleton Policies"
echo "============================================================"
for contract in \
  threshold_policy \
  weighted_threshold_policy \
  session_policy \
  spending_limit_policy \
  multi_token_spending_limit_policy \
  parameter_scoped_policy \
  recipient_allowlist_policy \
  rate_limit_policy \
  composite_policy; do
  deploy_singleton "$contract"
done

echo ""
echo "============================================================"
echo "Step 3/5: Deploying Fee Forwarder"
echo "============================================================"
ACTIVE_CONSTRUCTOR_ARGS["fee_forwarder"]="$(jq -cn \
  --arg admin "$FEE_FORWARDER_ADMIN" \
  --arg manager "$FEE_FORWARDER_MANAGER" \
  --argjson executors "$FEE_FORWARDER_EXECUTORS_JSON" \
  '{admin: $admin, manager: $manager, executors: $executors}')"

deploy_singleton "fee_forwarder" \
  --admin "$FEE_FORWARDER_ADMIN" \
  --manager "$FEE_FORWARDER_MANAGER" \
  --executors "$FEE_FORWARDER_EXECUTORS_JSON"

if [[ -n "$FEE_TOKEN_ADDRESS" ]]; then
  already_enabled=false
  if [[ "${PLANNED_ACTION[fee_forwarder]}" == "REUSE" ]]; then
    if jq -e --arg tok "$FEE_TOKEN_ADDRESS" 'index($tok) != null' <<<"$PREV_FF_TOKENS" >/dev/null 2>&1; then
      already_enabled=true
    fi
  fi
  if [[ "$already_enabled" == "false" ]]; then
    echo "  [+] Enabling fee token ${FEE_TOKEN_ADDRESS} on fee_forwarder..."
    stellar contract invoke \
      --id "${ACTIVE_CONTRACT_ID[fee_forwarder]}" \
      --source-account "$SOURCE_ACCOUNT" \
      --rpc-url "$RPC_URL" \
      --network-passphrase "$NETWORK_PASSPHRASE" \
      --send=yes \
      -- enable_fee_token \
      --token "$FEE_TOKEN_ADDRESS" \
      --operator "$FEE_FORWARDER_MANAGER" >/dev/null
  else
    echo "  [=] Fee token ${FEE_TOKEN_ADDRESS} already recorded as enabled"
  fi
fi

echo ""
echo "============================================================"
echo "Step 4/5: Installing Smart-Account & Template WASM Hashes"
echo "============================================================"
for contract in smart_account timelock_vault vesting_schedule; do
  if [[ "${PLANNED_ACTION[$contract]}" == "REUSE_WASM" ]]; then
    echo "  [=] Reusing ${contract} WASM hash: ${ACTIVE_WASM_HASH[$contract]}"
  else
    upload_wasm_verified "$contract"
    echo "  [+] Installed ${contract} WASM hash: ${ACTIVE_WASM_HASH[$contract]}"
    write_manifest_checkpoint "null"
  fi
done

echo ""
echo "============================================================"
echo "Step 5/5: Deploying Account Factory"
echo "============================================================"
ACTIVE_CONSTRUCTOR_ARGS["factory_contract"]="$(jq -cn \
  --arg smart_account_wasm_hash "${ACTIVE_WASM_HASH[smart_account]}" \
  --arg ed25519_verifier "${ACTIVE_CONTRACT_ID[ed25519_verifier]}" \
  --arg webauthn_verifier "${ACTIVE_CONTRACT_ID[webauthn_verifier]}" \
  --arg threshold_policy "${ACTIVE_CONTRACT_ID[threshold_policy]}" \
  --argjson approved_default_tokens "$APPROVED_DEFAULT_TOKENS_JSON" \
  '{
    smart_account_wasm_hash: $smart_account_wasm_hash,
    ed25519_verifier: $ed25519_verifier,
    webauthn_verifier: $webauthn_verifier,
    threshold_policy: $threshold_policy,
    approved_default_tokens: $approved_default_tokens
  }')"

deploy_singleton "factory_contract" \
  --smart_account_wasm_hash "${ACTIVE_WASM_HASH[smart_account]}" \
  --ed25519_verifier "${ACTIVE_CONTRACT_ID[ed25519_verifier]}" \
  --webauthn_verifier "${ACTIVE_CONTRACT_ID[webauthn_verifier]}" \
  --threshold_policy "${ACTIVE_CONTRACT_ID[threshold_policy]}" \
  --approved_default_tokens "$APPROVED_DEFAULT_TOKENS_JSON"

# -----------------------------------------------------------------------------
# Phase D: Archive active WASM binaries & update deployments/ttl-targets.json
# -----------------------------------------------------------------------------
echo ""
echo "==> Archiving active WASM artifacts into ${ARTIFACTS_DIR}..."
mkdir -p "$ARTIFACTS_DIR"
for contract in "${CANONICAL_CONTRACTS[@]}"; do
  whash="${ACTIVE_WASM_HASH[$contract]}"
  target_dir="${ARTIFACTS_DIR}/${contract}-${whash}"
  target_wasm="${target_dir}/${contract}.wasm"

  # Remove stale archived versions of this contract so deployments/artifacts matches the active deployment
  for existing_dir in "${ARTIFACTS_DIR}/${contract}-"*; do
    [[ -d "$existing_dir" ]] || continue
    if [[ "$existing_dir" != "$target_dir" ]]; then
      rm -rf "$existing_dir"
    fi
  done

  mkdir -p "$target_dir"
  if [[ "${LOCAL_WASM_PATH[$contract]}" != "$target_wasm" ]]; then
    cp "${LOCAL_WASM_PATH[$contract]}" "$target_wasm"
  fi
done

echo "==> Updating ${TTL_TARGETS_PATH}..."
ttl_contract_ids="[]"
ttl_wasm_hashes="[]"
for contract in "${CANONICAL_CONTRACTS[@]}"; do
  if [[ "${CONTRACT_MODE[$contract]}" == "singleton" ]]; then
    ttl_contract_ids="$(jq -cn --argjson arr "$ttl_contract_ids" --arg id "${ACTIVE_CONTRACT_ID[$contract]}" '$arr + [$id]')"
  fi
  ttl_wasm_hashes="$(jq -cn --argjson arr "$ttl_wasm_hashes" --arg h "${ACTIVE_WASM_HASH[$contract]}" '$arr + [$h]')"
done

mkdir -p "$(dirname "$TTL_TARGETS_PATH")"
jq -cn \
  --argjson contract_ids "$ttl_contract_ids" \
  --argjson wasm_hashes "$ttl_wasm_hashes" \
  '{
    contract_ids: $contract_ids,
    wasm_hashes: ($wasm_hashes | unique)
  }' > "${TMP_WORK_DIR}/ttl-targets.json.tmp"
mv "${TMP_WORK_DIR}/ttl-targets.json.tmp" "$TTL_TARGETS_PATH"

write_manifest_checkpoint "null"

# -----------------------------------------------------------------------------
# Phase E: Immediate Post-Deploy Live Testnet RPC Bytecode Verification
# -----------------------------------------------------------------------------
echo ""
echo "============================================================"
echo "Post-Deploy Verification: Live RPC Bytecode & Hash Checks"
echo "============================================================"
"${SCRIPT_DIR}/verify-artifacts.sh" \
  --target-dir "$WASM_DIR" \
  --manifest "$MANIFEST_PATH" \
  --rpc-url "$RPC_URL" \
  --verify-onchain \
  --fail-fast

"${SCRIPT_DIR}/verify_wasm_hashes.sh" \
  --no-build \
  --manifest "$MANIFEST_PATH" \
  --rpc-url "$RPC_URL" \
  --verify-onchain \
  --fail-fast

# -----------------------------------------------------------------------------
# Phase F: Post-Deploy Testnet Smoke Test (account-factory)
# -----------------------------------------------------------------------------
if [[ "$SKIP_SMOKE_TEST" == "false" ]]; then
  echo ""
  echo "============================================================"
  echo "Post-Deploy Smoke Test: account-factory::get_account_address & create_account"
  echo "============================================================"
  FACTORY_ID="${ACTIVE_CONTRACT_ID[factory_contract]}"
  SMOKE_SALT="$(sha256_text "hook-hasp-smoke-test:${FACTORY_ID}")"
  SMOKE_PARAMS="$(jq -cn \
    --arg salt "$SMOKE_SALT" \
    --arg signer "$DEPLOYER_ADDRESS" \
    '{account_salt: $salt, signers: [{Delegated: $signer}], threshold: 1}')"

  DERIVED_ADDR="$(stellar contract invoke \
    --id "$FACTORY_ID" \
    --source-account "$SOURCE_ACCOUNT" \
    --rpc-url "$RPC_URL" \
    --network-passphrase "$NETWORK_PASSPHRASE" \
    --send=no \
    -- get_account_address \
    --params "$SMOKE_PARAMS" | tail -n 1 | tr -d '[:space:]"')"

  if [[ ! "$DERIVED_ADDR" =~ ^C[A-Z2-7]{55}$ ]]; then
    echo "[-] Error: Smoke test get_account_address returned invalid address: ${DERIVED_ADDR}" >&2
    exit 1
  fi
  echo "  [+] Derived deterministic address: ${DERIVED_ADDR}"

  CREATED_ADDR="$(stellar contract invoke \
    --id "$FACTORY_ID" \
    --source-account "$SOURCE_ACCOUNT" \
    --rpc-url "$RPC_URL" \
    --network-passphrase "$NETWORK_PASSPHRASE" \
    --send=yes \
    -- create_account \
    --params "$SMOKE_PARAMS" | tail -n 1 | tr -d '[:space:]"')"

  if [[ "$CREATED_ADDR" != "$DERIVED_ADDR" ]]; then
    echo "[-] Error: Smoke test create_account mismatch: derived=${DERIVED_ADDR}, created=${CREATED_ADDR}" >&2
    exit 1
  fi
  echo "  [+] Created smart account: ${CREATED_ADDR}"

  IDEMPOTENT_ADDR="$(stellar contract invoke \
    --id "$FACTORY_ID" \
    --source-account "$SOURCE_ACCOUNT" \
    --rpc-url "$RPC_URL" \
    --network-passphrase "$NETWORK_PASSPHRASE" \
    --send=yes \
    -- create_account \
    --params "$SMOKE_PARAMS" | tail -n 1 | tr -d '[:space:]"')"

  if [[ "$IDEMPOTENT_ADDR" != "$CREATED_ADDR" ]]; then
    echo "[-] Error: Smoke test idempotency check failed: first=${CREATED_ADDR}, second=${IDEMPOTENT_ADDR}" >&2
    exit 1
  fi
  echo "  [+] Verified idempotent create_account return: ${IDEMPOTENT_ADDR}"

  python3 "${SCRIPT_DIR}/soroban_rpc_verify.py" check-instance \
    --rpc-url "$RPC_URL" \
    --contract-id "$CREATED_ADDR" \
    --expected-wasm-hash "${ACTIVE_WASM_HASH[smart_account]}" \
    --wasm-file "${LOCAL_WASM_PATH[smart_account]}"

  SMOKE_VERIFIED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  SMOKE_JSON="$(jq -cn \
    --arg derived "$DERIVED_ADDR" \
    --arg deployed "$CREATED_ADDR" \
    --arg salt "$SMOKE_SALT" \
    --arg verifiedAt "$SMOKE_VERIFIED_AT" \
    '{
      status: "passed",
      derivedAccountAddress: $derived,
      deployedAccountAddress: $deployed,
      accountSalt: $salt,
      verifiedAt: $verifiedAt
    }')"
  write_manifest_checkpoint "$SMOKE_JSON"
fi

# -----------------------------------------------------------------------------
# Phase G: Update docs/BUILD.md
# -----------------------------------------------------------------------------
if [[ "$SKIP_DOCS" == "false" && -f "$BUILD_DOC_PATH" ]]; then
  echo ""
  echo "==> Updating ${BUILD_DOC_PATH} from ${MANIFEST_PATH}..."
  python3 - "$MANIFEST_PATH" "$BUILD_DOC_PATH" <<'PY'
import json
import sys
from pathlib import Path

manifest_path = Path(sys.argv[1])
doc_path = Path(sys.argv[2])

manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
doc_text = doc_path.read_text(encoding="utf-8")

begin_marker = "<!-- BEGIN_TESTNET_DEPLOYMENT_RECORD -->"
end_marker = "<!-- END_TESTNET_DEPLOYMENT_RECORD -->"

if begin_marker not in doc_text or end_marker not in doc_text:
    raise SystemExit(
        f"Missing deployment record markers ({begin_marker} / {end_marker}) in {doc_path}"
    )

date_str = str(manifest.get("deployedAt", ""))[:10] or "unknown-date"
commit_str = manifest.get("sourceCommit", "unknown")
ff_cfg = manifest.get("feeForwarderConfig", {})
executors_str = ", ".join(f"`{x}`" for x in ff_cfg.get("executors", [])) or "none"
fee_tokens_str = ", ".join(f"`{x}`" for x in ff_cfg.get("enabledFeeTokens", [])) or "none"

lines = [
    begin_marker,
    f"## Testnet — {date_str}, source commit `{commit_str}`",
    "",
    "| Field | Value |",
    "|---|---|",
    f"| Network | {manifest.get('networkPassphrase', 'Test SDF Network ; September 2015')} |",
    f"| Built with | `{manifest.get('builtWith', 'stellar-cli 27.1.0')}` |",
    f"| Deployed by | `{manifest.get('deployedBy', 'unknown')}` |",
    f"| Manifest | `deployments/testnet-manifest.json` |",
    f"| Explorer | `{manifest.get('explorerBaseUrl', 'https://stellar.expert/explorer/testnet/contract')}/<address>` |",
    "",
    f"**Fee Forwarder configuration:** `admin` = `{ff_cfg.get('admin', '')}`; "
    f"`manager` = `{ff_cfg.get('manager', '')}`; executors = {executors_str}; "
    f"enabled fee tokens = {fee_tokens_str}.",
    "",
    "**Canonical 5-step deployment order:** (1) 4 singleton verifiers → (2) 9 singleton policies → "
    "(3) fee forwarder → (4) smart-account & template WASM installs → (5) account factory.",
    "",
    "Quick reference:",
    "",
    "| Step | Contract | Address / WASM hash |",
    "|---|---|---|",
]

contracts = manifest.get("contracts", {})
ordered_names = []
for phase in manifest.get("canonicalOrder", []):
    for cname in phase.get("contracts", []):
        if cname in contracts and cname not in ordered_names:
            ordered_names.append(cname)
for cname in contracts:
    if cname not in ordered_names:
        ordered_names.append(cname)

for cname in ordered_names:
    entry = contracts[cname]
    val = entry.get("contractId") or entry.get("wasmHash") or ""
    lines.append(f"| {entry.get('step', '')} | {entry.get('displayName', cname)} | `{val}` |")

smoke = manifest.get("smokeTest", {})
if smoke.get("status") == "passed":
    lines.extend([
        "",
        f"**Smoke test (`account-factory`):** passed at `{smoke.get('verifiedAt', '')}` — "
        f"`get_account_address` == `create_account` == `{smoke.get('deployedAccountAddress', '')}` "
        f"(salt `{smoke.get('accountSalt', '')}`).",
    ])

lines.append("")
lines.append("---")

for cname in ordered_names:
    entry = contracts[cname]
    display = entry.get("displayName", cname)
    mode = entry.get("deployMode", "singleton")
    suffix = " (wasm upload only — instances are deployed on demand)" if mode == "wasm_only" else ""
    lines.extend([
        "",
        f"## {display}{suffix}",
        "",
        "| Field | Value |",
        "|---|---|",
        f"| Step / Phase | {entry.get('step', '')} (`{entry.get('phase', '')}`) |",
        f"| WASM hash | `{entry.get('wasmHash', '')}` |",
        f"| WASM size | {entry.get('wasmSize', 0)} bytes |",
        f"| Built with | `{manifest.get('builtWith', 'stellar-cli 27.1.0')}` |",
        f"| Network | {manifest.get('network', 'testnet')} |",
        f"| Deployed by | `{manifest.get('deployedBy', 'unknown')}` |",
    ])
    if entry.get("contractId"):
        lines.append(f"| Contract address | `{entry['contractId']}` |")
    if entry.get("constructorArgs") is not None:
        cargs_json = json.dumps(entry["constructorArgs"], separators=(",", ":"))
        lines.append(f"| Constructor | `{cargs_json}` |")
    lines.append(f"| Archived artifact | `{entry.get('artifactPath', '')}` |")

lines.append(end_marker)
replacement = "\n".join(lines)

start_idx = doc_text.index(begin_marker)
end_idx = doc_text.index(end_marker) + len(end_marker)
updated_doc = doc_text[:start_idx] + replacement + doc_text[end_idx:]
doc_path.write_text(updated_doc, encoding="utf-8")
PY
fi

echo ""
echo "============================================================"
echo "[+] Canonical 5-step Testnet deployment & verification complete!"
echo "    Manifest:    ${MANIFEST_PATH}"
echo "    TTL targets: ${TTL_TARGETS_PATH}"
echo "============================================================"
