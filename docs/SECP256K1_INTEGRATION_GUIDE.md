# secp256k1 & EVM Wallet Integration Guide

This guide explains how to integrate raw secp256k1 signers (and why EVM browser wallets like MetaMask require special handling) with `latch-verifiers/secp256k1-verifier`.

## 1. Overview & Contract Interface

`secp256k1-verifier` (`latch-verifiers/secp256k1-verifier/src/lib.rs`) is a stateless singleton Soroban contract implementing the OpenZeppelin `Verifier` trait:

```rust
fn verify(e: &Env, hash: Bytes, key_data: BytesN<65>, sig_data: BytesN<65>) -> bool
fn canonicalize_key(e: &Env, key_data: BytesN<65>) -> Bytes
fn batch_canonicalize_key(e: &Env, key_data: Vec<BytesN<65>>) -> Vec<Bytes>
```

- **Raw digest signing**: `hash` is the 32-byte Soroban authorization payload hash. The verifier passes it directly to `e.crypto_hazmat().secp256k1_recover(&hash_n, &signature, recovery_id)` **without** hashing it again.
- **Low-S enforcement**: The Soroban host requires canonical low-S signatures (`s <= N / 2`, where `N` is the secp256k1 curve order). High-S signatures are rejected with `Error(Crypto, InvalidInput)`.
- **Recovery ID**: Must be raw ECDSA `0` or `1`. Ethereum-style `v` values (`27` or `28`) are **rejected** with `Secp256k1VerifierError::InvalidRecoveryId` (`#4`).

### Verifier Error Codes

| Error | Code | Cause |
| --- | --- | --- |
| `InvalidHashLength` | `#1` | `hash` is not exactly 32 bytes |
| `InvalidKeyEncoding` | `#2` | `key_data[0]` is not `0x04` (must be 65-byte uncompressed SEC1) |
| `KeyMismatch` | `#3` | Recovered public key does not match `key_data` |
| `InvalidRecoveryId` | `#4` | `sig_data[64]` is not `0` or `1` (e.g. `27`/`28` was not normalized) |
| `Error(Crypto, InvalidInput)` | Host | Non-normalized high-S, invalid `r`/`s`, or point recovery failure |

---

## 2. Public Key Format (`key_data`)

`key_data` must be a **65-byte uncompressed SEC1** public key:

```text
0x04 || x[32] || y[32]
```

- Byte `0`: `0x04` (uncompressed point prefix)
- Bytes `1..33`: 32-byte big-endian X coordinate
- Bytes `33..65`: 32-byte big-endian Y coordinate

Compressed 33-byte keys (`0x02`/`0x03 || x[32]`) and 20-byte Ethereum addresses (`0x...`) are **not** accepted.

### Deriving the 65-Byte Uncompressed Key in TypeScript

Using `@noble/curves/secp256k1`:

```ts
import { secp256k1 } from "@noble/curves/secp256k1";

// From a 32-byte private key
export function getUncompressedPubkeyFromPriv(privKey: Uint8Array): Uint8Array {
  return secp256k1.getPublicKey(privKey, false); // false => 65-byte uncompressed (0x04 || x || y)
}

// From a 33-byte compressed SEC1 public key
export function decompressPubkey(compressedKey: Uint8Array): Uint8Array {
  if (compressedKey.length !== 33) {
    throw new Error(`Expected 33-byte compressed key, got ${compressedKey.length}`);
  }
  const point = secp256k1.ProjectivePoint.fromHex(compressedKey);
  return point.toRawBytes(false); // 65-byte uncompressed (0x04 || x || y)
}
```

---

## 3. Signature Format (`sig_data`) & Recovery ID Normalization

`sig_data` must be exactly **65 bytes**:

```text
r[32] || s[32] || recovery_id[1]
```

- `r`: 32-byte big-endian scalar
- `s`: 32-byte big-endian scalar, **low-S normalized** (`s <= N / 2`)
- `recovery_id`: 1 byte, strictly `0x00` or `0x01`

### Normalizing `v` from EVM Libraries

EVM libraries often return `v` as `27` or `28` (or `yParity` as `0` or `1`). Normalize before packing:

```ts
export function normalizeRecoveryId(v: number): 0 | 1 {
  if (v === 0 || v === 1) return v;
  if (v === 27 || v === 28) return (v - 27) as 0 | 1;
  throw new Error(`Invalid secp256k1 recovery ID: ${v}. Expected 0, 1, 27, or 28.`);
}
```

---

## 4. Off-Chain Signing Examples (TypeScript)

### Option A: `@noble/curves/secp256k1` (Recommended for Raw Keys)

`@noble/curves` signs raw 32-byte digests directly and enforces `lowS: true` by default.

```ts
import { secp256k1 } from "@noble/curves/secp256k1";

export function signAuthDigestNoble(
  digest32: Uint8Array,
  privKey32: Uint8Array
): Uint8Array {
  if (digest32.length !== 32) {
    throw new Error(`Expected 32-byte digest, got ${digest32.length}`);
  }

  // lowS: true is default in @noble/curves, ensuring s <= N / 2
  const sig = secp256k1.sign(digest32, privKey32, { lowS: true });
  const compact = sig.toCompactRawBytes(); // 64 bytes: r[32] || s[32]
  const recoveryId = normalizeRecoveryId(sig.recovery);

  const sigData = new Uint8Array(65);
  sigData.set(compact, 0);
  sigData[64] = recoveryId;
  return sigData;
}
```

### Option B: `ethers` (v6)

Use `SigningKey.sign(digest32)` (which signs a raw 32-byte digest without EIP-191 prefixing) and normalize `v`:

```ts
import { SigningKey, getBytes } from "ethers";

export function signAuthDigestEthers(
  digest32: Uint8Array,
  privKeyHex: string
): Uint8Array {
  if (digest32.length !== 32) {
    throw new Error(`Expected 32-byte digest, got ${digest32.length}`);
  }

  const signingKey = new SigningKey(privKeyHex);
  const sig = signingKey.sign(digest32); // ethers v6 produces canonical low-S

  const r = getBytes(sig.r);
  const s = getBytes(sig.s);
  const recoveryId = normalizeRecoveryId(sig.v); // 27/28 -> 0/1

  const sigData = new Uint8Array(65);
  sigData.set(r, 0);
  sigData.set(s, 32);
  sigData[64] = recoveryId;
  return sigData;
}
```

### Option C: `viem`

Use `sign` from `viem/accounts` on the raw 32-byte hash:

```ts
import { hexToBytes, toHex } from "viem";
import { sign } from "viem/accounts";

export async function signAuthDigestViem(
  digest32: Uint8Array,
  privKeyHex: `0x${string}`
): Promise<Uint8Array> {
  if (digest32.length !== 32) {
    throw new Error(`Expected 32-byte digest, got ${digest32.length}`);
  }

  const sig = await sign({
    hash: toHex(digest32),
    privateKey: privKeyHex,
  });

  const r = hexToBytes(sig.r);
  const s = hexToBytes(sig.s);
  const recoveryId = normalizeRecoveryId(sig.yParity ?? Number(sig.v));

  const sigData = new Uint8Array(65);
  sigData.set(r, 0);
  sigData.set(s, 32);
  sigData[64] = recoveryId;
  return sigData;
}
```

---

## 5. Why MetaMask `personal_sign` Does NOT Work Out-of-the-Box

> [!IMPORTANT]
> `secp256k1-verifier` is a **raw curve-level verifier**. It does **not** support `personal_sign`, EIP-191, or EIP-712 out-of-the-box.

When you call MetaMask's `personal_sign` (or `walletClient.signMessage` in `viem` / `signer.signMessage` in `ethers`), the wallet does **not** sign your 32-byte Soroban auth digest. Instead, it prepends the EIP-191 prefix and hashes the result with `keccak256`:

```text
keccak256("\x19Ethereum Signed Message:\n" + len(message) + message)
```

Because `secp256k1-verifier` calls `secp256k1_recover` on the **raw** 32-byte Soroban auth digest, any signature produced by `personal_sign` will recover a completely different public key and fail with `Secp256k1VerifierError::KeyMismatch` (`#3`).

### Raw Verifier vs. Wrapped Wallet-Popup Pattern

This is the same architectural boundary documented in [`demo/modified-ed25519-verifier-spec.md`](../demo/modified-ed25519-verifier-spec.md) for Phantom wallet:

| Pattern | Verifier | What is Signed | Use Case |
| --- | --- | --- | --- |
| **Raw curve verifier** | `secp256k1-verifier` | Raw 32-byte Soroban auth digest | Hardware keys, backend/session signers, custom clients with raw key access |
| **Wrapped wallet-popup verifier** | Custom EIP-191/EIP-712 verifier (not yet deployed) | `keccak256("\x19Ethereum Signed Message:\n...")` | Browser wallets (MetaMask, Rabby, Coinbase Wallet) that only expose `personal_sign` / `eth_signTypedData_v4` |

If you need MetaMask popup support, you must deploy a separate EIP-191/EIP-712-aware verifier contract that reconstructs the prefixed `keccak256` digest on-chain before calling `secp256k1_recover`, following the same pattern as `demo/modified-ed25519-verifier`.

---

## 6. Known-Answer Test Vectors

The following test vector matches `latch-verifiers/secp256k1-verifier/src/test.rs` (`test_signing_key()` and `TEST_PAYLOAD`):

- **Private Key (32 bytes)**:
  `0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20`
- **32-byte Auth Digest (`TEST_PAYLOAD`)**:
  `4bb7a8b99609b0b8b1d534694bb1f31f129138a2f2a11f8e8702eedbb792922e`
- **Expected 65-byte Uncompressed Public Key (`key_data`)**:
  First byte is `0x04`, followed by `X[32]` and `Y[32]` derived from the private key above.
- **Expected Signature (`sig_data`)**:
  `r[32] || s[32] || recovery_id[1]` with `s <= N / 2` and `recovery_id` in `{0, 1}`.
  - Passing `recovery_id = 27` or `28` panics with `Error(Contract, #4)` (`InvalidRecoveryId`).
  - Negating `s` to high-S (`N - s`) panics with `Error(Crypto, InvalidInput)`.
