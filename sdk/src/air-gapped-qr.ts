/**
 * Air-gapped QR signing codec for Latch / Hook-Hasp.
 *
 * Serialises unsigned auth payloads into compact QR-ready strings and
 * reassembles multi-part (animated) payloads scanned back from an air-gapped
 * device. No native crypto is performed here; see `qr-signature-verifier.ts`
 * for client-side signature verification after import.
 *
 * Wire format
 * -----------
 * Single-frame  (≤ 600 bytes of JSON):  base64url-encoded JSON
 * Multi-frame   (> 600 bytes):          each frame is a string of the form
 *   "HASP:v1:<totalFrames>:<frameIndex>:<base64url-chunk>"
 * where frameIndex is 0-based and totalFrames ≥ 2.
 *
 * The JSON payload schema matches `AirGappedAuthPayload`.
 *
 * Signed-credential import wire format
 * -------------------------------------
 * JSON object matching `SignedCredentialPacket`.
 */

/** Maximum byte length of the JSON payload before splitting into frames. */
export const SINGLE_FRAME_BYTE_LIMIT = 600;

/** Prefix that identifies every Latch multi-part QR frame. */
export const MULTIPART_PREFIX = "HASP:v1";

/**
 * Unsigned auth payload serialised into a QR code for air-gapped signing.
 *
 * Fields
 * ------
 * - `networkPassphraseHash`: SHA-256 hex digest of the Stellar network passphrase
 *   (32 bytes / 64 hex chars). The signer device uses this to guard against
 *   cross-network replay.
 * - `accountId`: Stellar account (G…) that owns the smart-account contract.
 * - `authHashHex`: 32-byte hex-encoded Soroban authorisation payload hash.
 * - `summaryMetadata`: Human-readable summary shown on the signer's display.
 * - `expirationLedger`: Ledger sequence number after which the credential
 *   must be rejected. Air-gapped mode uses an extended window; callers should
 *   pass a value at least 300 ledgers (~25 min) beyond the current ledger.
 * - `signerKeyType`: Which key algorithm the recipient device holds.
 * - `signerPublicKeyHex`: Hex-encoded public key on the signer device.
 */
export interface AirGappedAuthPayload {
  networkPassphraseHash: string;
  accountId: string;
  authHashHex: string;
  summaryMetadata: string;
  expirationLedger: number;
  signerKeyType: "ed25519" | "p256" | "secp256k1";
  signerPublicKeyHex: string;
}

/**
 * Signed credential packet returned by the air-gapped device and imported
 * back into the dApp via camera scan, file upload, or paste.
 */
export interface SignedCredentialPacket {
  /** Echoed back from `AirGappedAuthPayload.authHashHex`. */
  authHashHex: string;
  /** Hex-encoded public key that produced the signature. */
  signerPublicKeyHex: string;
  /** Key algorithm, echoed from the payload. */
  signerKeyType: "ed25519" | "p256" | "secp256k1";
  /**
   * Hex-encoded raw signature bytes.
   * - Ed25519:   64 bytes
   * - P-256:     64 bytes  (`r || s`)
   * - secp256k1: 65 bytes  (`r || s || recovery_id`)
   */
  signatureHex: string;
  /** Echo of the expiration ledger so the importer can check it immediately. */
  expirationLedger: number;
}

// ---------------------------------------------------------------------------
// Encoding helpers
// ---------------------------------------------------------------------------

/** Encodes a Uint8Array as a URL-safe base64 string (no padding). */
export function toBase64Url(bytes: Uint8Array): string {
  const b64 = Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/** Decodes a URL-safe base64 string (with or without padding) to Uint8Array. */
export function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (padded.length % 4)) % 4;
  return new Uint8Array(Buffer.from(padded + "=".repeat(pad), "base64"));
}

// ---------------------------------------------------------------------------
// Payload serialisation / QR frame generation
// ---------------------------------------------------------------------------

/**
 * Serialises an `AirGappedAuthPayload` into one or more QR frame strings.
 *
 * Returns a single-element array when the JSON fits within
 * `SINGLE_FRAME_BYTE_LIMIT`; returns a multi-element array for animated QR.
 *
 * Each frame in the multi-part array is a self-describing string:
 * `HASP:v1:<totalFrames>:<frameIndex>:<base64url-chunk>`
 *
 * Each base64url chunk is an independently-encoded slice of the raw UTF-8
 * bytes. Reassembly decodes each chunk to raw bytes and concatenates them
 * before UTF-8 decoding the JSON.
 */
export function encodeAuthPayloadToQrFrames(payload: AirGappedAuthPayload): string[] {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);

  if (bytes.length <= SINGLE_FRAME_BYTE_LIMIT) {
    return [toBase64Url(bytes)];
  }

  // A multi-part frame header looks like: "HASP:v1:<total>:<index>:"
  // The longest realistic header (total < 1000, index < 1000) is 18 chars.
  // We reserve 20 chars of overhead to keep each complete frame within
  // SINGLE_FRAME_BYTE_LIMIT. The base64url encoding expands raw bytes by
  // a factor of ceil(n * 4/3), so the max raw bytes per chunk is:
  //   floor((SINGLE_FRAME_BYTE_LIMIT - 20) * 3 / 4)
  const maxBase64Chars = SINGLE_FRAME_BYTE_LIMIT - 20;
  const rawChunkSize = Math.floor((maxBase64Chars * 3) / 4);

  const rawChunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += rawChunkSize) {
    rawChunks.push(bytes.slice(offset, offset + rawChunkSize));
  }

  const total = rawChunks.length;
  return rawChunks.map((chunk, i) => `${MULTIPART_PREFIX}:${total}:${i}:${toBase64Url(chunk)}`);
}

// ---------------------------------------------------------------------------
// Multi-part reassembly
// ---------------------------------------------------------------------------

/** Internal structure representing a parsed multi-part frame. */
interface MultipartFrame {
  total: number;
  index: number;
  chunk: string;
}

/** Error thrown when reassembly detects an inconsistency across scanned frames. */
export class MultipartReassemblyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MultipartReassemblyError";
  }
}

/**
 * Parses a raw QR frame string.
 *
 * Returns `{ kind: "single", data }` for a single-frame payload or
 * `{ kind: "multi", frame }` for one part of an animated sequence.
 */
export function parseQrFrame(
  raw: string
): { kind: "single"; data: string } | { kind: "multi"; frame: MultipartFrame } {
  if (raw.startsWith(MULTIPART_PREFIX + ":")) {
    const parts = raw.split(":");
    // Format: HASP:v1:<total>:<index>:<chunk>  — 5 colon-delimited segments
    if (parts.length < 5) {
      throw new MultipartReassemblyError(`Malformed multi-part frame: "${raw}"`);
    }
    const total = Number(parts[2]);
    const index = Number(parts[3]);
    const chunk = parts.slice(4).join(":");
    if (!Number.isInteger(total) || total < 2) {
      throw new MultipartReassemblyError(`Invalid totalFrames=${total} in frame`);
    }
    if (!Number.isInteger(index) || index < 0 || index >= total) {
      throw new MultipartReassemblyError(
        `Invalid frameIndex=${index} for totalFrames=${total}`
      );
    }
    return { kind: "multi", frame: { total, index, chunk } };
  }
  return { kind: "single", data: raw };
}

/**
 * Accumulates scanned QR frames and returns the reassembled JSON string once
 * all frames have been collected.
 *
 * Usage: create one `MultipartAccumulator` per animated QR session and call
 * `add(rawFrame)` for each scanned frame until `isComplete()` is true, then
 * call `reassemble()`.
 */
export class MultipartAccumulator {
  private total: number | null = null;
  private readonly chunks = new Map<number, string>();

  /** Feeds a raw QR frame string into the accumulator. */
  add(rawFrame: string): void {
    const parsed = parseQrFrame(rawFrame);
    if (parsed.kind === "single") {
      throw new MultipartReassemblyError(
        "Single-frame payload passed to MultipartAccumulator"
      );
    }
    const { total, index, chunk } = parsed.frame;
    if (this.total !== null && this.total !== total) {
      throw new MultipartReassemblyError(
        `Inconsistent totalFrames: expected ${this.total}, got ${total}`
      );
    }
    this.total = total;
    this.chunks.set(index, chunk);
  }

  /** Returns true once all frames have been scanned. */
  isComplete(): boolean {
    return this.total !== null && this.chunks.size === this.total;
  }

  /** How many unique frames have been received so far. */
  receivedCount(): number {
    return this.chunks.size;
  }

  /** The expected total number of frames (null until the first frame arrives). */
  expectedTotal(): number | null {
    return this.total;
  }

  /**
   * Reassembles and decodes the full payload JSON string.
   *
   * Each chunk is an independently base64url-encoded slice of the raw UTF-8
   * bytes. Reassembly decodes every chunk to raw bytes, concatenates them,
   * and UTF-8 decodes the result back to JSON.
   *
   * @throws {MultipartReassemblyError} if not all frames have been collected.
   */
  reassemble(): string {
    if (!this.isComplete()) {
      throw new MultipartReassemblyError(
        `Cannot reassemble: received ${this.chunks.size}/${this.total ?? "?"} frames`
      );
    }
    const decodedChunks = Array.from({ length: this.total! }, (_, i) => {
      const chunk = this.chunks.get(i);
      if (chunk === undefined) {
        throw new MultipartReassemblyError(`Missing frame at index ${i}`);
      }
      return fromBase64Url(chunk);
    });

    // Concatenate raw byte arrays.
    const totalLength = decodedChunks.reduce((n, c) => n + c.length, 0);
    const combined = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of decodedChunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    return new TextDecoder().decode(combined);
  }
}

// ---------------------------------------------------------------------------
// Payload decoding from QR scan result
// ---------------------------------------------------------------------------

/** Error thrown when a scanned / imported payload fails validation. */
export class PayloadDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayloadDecodeError";
  }
}

/**
 * Decodes and validates a single-frame QR scan result into an
 * `AirGappedAuthPayload`.
 *
 * @throws {PayloadDecodeError} on malformed base64url, invalid JSON, or
 *   missing required fields.
 */
export function decodeAuthPayloadFromQr(singleFrameData: string): AirGappedAuthPayload {
  let json: string;
  try {
    const bytes = fromBase64Url(singleFrameData);
    json = new TextDecoder().decode(bytes);
  } catch {
    throw new PayloadDecodeError("Failed to decode base64url frame data");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new PayloadDecodeError("Payload is not valid JSON");
  }

  return validateAuthPayload(parsed);
}

/** Decodes a reassembled JSON string (from `MultipartAccumulator.reassemble()`) */
export function decodeAuthPayloadFromJson(json: string): AirGappedAuthPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new PayloadDecodeError("Reassembled payload is not valid JSON");
  }
  return validateAuthPayload(parsed);
}

function validateAuthPayload(parsed: unknown): AirGappedAuthPayload {
  if (typeof parsed !== "object" || parsed === null) {
    throw new PayloadDecodeError("Payload must be a JSON object");
  }
  const p = parsed as Record<string, unknown>;

  const requiredStrings = [
    "networkPassphraseHash",
    "accountId",
    "authHashHex",
    "summaryMetadata",
    "signerPublicKeyHex",
    "signerKeyType",
  ] as const;
  for (const field of requiredStrings) {
    if (typeof p[field] !== "string") {
      throw new PayloadDecodeError(`Missing or non-string field: ${field}`);
    }
  }
  if (typeof p["expirationLedger"] !== "number") {
    throw new PayloadDecodeError("Missing or non-numeric field: expirationLedger");
  }
  const keyType = p["signerKeyType"] as string;
  if (keyType !== "ed25519" && keyType !== "p256" && keyType !== "secp256k1") {
    throw new PayloadDecodeError(`Unknown signerKeyType: ${keyType}`);
  }

  return p as unknown as AirGappedAuthPayload;
}

// ---------------------------------------------------------------------------
// Signed credential packet decoding
// ---------------------------------------------------------------------------

/**
 * Parses and validates a `SignedCredentialPacket` from raw JSON (pasted or
 * read from a file).
 *
 * @throws {PayloadDecodeError} on invalid JSON or missing fields.
 */
export function decodeSignedCredentialPacket(rawJson: string): SignedCredentialPacket {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new PayloadDecodeError("Signed credential is not valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new PayloadDecodeError("Signed credential must be a JSON object");
  }
  const p = parsed as Record<string, unknown>;

  for (const field of [
    "authHashHex",
    "signerPublicKeyHex",
    "signerKeyType",
    "signatureHex",
  ] as const) {
    if (typeof p[field] !== "string") {
      throw new PayloadDecodeError(`Missing or non-string field: ${field}`);
    }
  }
  if (typeof p["expirationLedger"] !== "number") {
    throw new PayloadDecodeError("Missing or non-numeric field: expirationLedger");
  }
  const keyType = p["signerKeyType"] as string;
  if (keyType !== "ed25519" && keyType !== "p256" && keyType !== "secp256k1") {
    throw new PayloadDecodeError(`Unknown signerKeyType: ${keyType}`);
  }

  return p as unknown as SignedCredentialPacket;
}

// ---------------------------------------------------------------------------
// Expiration ledger helpers
// ---------------------------------------------------------------------------

/**
 * Recommended additional ledgers to add to the expiration window when
 * air-gapped mode is selected (~25 minutes at ~5 s/ledger).
 */
export const AIR_GAPPED_EXPIRATION_EXTENSION_LEDGERS = 300;

/**
 * Returns the suggested `signatureExpirationLedger` for air-gapped signing.
 *
 * @param currentLedger  Current ledger sequence number from the network.
 * @param extraLedgers   Optional further extension (default: 300).
 */
export function airGappedExpirationLedger(
  currentLedger: number,
  extraLedgers = AIR_GAPPED_EXPIRATION_EXTENSION_LEDGERS
): number {
  return currentLedger + extraLedgers;
}

/**
 * Returns `true` when `currentLedger` is past `expirationLedger`.
 */
export function isExpired(expirationLedger: number, currentLedger: number): boolean {
  return currentLedger > expirationLedger;
}

/**
 * Returns the number of ledgers remaining before expiry.
 * Negative values mean the payload has already expired.
 */
export function ledgersUntilExpiry(
  expirationLedger: number,
  currentLedger: number
): number {
  return expirationLedger - currentLedger;
}
