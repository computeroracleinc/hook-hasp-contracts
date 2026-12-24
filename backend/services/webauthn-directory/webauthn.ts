// WebAuthn RP challenge manager + encrypted credential metadata directory (#258).
// Redis (challenges) and PostgreSQL (directory) are ports with in-memory adapters.
import { randomBytes, createCipheriv, createDecipheriv, timingSafeEqual } from "node:crypto";

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const CHALLENGE_TTL_MS = 5 * 60_000;

// ---- minimal CBOR decoder (definite lengths; ints, bytes, text, arrays, maps) ----
export function cborDecode(buf: Uint8Array, off = 0): { v: unknown; next: number } {
  const b = buf[off]; const mt = b >> 5; let ai = b & 31; let p = off + 1;
  if (ai === 31) throw new Error("indefinite CBOR not supported");
  if (ai === 24) { ai = buf[p++]; } else if (ai === 25) { ai = (buf[p] << 8) | buf[p + 1]; p += 2; }
  else if (ai === 26) { ai = Number(Buffer.from(buf.subarray(p, p + 4)).readUInt32BE()); p += 4; }
  else if (ai > 26) throw new Error("unsupported CBOR length");
  switch (mt) {
    case 0: return { v: ai, next: p };
    case 1: return { v: -1 - ai, next: p };
    case 2: return { v: buf.subarray(p, p + ai), next: p + ai };
    case 3: return { v: Buffer.from(buf.subarray(p, p + ai)).toString("utf8"), next: p + ai };
    case 4: { const a: unknown[] = []; for (let i = 0; i < ai; i++) { const r = cborDecode(buf, p); a.push(r.v); p = r.next; } return { v: a, next: p }; }
    case 5: { const m = new Map<unknown, unknown>(); for (let i = 0; i < ai; i++) { const k = cborDecode(buf, p); const v = cborDecode(buf, k.next); m.set(k.v, v.v); p = v.next; } return { v: m, next: p }; }
    default: throw new Error("unsupported CBOR type");
  }
}

export interface ParsedAttestation { credentialId: Uint8Array; publicKey: Uint8Array /* 65-byte SEC1 uncompressed */; aaguid: string; rpIdHash: Uint8Array }

/** Extract credentialId + exact 65-byte 0x04||X||Y key from an attestationObject; rejects non-ES256 (alg != -7), non-P-256. */
export function parseAttestationObject(att: Uint8Array): ParsedAttestation {
  const top = cborDecode(att).v as Map<unknown, unknown>;
  const ad = top.get("authData") as Uint8Array;
  if (!(ad instanceof Uint8Array) || ad.length < 55) throw new Error("authData too short");
  if (!(ad[32] & 0x40)) throw new Error("attested credential data flag (AT) not set");
  const aaguid = Buffer.from(ad.subarray(37, 53)).toString("hex");
  const idLen = (ad[53] << 8) | ad[54];
  const credentialId = ad.subarray(55, 55 + idLen);
  const cose = cborDecode(ad, 55 + idLen).v as Map<number, unknown>;
  if (cose.get(3) !== -7) throw new Error("alg must be ES256 (-7)");
  if (cose.get(1) !== 2 || cose.get(-1) !== 1) throw new Error("key must be EC2 P-256");
  const x = cose.get(-2) as Uint8Array, y = cose.get(-3) as Uint8Array;
  if (x?.length !== 32 || y?.length !== 32) throw new Error("bad P-256 coordinate length");
  const publicKey = new Uint8Array(65); publicKey[0] = 0x04; publicKey.set(x, 1); publicKey.set(y, 33);
  return { credentialId, publicKey, aaguid, rpIdHash: ad.subarray(0, 32) };
}

// ---- challenge manager ----
export interface ChallengeStore { put(id: string, v: { challenge: string; account: string; exp: number }): Promise<void>; take(id: string): Promise<{ challenge: string; account: string; exp: number } | undefined> }
export class MemoryChallengeStore implements ChallengeStore {
  m = new Map<string, { challenge: string; account: string; exp: number }>();
  async put(id: string, v: any) { this.m.set(id, v); }
  async take(id: string) { const v = this.m.get(id); this.m.delete(id); return v; } // atomic GETDEL in Redis
}

export interface DirectoryEntry { account: string; credentialId: string; publicKeyHex: string; aaguid: string; deviceLabel: string; transports: string[]; createdAt: number }
export interface DirectoryStore { put(account: string, credentialId: string, sealed: string): Promise<void>; list(account: string): Promise<string[]> }
export class MemoryDirectoryStore implements DirectoryStore {
  m = new Map<string, Map<string, string>>();
  async put(a: string, id: string, s: string) { (this.m.get(a) ?? this.m.set(a, new Map()).get(a)!).set(id, s); }
  async list(a: string) { return [...(this.m.get(a)?.values() ?? [])]; }
}

/** AES-256-GCM sealing of metadata. key must be 32 bytes supplied by the operator (KMS/secret store). */
export function seal(key: Buffer, plain: string): string {
  if (key.length !== 32) throw new Error("key must be 32 bytes");
  const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
export function open(key: Buffer, sealed: string): string {
  const b = Buffer.from(sealed, "base64"); const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

export interface RpConfig { rpId: string; rpName: string; origins: string[]; encKey: Buffer }

export class WebAuthnDirectory {
  constructor(private cfg: RpConfig, private ch: ChallengeStore, private dir: DirectoryStore, private now = () => Date.now()) {}

  async registerOptions(account: string) {
    const challenge = b64u(randomBytes(32)); const id = b64u(randomBytes(16));
    await this.ch.put(id, { challenge, account, exp: this.now() + CHALLENGE_TTL_MS });
    return { challengeId: id, publicKey: {
      challenge, rp: { id: this.cfg.rpId, name: this.cfg.rpName },
      user: { id: b64u(Buffer.from(account)), name: account, displayName: account },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      attestation: "none", timeout: 300_000,
    } };
  }

  async registerVerify(a: { challengeId: string; clientDataJSON: string /*b64url*/; attestationObject: string /*b64url*/; deviceLabel: string; transports?: string[] }): Promise<DirectoryEntry> {
    const rec = await this.ch.take(a.challengeId); // single-use: consumed even on failure
    if (!rec || rec.exp < this.now()) throw new Error("challenge missing, expired or already used");
    const cd = JSON.parse(Buffer.from(a.clientDataJSON, "base64url").toString("utf8"));
    if (cd.type !== "webauthn.create") throw new Error("wrong clientData type");
    if (!this.cfg.origins.includes(cd.origin)) throw new Error("origin not allowed");
    const got = Buffer.from(String(cd.challenge)), want = Buffer.from(rec.challenge);
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new Error("challenge mismatch");
    const p = parseAttestationObject(Buffer.from(a.attestationObject, "base64url"));
    const { createHash } = await import("node:crypto");
    if (!Buffer.from(p.rpIdHash).equals(createHash("sha256").update(this.cfg.rpId).digest())) throw new Error("rpIdHash mismatch");
    const entry: DirectoryEntry = { account: rec.account, credentialId: b64u(p.credentialId), publicKeyHex: Buffer.from(p.publicKey).toString("hex"),
      aaguid: p.aaguid, deviceLabel: a.deviceLabel.slice(0, 64), transports: a.transports ?? [], createdAt: this.now() };
    await this.dir.put(rec.account, entry.credentialId, seal(this.cfg.encKey, JSON.stringify(entry)));
    return entry;
  }

  async listCredentials(account: string): Promise<DirectoryEntry[]> {
    return (await this.dir.list(account)).map((s) => JSON.parse(open(this.cfg.encKey, s)) as DirectoryEntry);
  }
}
// Not implemented: attestation statement signature verification (fmt "none" assumed), HTTP routes, Redis/PG adapters.
