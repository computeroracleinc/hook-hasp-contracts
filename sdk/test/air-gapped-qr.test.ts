/**
 * Unit tests: air-gapped QR codec, multi-part reassembly, and signature
 * verification for Ed25519, P-256 (secp256r1), and secp256k1.
 *
 * Tests do NOT require a Soroban network or any external service.
 * Run with: tsx --test test/air-gapped-qr.test.ts
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import crypto from "node:crypto";
import { webcrypto } from "node:crypto";

// Polyfill globalThis.crypto for Node ≥ 18 (already present) / 16.
if (!globalThis.crypto) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).crypto = webcrypto;
}

import {
  AIR_GAPPED_EXPIRATION_EXTENSION_LEDGERS,
  AirGappedAuthPayload,
  MultipartAccumulator,
  MultipartReassemblyError,
  PayloadDecodeError,
  SINGLE_FRAME_BYTE_LIMIT,
  airGappedExpirationLedger,
  decodeAuthPayloadFromJson,
  decodeAuthPayloadFromQr,
  decodeSignedCredentialPacket,
  encodeAuthPayloadToQrFrames,
  fromBase64Url,
  isExpired,
  ledgersUntilExpiry,
  toBase64Url,
} from "../src/air-gapped-qr.js";
import {
  SignatureVerificationError,
  verifySignedCredential,
} from "../src/qr-signature-verifier.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePayload(overrides: Partial<AirGappedAuthPayload> = {}): AirGappedAuthPayload {
  return {
    networkPassphraseHash: "a".repeat(64),
    accountId: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
    authHashHex: crypto.randomBytes(32).toString("hex"),
    summaryMetadata: "Transfer 100 XLM to treasury",
    expirationLedger: 50_000,
    signerKeyType: "ed25519",
    signerPublicKeyHex: "b".repeat(64),
    ...overrides,
  };
}

function longSummary(n: number): string {
  return "x".repeat(n);
}

// ---------------------------------------------------------------------------
// Base64url codec
// ---------------------------------------------------------------------------

describe("toBase64Url / fromBase64Url round-trip", () => {
  it("encodes and decodes random bytes", () => {
    for (let i = 0; i < 10; i++) {
      const original = crypto.randomBytes(32 + i * 7);
      const encoded = toBase64Url(original);
      const decoded = fromBase64Url(encoded);
      // Compare as hex strings to avoid Buffer vs Uint8Array type mismatch.
      assert.equal(
        Buffer.from(decoded).toString("hex"),
        Buffer.from(original).toString("hex")
      );
    }
  });

  it("produces URL-safe output (no +, /, or =)", () => {
    for (let i = 0; i < 50; i++) {
      const encoded = toBase64Url(crypto.randomBytes(16 + i));
      assert.doesNotMatch(encoded, /[+/=]/, `Encoded string contains non-URL-safe char: ${encoded}`);
    }
  });

  it("round-trips a known ASCII string", () => {
    const text = "Hello, Latch!";
    const bytes = new TextEncoder().encode(text);
    const encoded = toBase64Url(bytes);
    const decoded = new TextDecoder().decode(fromBase64Url(encoded));
    assert.equal(decoded, text);
  });
});

// ---------------------------------------------------------------------------
// Payload serialisation — single frame
// ---------------------------------------------------------------------------

describe("encodeAuthPayloadToQrFrames — single frame", () => {
  it("produces one frame for a small payload", () => {
    const payload = makePayload();
    const frames = encodeAuthPayloadToQrFrames(payload);
    assert.equal(frames.length, 1);
    assert.equal(typeof frames[0], "string");
  });

  it("frame does not start with the multi-part prefix", () => {
    const frames = encodeAuthPayloadToQrFrames(makePayload());
    assert.doesNotMatch(frames[0], /^HASP:v1/);
  });

  it("round-trips through decodeAuthPayloadFromQr", () => {
    const original = makePayload();
    const frames = encodeAuthPayloadToQrFrames(original);
    assert.equal(frames.length, 1);
    const decoded = decodeAuthPayloadFromQr(frames[0]);
    assert.deepEqual(decoded, original);
  });
});

// ---------------------------------------------------------------------------
// Payload serialisation — multi-part frames
// ---------------------------------------------------------------------------

describe("encodeAuthPayloadToQrFrames — multi-part", () => {
  it("produces multiple frames for a large payload", () => {
    // summaryMetadata longer than SINGLE_FRAME_BYTE_LIMIT guarantees splitting.
    const payload = makePayload({ summaryMetadata: longSummary(700) });
    const frames = encodeAuthPayloadToQrFrames(payload);
    assert.ok(frames.length >= 2, `Expected ≥ 2 frames, got ${frames.length}`);
  });

  it("every frame starts with HASP:v1", () => {
    const payload = makePayload({ summaryMetadata: longSummary(700) });
    const frames = encodeAuthPayloadToQrFrames(payload);
    for (const frame of frames) {
      assert.match(frame, /^HASP:v1:/);
    }
  });

  it("frame indices are consecutive starting at 0", () => {
    const payload = makePayload({ summaryMetadata: longSummary(700) });
    const frames = encodeAuthPayloadToQrFrames(payload);
    frames.forEach((frame, expected) => {
      const parts = frame.split(":");
      const index = Number(parts[3]);
      assert.equal(index, expected);
    });
  });

  it("all frames report the same totalFrames", () => {
    const payload = makePayload({ summaryMetadata: longSummary(700) });
    const frames = encodeAuthPayloadToQrFrames(payload);
    const totals = new Set(frames.map((f) => Number(f.split(":")[2])));
    assert.equal(totals.size, 1);
    assert.ok(totals.has(frames.length));
  });

  it("every individual frame fits within SINGLE_FRAME_BYTE_LIMIT", () => {
    const payload = makePayload({ summaryMetadata: longSummary(2000) });
    const frames = encodeAuthPayloadToQrFrames(payload);
    for (const frame of frames) {
      const byteLen = new TextEncoder().encode(frame).length;
      assert.ok(
        byteLen <= SINGLE_FRAME_BYTE_LIMIT,
        `Frame is ${byteLen} bytes, exceeds limit of ${SINGLE_FRAME_BYTE_LIMIT}`
      );
    }
  });
});

// ---------------------------------------------------------------------------
// MultipartAccumulator round-trip
// ---------------------------------------------------------------------------

describe("MultipartAccumulator", () => {
  it("reassembles a large payload", () => {
    const original = makePayload({ summaryMetadata: longSummary(700) });
    const frames = encodeAuthPayloadToQrFrames(original);
    assert.ok(frames.length >= 2);

    const acc = new MultipartAccumulator();
    for (const frame of frames) {
      acc.add(frame);
    }
    assert.ok(acc.isComplete());

    const json = acc.reassemble();
    const decoded = decodeAuthPayloadFromJson(json);
    assert.deepEqual(decoded, original);
  });

  it("tracks received / expected counts", () => {
    const frames = encodeAuthPayloadToQrFrames(
      makePayload({ summaryMetadata: longSummary(700) })
    );
    const acc = new MultipartAccumulator();

    assert.equal(acc.expectedTotal(), null);
    assert.equal(acc.receivedCount(), 0);

    acc.add(frames[0]);
    assert.equal(acc.expectedTotal(), frames.length);
    assert.equal(acc.receivedCount(), 1);
  });

  it("is not complete until all frames are received", () => {
    const frames = encodeAuthPayloadToQrFrames(
      makePayload({ summaryMetadata: longSummary(700) })
    );
    const acc = new MultipartAccumulator();
    for (let i = 0; i < frames.length - 1; i++) {
      acc.add(frames[i]);
      assert.equal(acc.isComplete(), false);
    }
    acc.add(frames[frames.length - 1]);
    assert.ok(acc.isComplete());
  });

  it("throws when totals disagree across frames", () => {
    // Build two separate multi-part payloads and mix their frames.
    const framesA = encodeAuthPayloadToQrFrames(
      makePayload({ summaryMetadata: longSummary(700) })
    );
    const framesB = encodeAuthPayloadToQrFrames(
      makePayload({ summaryMetadata: longSummary(1200) })
    );

    // Manually rewrite frame B[0] with a different totalFrames count
    // so it looks like it belongs to a different sequence.
    const partsA = framesA[0].split(":");
    const partsB = framesB[0].split(":");
    // If both have the same total, force a mismatch by patching.
    if (partsA[2] === partsB[2]) {
      // Patch partsB total to something different.
      partsB[2] = String(Number(partsB[2]) + 99);
    }
    const mixedFrame = partsB.join(":");

    const acc = new MultipartAccumulator();
    acc.add(framesA[0]);
    assert.throws(() => acc.add(mixedFrame), MultipartReassemblyError);
  });

  it("throws reassemble when incomplete", () => {
    const frames = encodeAuthPayloadToQrFrames(
      makePayload({ summaryMetadata: longSummary(700) })
    );
    const acc = new MultipartAccumulator();
    acc.add(frames[0]);
    assert.throws(() => acc.reassemble(), MultipartReassemblyError);
  });

  it("handles out-of-order frame delivery", () => {
    const original = makePayload({ summaryMetadata: longSummary(700) });
    const frames = encodeAuthPayloadToQrFrames(original);
    const acc = new MultipartAccumulator();

    // Add frames in reverse order.
    for (const frame of [...frames].reverse()) {
      acc.add(frame);
    }
    assert.ok(acc.isComplete());
    const decoded = decodeAuthPayloadFromJson(acc.reassemble());
    assert.deepEqual(decoded, original);
  });
});

// ---------------------------------------------------------------------------
// Payload decode error handling
// ---------------------------------------------------------------------------

describe("decodeAuthPayloadFromQr — error handling", () => {
  it("throws PayloadDecodeError on garbage input", () => {
    assert.throws(() => decodeAuthPayloadFromQr("not-valid-base64!!!"), PayloadDecodeError);
  });

  it("throws PayloadDecodeError on missing required fields", () => {
    const incomplete = { accountId: "G...", authHashHex: "abc" };
    const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(incomplete)));
    assert.throws(() => decodeAuthPayloadFromQr(encoded), PayloadDecodeError);
  });

  it("throws PayloadDecodeError on unknown signerKeyType", () => {
    const badPayload = { ...makePayload(), signerKeyType: "rsa" };
    const encoded = toBase64Url(
      new TextEncoder().encode(JSON.stringify(badPayload))
    );
    assert.throws(() => decodeAuthPayloadFromQr(encoded), PayloadDecodeError);
  });
});

// ---------------------------------------------------------------------------
// SignedCredentialPacket decoding
// ---------------------------------------------------------------------------

describe("decodeSignedCredentialPacket", () => {
  it("parses a valid packet", () => {
    const packet = {
      authHashHex: "aa".repeat(32),
      signerPublicKeyHex: "bb".repeat(32),
      signerKeyType: "ed25519",
      signatureHex: "cc".repeat(64),
      expirationLedger: 55000,
    };
    const result = decodeSignedCredentialPacket(JSON.stringify(packet));
    assert.deepEqual(result, packet);
  });

  it("throws on missing signatureHex", () => {
    const bad = {
      authHashHex: "aa".repeat(32),
      signerPublicKeyHex: "bb".repeat(32),
      signerKeyType: "ed25519",
      expirationLedger: 55000,
    };
    assert.throws(
      () => decodeSignedCredentialPacket(JSON.stringify(bad)),
      PayloadDecodeError
    );
  });

  it("throws on invalid JSON", () => {
    assert.throws(
      () => decodeSignedCredentialPacket("{bad json"),
      PayloadDecodeError
    );
  });
});

// ---------------------------------------------------------------------------
// Expiration helpers
// ---------------------------------------------------------------------------

describe("expiration helpers", () => {
  it("airGappedExpirationLedger adds the default extension", () => {
    const result = airGappedExpirationLedger(1000);
    assert.equal(result, 1000 + AIR_GAPPED_EXPIRATION_EXTENSION_LEDGERS);
  });

  it("airGappedExpirationLedger respects custom extension", () => {
    assert.equal(airGappedExpirationLedger(1000, 600), 1600);
  });

  it("isExpired returns true when current > expiry", () => {
    assert.equal(isExpired(100, 101), true);
  });

  it("isExpired returns false when current ≤ expiry", () => {
    assert.equal(isExpired(100, 100), false);
    assert.equal(isExpired(100, 50), false);
  });

  it("ledgersUntilExpiry returns correct delta", () => {
    assert.equal(ledgersUntilExpiry(200, 150), 50);
    assert.equal(ledgersUntilExpiry(200, 200), 0);
    assert.equal(ledgersUntilExpiry(200, 210), -10);
  });
});

// ---------------------------------------------------------------------------
// Signature verification — Ed25519
// ---------------------------------------------------------------------------

describe("verifySignedCredential — Ed25519", () => {
  async function makeEd25519Fixture(): Promise<{
    publicKeyHex: string;
    signatureHex: string;
    authHashHex: string;
  }> {
    const subtle = globalThis.crypto.subtle;
    const kp = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const authHashBytes = crypto.randomBytes(32);
    const sigBytes = new Uint8Array(
      await subtle.sign({ name: "Ed25519" }, kp.privateKey, authHashBytes)
    );
    const pubKeyRaw = new Uint8Array(
      await subtle.exportKey("raw", kp.publicKey)
    );
    return {
      publicKeyHex: Buffer.from(pubKeyRaw).toString("hex"),
      signatureHex: Buffer.from(sigBytes).toString("hex"),
      authHashHex: authHashBytes.toString("hex"),
    };
  }

  it("accepts a valid Ed25519 signature", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeEd25519Fixture();
    const packet = {
      authHashHex,
      signerPublicKeyHex: publicKeyHex,
      signerKeyType: "ed25519" as const,
      signatureHex,
      expirationLedger: 99999,
    };
    const result = await verifySignedCredential(packet, authHashHex, 1000);
    assert.equal(result.authHashHex, authHashHex);
    assert.equal(result.signerKeyType, "ed25519");
  });

  it("rejects a tampered Ed25519 signature", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeEd25519Fixture();
    // Flip one byte in the signature.
    const tamperedSig = signatureHex.slice(0, -2) +
      ((parseInt(signatureHex.slice(-2), 16) ^ 0xff).toString(16).padStart(2, "0"));
    const packet = {
      authHashHex,
      signerPublicKeyHex: publicKeyHex,
      signerKeyType: "ed25519" as const,
      signatureHex: tamperedSig,
      expirationLedger: 99999,
    };
    await assert.rejects(
      () => verifySignedCredential(packet, authHashHex, 1000),
      SignatureVerificationError
    );
  });

  it("rejects a mismatched auth hash", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeEd25519Fixture();
    const differentHash = crypto.randomBytes(32).toString("hex");
    const packet = {
      authHashHex,
      signerPublicKeyHex: publicKeyHex,
      signerKeyType: "ed25519" as const,
      signatureHex,
      expirationLedger: 99999,
    };
    await assert.rejects(
      () => verifySignedCredential(packet, differentHash, 1000),
      SignatureVerificationError
    );
  });

  it("rejects an expired credential", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeEd25519Fixture();
    const packet = {
      authHashHex,
      signerPublicKeyHex: publicKeyHex,
      signerKeyType: "ed25519" as const,
      signatureHex,
      expirationLedger: 500,  // already expired
    };
    await assert.rejects(
      () => verifySignedCredential(packet, authHashHex, 1000),
      SignatureVerificationError
    );
  });
});

// ---------------------------------------------------------------------------
// Signature verification — P-256
// ---------------------------------------------------------------------------

describe("verifySignedCredential — P-256", () => {
  async function makeP256Fixture(): Promise<{
    publicKeyHex: string;
    signatureHex: string;
    authHashHex: string;
  }> {
    const subtle = globalThis.crypto.subtle;
    const kp = await subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    );
    const authHashBytes = crypto.randomBytes(32);

    // SubtleCrypto ECDSA sign with SHA-256 produces a compact IEEE P1363
    // signature (r || s, 64 bytes). The verifier passes this directly to
    // subtle.verify — no DER conversion needed.
    const sigBytes = new Uint8Array(
      await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, authHashBytes)
    );

    const pubKeyRaw = new Uint8Array(
      await subtle.exportKey("raw", kp.publicKey)
    );
    return {
      publicKeyHex: Buffer.from(pubKeyRaw).toString("hex"),
      signatureHex: Buffer.from(sigBytes).toString("hex"),
      authHashHex: authHashBytes.toString("hex"),
    };
  }


  it("accepts a valid P-256 signature", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeP256Fixture();
    const packet = {
      authHashHex,
      signerPublicKeyHex: publicKeyHex,
      signerKeyType: "p256" as const,
      signatureHex,
      expirationLedger: 99999,
    };
    const result = await verifySignedCredential(packet, authHashHex, 1000);
    assert.equal(result.signerKeyType, "p256");
  });

  it("rejects a P-256 signature over a different hash", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeP256Fixture();
    const packet = {
      authHashHex,
      signerPublicKeyHex: publicKeyHex,
      signerKeyType: "p256" as const,
      signatureHex,
      expirationLedger: 99999,
    };
    const differentHash = crypto.randomBytes(32).toString("hex");
    await assert.rejects(
      () => verifySignedCredential(packet, differentHash, 1000),
      SignatureVerificationError
    );
  });

  it("rejects P-256 with wrong key prefix", async () => {
    const { publicKeyHex, signatureHex, authHashHex } = await makeP256Fixture();
    // Replace 0x04 prefix with 0x03.
    const badKey = "03" + publicKeyHex.slice(2);
    const packet = {
      authHashHex,
      signerPublicKeyHex: badKey,
      signerKeyType: "p256" as const,
      signatureHex,
      expirationLedger: 99999,
    };
    await assert.rejects(
      () => verifySignedCredential(packet, authHashHex, 1000),
      SignatureVerificationError
    );
  });
});

// ---------------------------------------------------------------------------
// Signature verification — secp256k1 (key-length / encoding guards)
// ---------------------------------------------------------------------------

describe("verifySignedCredential — secp256k1 input validation", () => {
  it("rejects a secp256k1 packet with wrong key length", async () => {
    const authHashHex = crypto.randomBytes(32).toString("hex");
    const packet = {
      authHashHex,
      signerPublicKeyHex: "04" + "ab".repeat(31),   // 32 bytes total — too short
      signerKeyType: "secp256k1" as const,
      signatureHex: "aa".repeat(65),
      expirationLedger: 99999,
    };
    // The verifier should throw SignatureVerificationError (key length / encoding).
    // If @noble/secp256k1 is absent it will throw about the missing package, which
    // is also a SignatureVerificationError.
    await assert.rejects(
      () => verifySignedCredential(packet, authHashHex, 1000),
      SignatureVerificationError
    );
  });

  it("rejects secp256k1 with recovery_id = 2", async () => {
    const authHashHex = crypto.randomBytes(32).toString("hex");
    const sigHex = "aa".repeat(64) + "02"; // last byte is recovery_id=2
    const packet = {
      authHashHex,
      signerPublicKeyHex: "04" + "ab".repeat(64),  // 65 bytes
      signerKeyType: "secp256k1" as const,
      signatureHex: sigHex,
      expirationLedger: 99999,
    };
    await assert.rejects(
      () => verifySignedCredential(packet, authHashHex, 1000),
      SignatureVerificationError
    );
  });
});

// ---------------------------------------------------------------------------
// Full round-trip: encode → multi-part accumulate → decode → verify
// ---------------------------------------------------------------------------

describe("full air-gapped round-trip", () => {
  it("reassembles a large payload and validates against original fields", async () => {
    const authHash = crypto.randomBytes(32);
    const original = makePayload({
      authHashHex: authHash.toString("hex"),
      summaryMetadata: longSummary(800),
      expirationLedger: 100_000,
    });

    const frames = encodeAuthPayloadToQrFrames(original);
    assert.ok(frames.length >= 2, "Expected multi-frame output for 800-char summary");

    const acc = new MultipartAccumulator();
    for (const frame of frames) {
      acc.add(frame);
    }
    assert.ok(acc.isComplete());

    const decoded = decodeAuthPayloadFromJson(acc.reassemble());
    assert.equal(decoded.authHashHex, original.authHashHex);
    assert.equal(decoded.accountId, original.accountId);
    assert.equal(decoded.expirationLedger, original.expirationLedger);
    assert.equal(decoded.summaryMetadata, original.summaryMetadata);
  });
});
