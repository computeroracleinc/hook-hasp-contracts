#!/usr/bin/env bash
# Verify that locally built contract WASM binaries match the archived
# deployment artifacts in deployments/artifacts/ by comparing SHA256 hashes,
# and optionally verify live on-chain Soroban bytecode against deployments/testnet-manifest.json.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ARTIFACTS_DIR="${REPO_ROOT}/deployments/artifacts"

NO_BUILD=false
TARGET_CONTRACT=""
MANIFEST_PATH=""
RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
VERIFY_ONCHAIN=false
FAIL_FAST=false

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Verify that locally built WASM binaries match deployments/artifacts/, and
optionally assert live on-chain bytecode matches deployments/testnet-manifest.json.

Options:
  --no-build           Skip building contracts; use existing target/ artifacts
  --contract <name>    Verify only the specified contract (e.g. smart_account)
  --manifest <path>    Also verify all contracts in JSON manifest against artifacts & local build
  --rpc-url <url>      Soroban RPC endpoint (implies --verify-onchain)
  --verify-onchain     Assert live on-chain ContractInstance & ContractCode match local builds
  --fail-fast          Exit immediately on first mismatch
  -h, --help           Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-build)
      NO_BUILD=true
      shift
      ;;
    --contract)
      if [[ $# -lt 2 ]]; then
        echo "Error: --contract requires a value" >&2
        exit 1
      fi
      TARGET_CONTRACT="$2"
      shift 2
      ;;
    --manifest)
      if [[ $# -lt 2 ]]; then
        echo "Error: --manifest requires a path" >&2
        exit 1
      fi
      MANIFEST_PATH="$2"
      shift 2
      ;;
    --rpc-url)
      if [[ $# -lt 2 ]]; then
        echo "Error: --rpc-url requires a URL" >&2
        exit 1
      fi
      RPC_URL="$2"
      VERIFY_ONCHAIN=true
      shift 2
      ;;
    --verify-onchain)
      VERIFY_ONCHAIN=true
      shift
      ;;
    --fail-fast)
      FAIL_FAST=true
      shift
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

if [[ "$VERIFY_ONCHAIN" == "true" ]]; then
  FAIL_FAST=true
  if [[ -z "$MANIFEST_PATH" ]]; then
    MANIFEST_PATH="${REPO_ROOT}/deployments/testnet-manifest.json"
  fi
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

find_local_wasm() {
  local contract_name="$1"
  local candidates=(
    "${REPO_ROOT}/target/wasm32v1-none/release/${contract_name}.optimized.wasm"
    "${REPO_ROOT}/target/wasm32v1-none/release/${contract_name}.wasm"
    "${REPO_ROOT}/target/wasm32-unknown-unknown/release/${contract_name}.optimized.wasm"
    "${REPO_ROOT}/target/wasm32-unknown-unknown/release/${contract_name}.wasm"
  )
  for candidate in "${candidates[@]}"; do
    if [[ -f "$candidate" ]]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

if [[ ! -d "$ARTIFACTS_DIR" ]]; then
  echo "Error: Artifacts directory not found: $ARTIFACTS_DIR" >&2
  exit 1
fi

if [[ "$NO_BUILD" == false ]]; then
  echo "Building workspace contracts..."
  if command -v stellar >/dev/null 2>&1; then
    (cd "$REPO_ROOT" && stellar contract build --optimize)
  elif command -v cargo >/dev/null 2>&1; then
    (cd "$REPO_ROOT" && cargo build --target wasm32v1-none --release)
  else
    echo "Error: Neither stellar CLI nor cargo found in PATH" >&2
    exit 1
  fi
fi

passed=0
failed=0
checked=0
declare -A SEEN_CONTRACTS

for artifact_dir in "${ARTIFACTS_DIR}"/*/; do
  [[ -d "$artifact_dir" ]] || continue

  dir_name="$(basename "$artifact_dir")"
  contract_name="${dir_name%-*}"
  expected_hash="${dir_name##*-}"

  if [[ -n "$TARGET_CONTRACT" && "$contract_name" != "$TARGET_CONTRACT" ]]; then
    continue
  fi

  SEEN_CONTRACTS["$contract_name"]="$expected_hash"
  checked=$((checked + 1))
  artifact_wasm="${artifact_dir}${contract_name}.wasm"

  if [[ ! -f "$artifact_wasm" ]]; then
    echo "[FAIL] ${contract_name}: missing artifact file ${artifact_wasm}"
    failed=$((failed + 1))
    if [[ "$FAIL_FAST" == "true" ]]; then
      exit 1
    fi
    continue
  fi

  artifact_hash="$(sha256_file "$artifact_wasm")"
  if [[ "$artifact_hash" != "$expected_hash" ]]; then
    echo "[FAIL] ${contract_name}: artifact hash mismatch (dir=${expected_hash}, file=${artifact_hash})"
    failed=$((failed + 1))
    if [[ "$FAIL_FAST" == "true" ]]; then
      exit 1
    fi
    continue
  fi

  if ! local_wasm="$(find_local_wasm "$contract_name")"; then
    echo "[FAIL] ${contract_name}: local build not found in target/"
    failed=$((failed + 1))
    if [[ "$FAIL_FAST" == "true" ]]; then
      exit 1
    fi
    continue
  fi

  local_hash="$(sha256_file "$local_wasm")"
  if [[ "$local_hash" == "$expected_hash" ]]; then
    echo "[PASS] ${contract_name}: ${local_hash}"
    passed=$((passed + 1))
  else
    echo "[FAIL] ${contract_name}: hash mismatch"
    echo "       expected: ${expected_hash}"
    echo "       actual:   ${local_hash} (${local_wasm})"
    failed=$((failed + 1))
    if [[ "$FAIL_FAST" == "true" ]]; then
      exit 1
    fi
  fi
done

if [[ -n "$MANIFEST_PATH" ]]; then
  if [[ ! -f "$MANIFEST_PATH" ]]; then
    echo "Error: Manifest file not found: $MANIFEST_PATH" >&2
    exit 1
  fi
  if ! command -v jq >/dev/null 2>&1; then
    echo "Error: jq is required to inspect --manifest $MANIFEST_PATH" >&2
    exit 1
  fi

  while IFS=$'\t' read -r contract_name manifest_hash; do
    [[ -n "$contract_name" && -n "$manifest_hash" ]] || continue
    if [[ -n "$TARGET_CONTRACT" && "$contract_name" != "$TARGET_CONTRACT" ]]; then
      continue
    fi
    archived_hash="${SEEN_CONTRACTS[$contract_name]:-}"
    if [[ -z "$archived_hash" ]]; then
      echo "[FAIL] ${contract_name}: present in manifest (${manifest_hash}) but missing from deployments/artifacts/"
      failed=$((failed + 1))
      if [[ "$FAIL_FAST" == "true" ]]; then
        exit 1
      fi
    elif [[ "$archived_hash" != "$manifest_hash" ]]; then
      echo "[FAIL] ${contract_name}: manifest hash (${manifest_hash}) != archived artifact hash (${archived_hash})"
      failed=$((failed + 1))
      if [[ "$FAIL_FAST" == "true" ]]; then
        exit 1
      fi
    fi
  done < <(jq -r '.contracts | to_entries[] | select(.value.wasmHash != null and .value.wasmHash != "") | "\(.key)\t\(.value.wasmHash)"' "$MANIFEST_PATH")
fi

echo ""
echo "Summary: ${passed}/${checked} passed, ${failed} failed"

if [[ "$checked" -eq 0 ]]; then
  echo "Error: No matching artifacts found to verify" >&2
  exit 1
fi

if [[ "$failed" -gt 0 ]]; then
  exit 1
fi

if [[ "$VERIFY_ONCHAIN" == "true" ]]; then
  if ! command -v python3 >/dev/null 2>&1; then
    echo "Error: python3 is required for --verify-onchain" >&2
    exit 1
  fi
  echo ""
  echo "Verifying live on-chain WASM hashes against ${RPC_URL}..."
  rpc_args=(
    verify-manifest
    --rpc-url "$RPC_URL"
    --manifest "$MANIFEST_PATH"
    --fail-fast
  )
  if [[ -n "$TARGET_CONTRACT" ]]; then
    rpc_args+=(--contract "$TARGET_CONTRACT")
  fi
  python3 "${SCRIPT_DIR}/soroban_rpc_verify.py" "${rpc_args[@]}"
fi
