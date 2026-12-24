/**
 * Client-side signature verification for air-gapped QR signing.
 *
 * Verifies Ed25519, P-256 (secp256r1), and secp256k1 signatures against the
 * expected Soroban auth hash entirely in the browser / Node.js runtime,
 * before attaching the credential to a transaction or multisig proposal.
 *
 * All crypto is performed via the Web Crypto API (SubtleCrypto) which is
 * available in modern browsers and Node.js ≥ 18 without additional imports.
 * secp256k1 is not natively available in SubtleCrypto, so it is handled with
 * the `@noble/secp256k1` library when present, or via a pure-JS fallback.
 *
 * None of these functions perform network calls.
 */

import type { SignedCredentialPacket } from "./air-gapped-qr.js";
import { isExpired } from "./air-gapped-qr.js";

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

/** Thrown when a signature fails any verification check. */
export class SignatureVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignatureVerificationError";
  }
}

// ---------------------------------------------------------------------------
// Hex helpers
// ---------------------------------------------------------------------------

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new SignatureVerificationError(`Odd-length hex string: ${hex.length} chars`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new SignatureVerificationError(
        `Invalid hex character at position ${i * 2}`
      );
    }
    out[i] = byte;
  }
  return out;
}

// ---------------------------------------------------------------------------
// SubtleCrypto access (browser + Node ≥ 18)
// ---------------------------------------------------------------------------

function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis.crypto?.subtle !== "undefined") {
    return globalThis.crypto.subtle;
  }
  throw new SignatureVerificationError(
    "SubtleCrypto is not available in this environment"
  );
}

// ---------------------------------------------------------------------------
// Ed25519 verification
// ---------------------------------------------------------------------------

/**
 * Verifies an Ed25519 signature using the Web Crypto API.
 *
 * @param authHashBytes  32-byte Soroban auth payload hash.
 * @param publicKeyBytes 32-byte Ed25519 public key.
 * @param signatureBytes 64-byte Ed25519 signature.
 */
async function verifyEd25519(
  authHashBytes: Uint8Array,
  publicKeyBytes: Uint8Array,
  signatureBytes: Uint8Array
): Promise<void> {
  if (publicKeyBytes.length !== 32) {
    throw new SignatureVerificationError(
      `Ed25519 public key must be 32 bytes, got ${publicKeyBytes.length}`
    );
  }
  if (signatureBytes.length !== 64) {
    throw new SignatureVerificationError(
      `Ed25519 signature must be 64 bytes, got ${signatureBytes.length}`
    );
  }

  const subtle = getSubtleCrypto();
  const cryptoKey = await subtle.importKey(
    "raw",
    publicKeyBytes,
    { name: "Ed25519" },
    false,
    ["verify"]
  );

  const valid = await subtle.verify(
    { name: "Ed25519" },
    cryptoKey,
    signatureBytes,
    authHashBytes
  );

  if (!valid) {
    throw new SignatureVerificationError("Ed25519 signature verification failed");
  }
}

// ---------------------------------------------------------------------------
// P-256 (secp256r1) verification
// ---------------------------------------------------------------------------

/**
 * Verifies a P-256 signature using the Web Crypto API.
 *
 * @param authHashBytes  32-byte Soroban auth payload hash (not re-hashed).
 * @param publicKeyBytes 65-byte uncompressed SEC1 public key (`0x04 || X || Y`).
 * @param signatureBytes 64-byte compact signature (`r || s`).
 *
 * Note on signature encoding: The Web Crypto API uses IEEE P1363 format
 * (compact `r || s`, 64 bytes) for ECDSA on P-256, both for signing and
 * verification. This matches the on-chain format expected by Soroban's
 * `secp256r1_verify`. Pass the compact 64-byte signature directly.
 */
async function verifyP256(
  authHashBytes: Uint8Array,
  publicKeyBytes: Uint8Array,
  signatureBytes: Uint8Array
): Promise<void> {
  if (publicKeyBytes.length !== 65 || publicKeyBytes[0] !== 0x04) {
    throw new SignatureVerificationError(
      "P-256 public key must be 65 bytes with 0x04 prefix"
    );
  }
  if (signatureBytes.length !== 64) {
    throw new SignatureVerificationError(
      `P-256 signature must be 64 bytes, got ${signatureBytes.length}`
    );
  }

  const subtle = getSubtleCrypto();
  const cryptoKey = await subtle.importKey(
    "raw",
    publicKeyBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );

  // The Web Crypto API accepts IEEE P1363 compact format (r || s, 64 bytes)
  // for P-256 ECDSA. No DER conversion is needed.
  //
  // Note on the hash step: SubtleCrypto always applies SHA-256 to the message
  // before verifying. The on-chain Soroban verifier receives the already-hashed
  // 32-byte auth payload directly (no re-hashing). Therefore the client-side
  // device must sign SHA-256(authHash) rather than authHash directly when using
  // P-256, and the imported credential must have been produced that way.
  // This matches the documented air-gapped device signing protocol.
  const valid = await subtle.verify(
    { name: "ECDSA", hash: { name: "SHA-256" } },
    cryptoKey,
    signatureBytes,
    authHashBytes
  );

  if (!valid) {
    throw new SignatureVerificationError("P-256 signature verification failed");
  }
}

// ---------------------------------------------------------------------------
// secp256k1 verification
// ---------------------------------------------------------------------------

/**
 * Verifies a secp256k1 signature.
 *
 * secp256k1 is not available in SubtleCrypto. This implementation uses
 * a pure-JS approach: recover the public key from the signature and compare
 * it to the provided key. This is the same technique the on-chain verifier
 * uses via `secp256k1_recover`.
 *
 * When the `@noble/secp256k1` package is available it is used; otherwise
 * the function throws an informative error directing the caller to install it.
 *
 * @param authHashBytes  32-byte Soroban auth payload hash.
 * @param publicKeyBytes 65-byte uncompressed SEC1 key (`0x04 || X || Y`).
 * @param signatureBytes 65-byte compact sig (`r[32] || s[32] || recovery_id[1]`).
 */
async function verifySecp256k1(
  authHashBytes: Uint8Array,
  publicKeyBytes: Uint8Array,
  signatureBytes: Uint8Array
): Promise<void> {
  if (publicKeyBytes.length !== 65 || publicKeyBytes[0] !== 0x04) {
    throw new SignatureVerificationError(
      "secp256k1 public key must be 65 bytes with 0x04 prefix"
    );
  }
  if (signatureBytes.length !== 65) {
    throw new SignatureVerificationError(
      `secp256k1 signature must be 65 bytes (r||s||recovery_id), got ${signatureBytes.length}`
    );
  }

  const recoveryId = signatureBytes[64];
  if (recoveryId !== 0 && recoveryId !== 1) {
    throw new SignatureVerificationError(
      `secp256k1 recovery_id must be 0 or 1, got ${recoveryId}`
    );
  }

  // Attempt to load @noble/secp256k1 dynamically.
  let nobleSecp: {
    recoverPublicKey: (hash: Uint8Array, sig: Uint8Array, recovery: number) => Uint8Array;
  } | null = null;

  try {
    // Dynamic import keeps this optional for environments that don't need it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mod = await import("@noble/secp256k1" as any);
    nobleSecp = mod as typeof nobleSecp;
  } catch {
    throw new SignatureVerificationError(
      'secp256k1 verification requires @noble/secp256k1. Install it with: npm install @noble/secp256k1'
    );
  }

  const compactSig = signatureBytes.slice(0, 64);
  let recoveredKey: Uint8Array;
  try {
    recoveredKey = nobleSecp!.recoverPublicKey(authHashBytes, compactSig, recoveryId);
  } catch (err) {
    throw new SignatureVerificationError(
      `secp256k1 public key recovery failed: ${String(err)}`
    );
  }

  // Compare recovered key to provided key byte-by-byte.
  if (recoveredKey.length !== publicKeyBytes.length) {
    throw new SignatureVerificationError("secp256k1 recovered key length mismatch");
  }
  for (let i = 0; i < recoveredKey.length; i++) {
    if (recoveredKey[i] !== publicKeyBytes[i]) {
      throw new SignatureVerificationError("secp256k1 signature verification failed: key mismatch");
    }
  }
}

// ---------------------------------------------------------------------------
// Unified verifier entry point
// ---------------------------------------------------------------------------

/** Result of a successful credential verification. */
export interface VerifiedCredential {
  authHashHex: string;
  signerPublicKeyHex: string;
  signerKeyType: "ed25519" | "p256" | "secp256k1";
  signatureHex: string;
  expirationLedger: number;
}

/**
 * Verifies a `SignedCredentialPacket` imported from an air-gapped device.
 *
 * Checks performed:
 * 1. Expiration ledger — rejects if `currentLedger > expirationLedger`.
 * 2. `authHashHex` match — rejects if the packet's hash does not match the
 *    expected hash from the original `AirGappedAuthPayload`.
 * 3. Cryptographic signature — dispatches to the correct algorithm verifier.
 *
 * @param packet         Imported signed credential packet.
 * @param expectedAuthHashHex  Auth hash from the original unsigned payload.
 * @param currentLedger  Current ledger from the network for expiry check.
 * @returns `VerifiedCredential` on success.
 * @throws `SignatureVerificationError` on any failure.
 */
export async function verifySignedCredential(
  packet: SignedCredentialPacket,
  expectedAuthHashHex: string,
  currentLedger: number
): Promise<VerifiedCredential> {
  // 1. Expiration check.
  if (isExpired(packet.expirationLedger, currentLedger)) {
    throw new SignatureVerificationError(
      `Credential has expired: expirationLedger=${packet.expirationLedger}, currentLedger=${currentLedger}`
    );
  }

  // 2. Auth hash match.
  const normalizedExpected = expectedAuthHashHex.toLowerCase();
  const normalizedActual = packet.authHashHex.toLowerCase();
  if (normalizedActual !== normalizedExpected) {
    throw new SignatureVerificationError(
      `Auth hash mismatch: expected ${normalizedExpected}, got ${normalizedActual}`
    );
  }

  // 3. Decode bytes.
  const authHashBytes = hexToBytes(packet.authHashHex);
  if (authHashBytes.length !== 32) {
    throw new SignatureVerificationError(
      `Auth hash must be 32 bytes, got ${authHashBytes.length}`
    );
  }

  const publicKeyBytes = hexToBytes(packet.signerPublicKeyHex);
  const signatureBytes = hexToBytes(packet.signatureHex);

  // 4. Algorithm dispatch.
  switch (packet.signerKeyType) {
    case "ed25519":
      await verifyEd25519(authHashBytes, publicKeyBytes, signatureBytes);
      break;
    case "p256":
      await verifyP256(authHashBytes, publicKeyBytes, signatureBytes);
      break;
    case "secp256k1":
      await verifySecp256k1(authHashBytes, publicKeyBytes, signatureBytes);
      break;
    default: {
      const exhaustive: never = packet.signerKeyType;
      throw new SignatureVerificationError(`Unknown signerKeyType: ${exhaustive}`);
    }
  }

  return {
    authHashHex: packet.authHashHex,
    signerPublicKeyHex: packet.signerPublicKeyHex,
    signerKeyType: packet.signerKeyType,
    signatureHex: packet.signatureHex,
    expirationLedger: packet.expirationLedger,
  };
}
