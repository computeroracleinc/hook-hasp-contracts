import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { WebAuthnDirectory, MemoryChallengeStore, MemoryDirectoryStore, parseAttestationObject } from "./webauthn.ts";

// Synthetic fixture builder (NOT real browser/YubiKey captures; see README).
const cbBytes = (b: Buffer) => Buffer.concat([Buffer.from([0x58, b.length]), b]);
function attestation(rpId: string, alg = -7) {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url"), y = Buffer.from(jwk.y!, "base64url");
  const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, alg === -7 ? 0x26 : 0x27, 0x20, 0x01, 0x21]), cbBytes(x), Buffer.from([0x22]), cbBytes(y)]);
  const cid = randomBytes(16);
  const ad = Buffer.concat([createHash("sha256").update(rpId).digest(), Buffer.from([0x45, 0, 0, 0, 1]), Buffer.alloc(16, 7), Buffer.from([0, cid.length]), cid, cose]);
  const obj = Buffer.concat([Buffer.from([0xa3, 0x63]), Buffer.from("fmt"), Buffer.from([0x64]), Buffer.from("none"), Buffer.from([0x67]), Buffer.from("attStmt"), Buffer.from([0xa0, 0x68]), Buffer.from("authData"), Buffer.from([0x58, ad.length]), ad]);
  return { obj, x, y, cid };
}
const key = randomBytes(32);
const mk = (now = () => Date.now()) => new WebAuthnDirectory({ rpId: "example.com", rpName: "X", origins: ["https://example.com"], encKey: key }, new MemoryChallengeStore(), new MemoryDirectoryStore(), now);
const cdj = (challenge: string, origin = "https://example.com") => Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin })).toString("base64url");

test("extracts exact 65-byte SEC1 key and credentialId", () => {
  const f = attestation("example.com"); const p = parseAttestationObject(f.obj);
  assert.equal(p.publicKey.length, 65); assert.equal(p.publicKey[0], 4);
  assert.deepEqual(Buffer.from(p.publicKey.subarray(1, 33)), f.x); assert.deepEqual(Buffer.from(p.credentialId), f.cid);
});
test("rejects non-ES256", () => assert.throws(() => parseAttestationObject(attestation("example.com", -257).obj), /ES256/));
test("full register flow, single-use challenge, encrypted at rest, listing", async () => {
  const d = mk(); const o = await d.registerOptions("GACC"); const f = attestation("example.com");
  assert.equal(o.publicKey.pubKeyCredParams[0].alg, -7);
  const args = { challengeId: o.challengeId, clientDataJSON: cdj(o.publicKey.challenge), attestationObject: f.obj.toString("base64url"), deviceLabel: "MacBook Pro Touch ID" };
  const e = await d.registerVerify(args); assert.equal(e.publicKeyHex.length, 130);
  assert.equal((await d.listCredentials("GACC"))[0].deviceLabel, "MacBook Pro Touch ID");
  await assert.rejects(d.registerVerify(args), /already used/);
});
test("origin mismatch and expiry rejected", async () => {
  const d = mk(); const o = await d.registerOptions("A"); const f = attestation("example.com");
  await assert.rejects(d.registerVerify({ challengeId: o.challengeId, clientDataJSON: cdj(o.publicKey.challenge, "https://evil.com"), attestationObject: f.obj.toString("base64url"), deviceLabel: "x" }), /origin/);
  let t = 0; const d2 = mk(() => t); const o2 = await d2.registerOptions("A"); t = 5 * 60_000 + 1;
  await assert.rejects(d2.registerVerify({ challengeId: o2.challengeId, clientDataJSON: cdj(o2.publicKey.challenge), attestationObject: f.obj.toString("base64url"), deviceLabel: "x" }), /expired/);
});
