#!/usr/bin/env bash
# build-reproducible.sh
# Automates deterministic compilation of Soroban smart contracts in an isolated pinned Docker container,
# captures SHA-256 hashes of all built WASMs, and optionally verifies them against canonical artifacts.
#
# Usage:
#   ./scripts/build-reproducible.sh [--check-only | --extract] [--skip-verify] [--hashes-out <path>]

set -euo pipefail

IMAGE_NAME="latch-contracts-reproducible:v27.1.0"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

CHECK_ONLY=false
EXTRACT=true
SKIP_VERIFY=false
HASHES_OUT=""

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Build all workspace contracts deterministically using Dockerfile.reproducible.

Options:
  --check-only           Build only the pinned Docker image and exit
  --extract              Extract compiled WASM binaries to target/wasm32v1-none/release (default)
  --skip-verify          Skip verify-artifacts.sh check (for pre-deploy builds before manifest update)
  --hashes-out <path>    Write JSON map of contract_name -> sha256 to <path>
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-only)
      CHECK_ONLY=true
      EXTRACT=false
      shift
      ;;
    --extract)
      EXTRACT=true
      shift
      ;;
    --skip-verify)
      SKIP_VERIFY=true
      shift
      ;;
    --hashes-out)
      if [[ $# -lt 2 ]]; then
        echo "Error: --hashes-out requires a file path" >&2
        exit 1
      fi
      HASHES_OUT="$2"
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

if ! command -v docker &>/dev/null; then
  echo "[-] Error: docker is required to execute reproducible builds." >&2
  echo "    Please install Docker or use a machine with docker daemon available." >&2
  exit 1
fi

echo "============================================================"
echo "Building pinned Docker image for reproducible builds..."
echo "Image: ${IMAGE_NAME}"
echo "============================================================"

docker build -f "${REPO_ROOT}/Dockerfile.reproducible" -t "${IMAGE_NAME}" "${REPO_ROOT}"

if [[ "$CHECK_ONLY" == "true" ]]; then
  echo "[+] Docker image built successfully. Reproducible environment ready."
  exit 0
fi

echo "============================================================"
echo "Compiling contracts inside container..."
echo "============================================================"

CONTAINER_ID=$(docker create "${IMAGE_NAME}")

cleanup() {
  docker rm -f "${CONTAINER_ID}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker start -a "${CONTAINER_ID}"

WASM_OUT_DIR="${REPO_ROOT}/target/wasm32v1-none/release"
echo "Extracting compiled WASM artifacts to target/wasm32v1-none/release/..."
mkdir -p "${WASM_OUT_DIR}"
docker cp "${CONTAINER_ID}:/workspace/target/wasm32v1-none/release/." "${WASM_OUT_DIR}/"

# Canonical 18 production WASM artifacts in topological deployment order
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

echo "============================================================"
echo "Captured Reproducible WASM SHA-256 Hashes"
echo "============================================================"

hashes_tmp=""
if [[ -n "$HASHES_OUT" ]]; then
  mkdir -p "$(dirname "$HASHES_OUT")"
  hashes_tmp="$(mktemp)"
  printf '{' > "$hashes_tmp"
fi

first_entry=true
for contract in "${CANONICAL_CONTRACTS[@]}"; do
  wasm_path="${WASM_OUT_DIR}/${contract}.wasm"
  if [[ -f "$wasm_path" ]]; then
    hash="$(sha256_file "$wasm_path")"
    size="$(wc -c < "$wasm_path" | tr -d '[:space:]')"
    printf '  %-38s %s (%s bytes)\n' "${contract}.wasm" "$hash" "$size"
    if [[ -n "$hashes_tmp" ]]; then
      if [[ "$first_entry" == "false" ]]; then
        printf ',' >> "$hashes_tmp"
      fi
      printf '\n  "%s": "%s"' "$contract" "$hash" >> "$hashes_tmp"
      first_entry=false
    fi
  else
    printf '  %-38s MISSING\n' "${contract}.wasm"
  fi
done

if [[ -n "$hashes_tmp" ]]; then
  printf '\n}\n' >> "$hashes_tmp"
  mv "$hashes_tmp" "$HASHES_OUT"
  echo "[+] Wrote SHA-256 hash manifest to ${HASHES_OUT}"
fi

if [[ "$SKIP_VERIFY" == "true" ]]; then
  echo "[i] Skipping pre-deploy verify-artifacts.sh check (--skip-verify enabled)."
  exit 0
fi

echo "============================================================"
echo "Verifying build outputs against canonical deployment hashes..."
echo "============================================================"

"${REPO_ROOT}/scripts/verify-artifacts.sh" "${WASM_OUT_DIR}"

echo "[+] Success: All compiled WASM binaries match bit-for-bit!"
