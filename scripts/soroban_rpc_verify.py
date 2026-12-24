#!/usr/bin/env python3
"""Soroban JSON-RPC verification helper for Hook-Hasp contract deployments.

Verifies on-chain ContractCode WASM bytecode and ContractInstance executable
hashes against local reproducible builds and deployments/testnet-manifest.json
using only the Python standard library.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import struct
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

LEDGER_ENTRY_CONTRACT_DATA = 6
LEDGER_ENTRY_CONTRACT_CODE = 7

SC_ADDRESS_TYPE_CONTRACT = 1
SCV_CONTRACT_INSTANCE = 19
SCV_LEDGER_KEY_CONTRACT_INSTANCE = 20
CONTRACT_DATA_DURABILITY_PERSISTENT = 1
CONTRACT_EXECUTABLE_WASM = 0

STRKEY_VERSION_CONTRACT = 2 << 3  # 0x10 ('C')


def crc16_xmodem(data: bytes) -> int:
    """Compute Stellar StrKey CRC16-XMODEM checksum."""
    crc = 0x0000
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


def decode_contract_id(contract_id: str) -> bytes:
    """Decode a SEP-0023 C... StrKey contract ID into 32 raw bytes."""
    if not isinstance(contract_id, str) or len(contract_id) != 56 or not contract_id.startswith("C"):
        raise ValueError(f"Invalid Stellar contract ID format: {contract_id!r}")
    try:
        raw = base64.b32decode(contract_id.encode("ascii"), casefold=False)
    except Exception as exc:
        raise ValueError(f"Failed to base32-decode contract ID {contract_id!r}: {exc}") from exc

    if len(raw) != 35:
        raise ValueError(f"Unexpected decoded length ({len(raw)}) for contract ID {contract_id!r}")
    if raw[0] != STRKEY_VERSION_CONTRACT:
        raise ValueError(f"Unexpected StrKey version byte {raw[0]:#x} for {contract_id!r}")

    expected_crc = struct.unpack("<H", raw[33:35])[0]
    actual_crc = crc16_xmodem(raw[:33])
    if actual_crc != expected_crc:
        raise ValueError(
            f"CRC16 checksum mismatch for contract ID {contract_id!r}: "
            f"expected {expected_crc:#06x}, got {actual_crc:#06x}"
        )
    return raw[1:33]


def validate_sha256_hex(value: str, label: str = "WASM hash") -> bytes:
    """Validate and decode a 64-character lowercase hex SHA-256 string."""
    normalized = value.strip().lower()
    if len(normalized) != 64:
        raise ValueError(f"Invalid {label} length ({len(normalized)}): {value!r}")
    try:
        return bytes.fromhex(normalized)
    except ValueError as exc:
        raise ValueError(f"Invalid hex {label}: {value!r}") from exc


def build_contract_code_key(wasm_hash_hex: str) -> str:
    """Build base64 LedgerKey XDR for LedgerEntryType::CONTRACT_CODE."""
    wasm_hash_bytes = validate_sha256_hex(wasm_hash_hex, "WASM hash")
    key_xdr = struct.pack(">I", LEDGER_ENTRY_CONTRACT_CODE) + wasm_hash_bytes
    return base64.b64encode(key_xdr).decode("ascii")


def build_contract_instance_key(contract_id: str) -> str:
    """Build base64 LedgerKey XDR for a persistent Soroban contract instance."""
    contract_bytes = decode_contract_id(contract_id)
    key_xdr = (
        struct.pack(">II", LEDGER_ENTRY_CONTRACT_DATA, SC_ADDRESS_TYPE_CONTRACT)
        + contract_bytes
        + struct.pack(">II", SCV_LEDGER_KEY_CONTRACT_INSTANCE, CONTRACT_DATA_DURABILITY_PERSISTENT)
    )
    return base64.b64encode(key_xdr).decode("ascii")


def parse_contract_code_entry(entry_xdr_b64: str) -> tuple[str, bytes]:
    """Parse base64 LedgerEntryData XDR for CONTRACT_CODE into (hash_hex, wasm_bytes)."""
    buf = base64.b64decode(entry_xdr_b64)
    if len(buf) < 48:
        raise ValueError(f"ContractCode LedgerEntryData too short ({len(buf)} bytes)")

    entry_type = struct.unpack_from(">I", buf, 0)[0]
    if entry_type != LEDGER_ENTRY_CONTRACT_CODE:
        raise ValueError(f"Expected LedgerEntryType CONTRACT_CODE (7), got {entry_type}")

    ext_v = struct.unpack_from(">I", buf, 4)[0]
    candidate_offsets: list[int] = []
    if ext_v == 0:
        candidate_offsets.append(8)
    elif ext_v == 1:
        candidate_offsets.append(56)

    for probe in range(8, len(buf) - 40, 4):
        if probe not in candidate_offsets:
            candidate_offsets.append(probe)

    for offset in candidate_offsets:
        if offset + 36 > len(buf):
            continue
        code_len = struct.unpack_from(">I", buf, offset + 32)[0]
        if code_len < 8 or offset + 36 + code_len > len(buf):
            continue
        padded_end = offset + 36 + code_len + ((4 - (code_len % 4)) % 4)
        if padded_end != len(buf):
            continue
        wasm_bytes = buf[offset + 36 : offset + 36 + code_len]
        if wasm_bytes[:4] == b"\x00asm":
            ledger_hash_hex = buf[offset : offset + 32].hex()
            return ledger_hash_hex, wasm_bytes

    raise ValueError("Unable to locate valid WASM payload inside ContractCode LedgerEntryData XDR")


def parse_contract_instance_wasm_hash(entry_xdr_b64: str, expected_contract_bytes: bytes) -> str:
    """Parse base64 LedgerEntryData XDR for CONTRACT_DATA instance and return its WASM hash."""
    buf = base64.b64decode(entry_xdr_b64)
    if len(buf) < 92:
        raise ValueError(f"ContractData instance LedgerEntryData too short ({len(buf)} bytes)")

    entry_type, ext_v, addr_type = struct.unpack_from(">III", buf, 0)
    if entry_type != LEDGER_ENTRY_CONTRACT_DATA:
        raise ValueError(f"Expected LedgerEntryType CONTRACT_DATA (6), got {entry_type}")
    if ext_v != 0:
        raise ValueError(f"Unsupported ContractData ext version: {ext_v}")
    if addr_type != SC_ADDRESS_TYPE_CONTRACT:
        raise ValueError(f"Expected SC_ADDRESS_TYPE_CONTRACT (1), got {addr_type}")

    contract_bytes = buf[12:44]
    if contract_bytes != expected_contract_bytes:
        raise ValueError("ContractData address mismatch in LedgerEntryData")

    key_type, durability, val_type, exec_type = struct.unpack_from(">IIII", buf, 44)
    if key_type != SCV_LEDGER_KEY_CONTRACT_INSTANCE:
        raise ValueError(f"Expected SCV_LEDGER_KEY_CONTRACT_INSTANCE (20), got {key_type}")
    if durability != CONTRACT_DATA_DURABILITY_PERSISTENT:
        raise ValueError(f"Expected PERSISTENT durability (1), got {durability}")
    if val_type != SCV_CONTRACT_INSTANCE:
        raise ValueError(f"Expected SCV_CONTRACT_INSTANCE (19), got {val_type}")
    if exec_type != CONTRACT_EXECUTABLE_WASM:
        raise ValueError(
            f"Expected CONTRACT_EXECUTABLE_WASM (0), got {exec_type} "
            "(contract may be a Stellar Asset Contract instead of WASM)"
        )

    return buf[60:92].hex()


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a local file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def fetch_ledger_entries(rpc_url: str, keys: list[str], timeout: float = 20.0) -> dict[str, str]:
    """Query Soroban RPC getLedgerEntries and return a map of key_b64 -> xdr_b64."""
    mock_file = os.environ.get("SOROBAN_RPC_MOCK_FILE", "").strip()
    if mock_file:
        mock_path = Path(mock_file)
        if not mock_path.is_file():
            raise RuntimeError(f"SOROBAN_RPC_MOCK_FILE does not exist: {mock_file}")
        mock_data = json.loads(mock_path.read_text(encoding="utf-8"))
        entries_map = mock_data.get("entries", mock_data)
        return {k: entries_map[k] for k in keys if k in entries_map and entries_map[k] is not None}

    payload = json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "getLedgerEntries",
            "params": {"keys": keys},
        }
    ).encode("utf-8")

    request = urllib.request.Request(
        rpc_url,
        data=payload,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw_body = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Soroban RPC HTTP {exc.code} from {rpc_url}: {body}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Soroban RPC connection error for {rpc_url}: {exc.reason}") from exc

    parsed: dict[str, Any] = json.loads(raw_body)
    if "error" in parsed and parsed["error"] is not None:
        raise RuntimeError(f"Soroban RPC error from {rpc_url}: {parsed['error']}")

    result = parsed.get("result") or {}
    entries = result.get("entries") or []
    found: dict[str, str] = {}
    for entry in entries:
        entry_key = entry.get("key")
        entry_xdr = entry.get("xdr")
        if isinstance(entry_key, str) and isinstance(entry_xdr, str):
            found[entry_key] = entry_xdr
    return found


def verify_wasm_onchain(
    rpc_url: str,
    wasm_hash: str,
    wasm_file: Path | None = None,
    allow_missing: bool = False,
    quiet: bool = False,
) -> int:
    """Verify a ContractCode entry on-chain matches wasm_hash (and optional local file)."""
    expected_hash = validate_sha256_hex(wasm_hash, "WASM hash").hex()
    if wasm_file is not None:
        if not wasm_file.is_file():
            print(f"[FAIL] Local WASM file missing: {wasm_file}", file=sys.stderr)
            return 1
        local_hash = sha256_file(wasm_file)
        if local_hash != expected_hash:
            print(
                f"[FAIL] Local WASM hash mismatch for {wasm_file}: "
                f"expected={expected_hash}, actual={local_hash}",
                file=sys.stderr,
            )
            return 1

    code_key = build_contract_code_key(expected_hash)
    entries = fetch_ledger_entries(rpc_url, [code_key])
    if code_key not in entries:
        if allow_missing:
            if not quiet:
                print(f"[MISS] On-chain ContractCode not found for hash {expected_hash}")
            return 2
        print(f"[FAIL] On-chain ContractCode missing for hash {expected_hash}", file=sys.stderr)
        return 1

    ledger_hash_hex, onchain_bytes = parse_contract_code_entry(entries[code_key])
    onchain_sha256 = hashlib.sha256(onchain_bytes).hexdigest()

    if ledger_hash_hex != expected_hash or onchain_sha256 != expected_hash:
        print(
            f"[FAIL] On-chain ContractCode hash divergence! "
            f"expected={expected_hash}, ledger_key={ledger_hash_hex}, bytecode_sha256={onchain_sha256}",
            file=sys.stderr,
        )
        return 1

    if wasm_file is not None:
        local_bytes = wasm_file.read_bytes()
        if onchain_bytes != local_bytes:
            print(
                f"[FAIL] On-chain WASM bytes differ from local file {wasm_file} "
                f"(onchain_len={len(onchain_bytes)}, local_len={len(local_bytes)})",
                file=sys.stderr,
            )
            return 1

    if not quiet:
        print(f"[PASS] On-chain ContractCode verified: {expected_hash} ({len(onchain_bytes)} bytes)")
    return 0


def verify_instance_onchain(
    rpc_url: str,
    contract_id: str,
    expected_wasm_hash: str,
    wasm_file: Path | None = None,
    allow_missing: bool = False,
    quiet: bool = False,
) -> int:
    """Verify a deployed contract instance points to expected_wasm_hash and valid bytecode."""
    expected_hash = validate_sha256_hex(expected_wasm_hash, "expected WASM hash").hex()
    contract_bytes = decode_contract_id(contract_id)

    if wasm_file is not None:
        if not wasm_file.is_file():
            print(f"[FAIL] Local WASM file missing: {wasm_file}", file=sys.stderr)
            return 1
        local_hash = sha256_file(wasm_file)
        if local_hash != expected_hash:
            print(
                f"[FAIL] Local WASM hash mismatch for {wasm_file}: "
                f"expected={expected_hash}, actual={local_hash}",
                file=sys.stderr,
            )
            return 1

    inst_key = build_contract_instance_key(contract_id)
    code_key = build_contract_code_key(expected_hash)
    entries = fetch_ledger_entries(rpc_url, [inst_key, code_key])

    if inst_key not in entries:
        if allow_missing:
            if not quiet:
                print(f"[MISS] On-chain ContractInstance not found for {contract_id}")
            return 2
        print(f"[FAIL] On-chain ContractInstance missing for {contract_id}", file=sys.stderr)
        return 1

    onchain_instance_hash = parse_contract_instance_wasm_hash(entries[inst_key], contract_bytes)
    if onchain_instance_hash != expected_hash:
        print(
            f"[FAIL] On-chain instance WASM hash mismatch for {contract_id}: "
            f"expected={expected_hash}, onchain={onchain_instance_hash}",
            file=sys.stderr,
        )
        return 1

    if code_key not in entries:
        if allow_missing:
            if not quiet:
                print(f"[MISS] On-chain ContractCode missing for {expected_hash}")
            return 2
        print(
            f"[FAIL] On-chain ContractCode missing for {contract_id} (wasm_hash={expected_hash})",
            file=sys.stderr,
        )
        return 1

    ledger_hash_hex, onchain_bytes = parse_contract_code_entry(entries[code_key])
    onchain_sha256 = hashlib.sha256(onchain_bytes).hexdigest()
    if ledger_hash_hex != expected_hash or onchain_sha256 != expected_hash:
        print(
            f"[FAIL] On-chain ContractCode divergence for {contract_id}: "
            f"expected={expected_hash}, ledger_key={ledger_hash_hex}, bytecode_sha256={onchain_sha256}",
            file=sys.stderr,
        )
        return 1

    if wasm_file is not None and onchain_bytes != wasm_file.read_bytes():
        print(
            f"[FAIL] On-chain WASM bytes differ from local file {wasm_file} for {contract_id}",
            file=sys.stderr,
        )
        return 1

    if not quiet:
        print(
            f"[PASS] On-chain instance verified: {contract_id} -> "
            f"{expected_hash} ({len(onchain_bytes)} bytes)"
        )
    return 0


def verify_manifest_onchain(
    rpc_url: str,
    manifest_path: Path,
    wasm_dir: Path | None = None,
    target_contract: str | None = None,
    fail_fast: bool = True,
) -> int:
    """Verify every contract in deployments/testnet-manifest.json against live Soroban RPC."""
    if not manifest_path.is_file():
        print(f"[FAIL] Manifest not found: {manifest_path}", file=sys.stderr)
        return 1

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    contracts = manifest.get("contracts")
    if not isinstance(contracts, dict) or not contracts:
        print(f"[FAIL] Manifest contains no contracts map: {manifest_path}", file=sys.stderr)
        return 1

    checked = 0
    passed = 0
    failed = 0

    ordered_names: list[str] = []
    for phase in manifest.get("canonicalOrder", []):
        for name in phase.get("contracts", []):
            if name in contracts and name not in ordered_names:
                ordered_names.append(name)
    for name in contracts:
        if name not in ordered_names:
            ordered_names.append(name)

    for name in ordered_names:
        if target_contract and name != target_contract:
            continue
        entry = contracts[name]
        wasm_hash = entry.get("wasmHash")
        if not wasm_hash:
            print(f"[FAIL] Manifest entry {name} is missing wasmHash", file=sys.stderr)
            failed += 1
            if fail_fast:
                return 1
            continue

        checked += 1
        deploy_mode = entry.get("deployMode", "singleton")
        contract_id = entry.get("contractId")
        wasm_file = (wasm_dir / f"{name}.wasm") if wasm_dir is not None else None

        try:
            if deploy_mode == "singleton":
                if not contract_id:
                    print(f"[FAIL] Singleton {name} is missing contractId in manifest", file=sys.stderr)
                    rc = 1
                else:
                    rc = verify_instance_onchain(
                        rpc_url=rpc_url,
                        contract_id=contract_id,
                        expected_wasm_hash=wasm_hash,
                        wasm_file=wasm_file,
                        allow_missing=False,
                        quiet=False,
                    )
            else:
                rc = verify_wasm_onchain(
                    rpc_url=rpc_url,
                    wasm_hash=wasm_hash,
                    wasm_file=wasm_file,
                    allow_missing=False,
                    quiet=False,
                )
        except Exception as exc:
            print(f"[FAIL] {name}: RPC verification error: {exc}", file=sys.stderr)
            rc = 1

        if rc == 0:
            passed += 1
        else:
            failed += 1
            if fail_fast:
                print(
                    f"[FAIL] Aborting immediately on divergence at contract '{name}'.",
                    file=sys.stderr,
                )
                return 1

    if checked == 0:
        print("[FAIL] No matching contracts found in manifest to verify", file=sys.stderr)
        return 1

    print(f"On-chain RPC verification summary: {passed}/{checked} passed, {failed} failed")
    return 0 if failed == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Verify Soroban contract instances and WASM bytecode against live RPC"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_wasm = sub.add_parser("check-wasm", help="Verify ContractCode entry by WASM SHA-256 hash")
    p_wasm.add_argument("--rpc-url", required=True)
    p_wasm.add_argument("--wasm-hash", required=True)
    p_wasm.add_argument("--wasm-file", type=Path, default=None)
    p_wasm.add_argument("--allow-missing", action="store_true")
    p_wasm.add_argument("--quiet", action="store_true")

    p_inst = sub.add_parser("check-instance", help="Verify ContractInstance + ContractCode on-chain")
    p_inst.add_argument("--rpc-url", required=True)
    p_inst.add_argument("--contract-id", required=True)
    p_inst.add_argument("--expected-wasm-hash", required=True)
    p_inst.add_argument("--wasm-file", type=Path, default=None)
    p_inst.add_argument("--allow-missing", action="store_true")
    p_inst.add_argument("--quiet", action="store_true")

    p_manifest = sub.add_parser(
        "verify-manifest", help="Verify all contracts in deployments/testnet-manifest.json"
    )
    p_manifest.add_argument("--rpc-url", required=True)
    p_manifest.add_argument("--manifest", type=Path, required=True)
    p_manifest.add_argument("--wasm-dir", type=Path, default=None)
    p_manifest.add_argument("--contract", default=None)
    p_manifest.add_argument("--no-fail-fast", action="store_true")
    p_manifest.add_argument("--fail-fast", action="store_true")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        if args.command == "check-wasm":
            return verify_wasm_onchain(
                rpc_url=args.rpc_url,
                wasm_hash=args.wasm_hash,
                wasm_file=args.wasm_file,
                allow_missing=args.allow_missing,
                quiet=args.quiet,
            )
        if args.command == "check-instance":
            return verify_instance_onchain(
                rpc_url=args.rpc_url,
                contract_id=args.contract_id,
                expected_wasm_hash=args.expected_wasm_hash,
                wasm_file=args.wasm_file,
                allow_missing=args.allow_missing,
                quiet=args.quiet,
            )
        if args.command == "verify-manifest":
            fail_fast = not args.no_fail_fast
            if args.fail_fast:
                fail_fast = True
            return verify_manifest_onchain(
                rpc_url=args.rpc_url,
                manifest_path=args.manifest,
                wasm_dir=args.wasm_dir,
                target_contract=args.contract,
                fail_fast=fail_fast,
            )
    except Exception as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        return 1

    return 1


if __name__ == "__main__":
    sys.exit(main())
