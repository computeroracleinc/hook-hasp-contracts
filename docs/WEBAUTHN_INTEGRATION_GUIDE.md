# WebAuthn Passkey Integration Guide

This guide is the developer reference for connecting web apps, PWAs, and browser extensions to [`latch-verifiers/webauthn-verifier`](../latch-verifiers/webauthn-verifier/src/lib.rs).

---

## 1. End-to-End Flow

WebAuthn passkey integration has two ceremonies, demonstrated in [`demo/webauthn-passkey/popup.js`](../demo/webauthn-passkey/popup.js):

1. **Registration (`navigator.credentials.create`)**: Generates a hardware-backed secp256r1 (P-256, COSE alg `-7` / ES256) keypair and returns the public key + `credentialId`. You format these into `key_data` when registering the signer on a Latch smart account.
2. **Authentication (`navigator.credentials.get`)**: Signs the 32-byte Soroban auth payload hash (passed as `challenge`) and returns `authenticatorData`, `clientDataJSON`, and a DER-encoded ECDSA signature. You convert the signature to normalized low-S 64-byte `(r || s)` and XDR-encode `WebAuthnSigData` as `sig_data`.

---

## 2. Exact Byte Layouts (`webauthn-verifier`)

### `key_data: Bytes` (minimum 65 bytes)

```text
Offset   Length     Description
------   ------     -----------
0        1          0x04 (uncompressed SEC1 P-256 point prefix)
1        32         X coordinate (big-endian)
33       32         Y coordinate (big-endian)
65       N (opt.)   credential_id (client-side metadata, variable length)
```

- `webauthn-verifier` extracts `key_data[0..65]` as `BytesN<65>`. If `key_data.len() < 65`, `verify` panics with `WebAuthnVerifierError::InvalidKeyData` (`#2`) and `canonicalize_key` panics with `Error(Contract, #3119)`.
- `canonicalize_key` strips `credential_id` and returns `key_data[0..65]` so duplicate P-256 keys are detected regardless of `credential_id`.

### `sig_data: Bytes` (XDR-encoded `WebAuthnSigData`)

`sig_data` must be XDR-encoded from `stellar_accounts::verifiers::webauthn::WebAuthnSigData`:

```rust
pub struct WebAuthnSigData {
    pub signature: BytesN<64>,      // Normalized low-S P-256 signature (r || s, 32 bytes each)
    pub authenticator_data: Bytes,  // Raw authenticatorData (>= 37 bytes)
    pub client_data: Bytes,         // Raw clientDataJSON bytes (<= 1024 bytes)
}
```

If XDR decoding fails, `verify` panics with `WebAuthnVerifierError::InvalidSigDataEncoding` (`#1`).

### `authenticatorData` Layout (>= 37 bytes)

```text
Offset   Length   Description
------   ------   -----------
0        32       rpIdHash = SHA-256(rpId)
32       1        flags byte (bit 0: UP, bit 2: UV, bit 3: BE, bit 4: BS)
33       4        signCount (big-endian uint32)
37       var      attestedCredentialData / extensions (optional)
```

### Verification Rules Enforced On-Chain

Per [`latch-verifiers/webauthn-verifier-spec.md`](../latch-verifiers/webauthn-verifier-spec.md):

1. `client_data.len() <= 1024`.
2. `clientDataJSON` parses with `type == "webauthn.get"` (panics `#3113` if `"webauthn.create"` or other).
3. `clientDataJSON.challenge == base64url(auth_payload_hash)` (panics `#3114` on mismatch).
4. `authenticator_data.len() >= 37`.
5. **UP (bit 0, `0x01`)** must be `1` (panics `#3116` if unset).
6. **UV (bit 2, `0x04`)** must be `1` (always pass `userVerification: "required"`).
7. **BE (bit 3, `0x08`) / BS (bit 4, `0x10`)**: if `BS == 1`, `BE` must also be `1`.
8. Message verified: `SHA256(authenticator_data || SHA256(client_data))` against `pub_key` and `signature`.

---

## 3. Registration & COSE Public Key Extraction (TypeScript)

In `navigator.credentials.create`, request `alg: -7` (ES256 / P-256) and `userVerification: "required"`.

The browser provides the public key via `response.getPublicKey()` (SPKI DER format, 91 bytes for P-256, where the last 65 bytes are `0x04 || x || y`) or inside `response.attestationObject` (CBOR-encoded COSE key).

```typescript
export async function registerPasskey(rpName: string, userName: string) {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: rpName },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: userName,
        displayName: userName,
      },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }], // ES256 (P-256)
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
    },
  })) as PublicKeyCredential;

  const response = cred.response as AuthenticatorAttestationResponse;
  const pubKey65 = extractUncompressedP256FromSpki(response.getPublicKey()!);
  const credentialId = new Uint8Array(cred.rawId);

  // Concatenate 65-byte key + credentialId for webauthn-verifier key_data
  const keyData = new Uint8Array(65 + credentialId.length);
  keyData.set(pubKey65, 0);
  keyData.set(credentialId, 65);

  return { keyData, pubKey65, credentialId };
}

/**
 * Extracts the 65-byte uncompressed SEC1 P-256 key (0x04 || x || y)
 * from a 91-byte SubjectPublicKeyInfo (SPKI) DER buffer.
 */
export function extractUncompressedP256FromSpki(spkiBuffer: ArrayBuffer): Uint8Array {
  const spki = new Uint8Array(spkiBuffer);
  // P-256 SPKI is 26-byte header + 65-byte uncompressed point (0x04 || x || y)
  const pubKey = spki.slice(spki.length - 65);
  if (pubKey.length !== 65 || pubKey[0] !== 0x04) {
    throw new Error("Expected 65-byte uncompressed P-256 public key (0x04 || x || y)");
  }
  return pubKey;
}
```

> **Note:** If `getPublicKey()` is unavailable in an older WebView, decode `attestationObject` with a CBOR library, extract `authData` -> `attestedCredentialData` -> COSE key map, and concatenate `0x04 || coseMap.get(-2) || coseMap.get(-3)`.

---

## 4. Signing, DER-to-Raw Conversion & Low-S Normalization (TypeScript)

WebAuthn `response.signature` is ASN.1 DER-encoded (`0x30 <len> 0x02 <rLen> <r> 0x02 <sLen> <s>`). Soroban's `secp256r1_verify` requires a fixed 64-byte `(r || s)` with **low-S normalization** (`s <= n / 2`).

```typescript
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_HALF_N = P256_N >> 1n;

export function derToLowSRaw64(derBuffer: ArrayBuffer): Uint8Array {
  const der = new Uint8Array(derBuffer);
  if (der[0] !== 0x30) throw new Error("Invalid DER signature: missing SEQUENCE tag");

  let offset = 2;
  if (der[1] & 0x80) offset += der[1] & 0x7f; // skip long-form length if present

  if (der[offset] !== 0x02) throw new Error("Invalid DER signature: missing r INTEGER");
  const rLen = der[offset + 1];
  const rBytes = der.slice(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;

  if (der[offset] !== 0x02) throw new Error("Invalid DER signature: missing s INTEGER");
  const sLen = der[offset + 1];
  const sBytes = der.slice(offset + 2, offset + 2 + sLen);

  const r = to32Bytes(rBytes);
  let sBig = bytesToBigInt(sBytes);
  if (sBig > P256_HALF_N) {
    sBig = P256_N - sBig;
  }
  const s = bigIntTo32Bytes(sBig);

  const sig = new Uint8Array(64);
  sig.set(r, 0);
  sig.set(s, 32);
  return sig;
}

function to32Bytes(bytes: Uint8Array): Uint8Array {
  // Strip leading 0x00 sign-padding byte if present, then left-pad to 32 bytes
  const trimmed = bytes.length > 32 && bytes[0] === 0x00 ? bytes.slice(1) : bytes;
  if (trimmed.length > 32) throw new Error("Scalar exceeds 32 bytes");
  const out = new Uint8Array(32);
  out.set(trimmed, 32 - trimmed.length);
  return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  return BigInt("0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
}

function bigIntTo32Bytes(n: bigint): Uint8Array {
  const hex = n.toString(16).padStart(64, "0");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
```

---

## 5. RP ID, Origin, and Flag Checks

- **Why RP ID & Origin exist**: The browser binds every credential to an `rpId` (e.g. `app.example.com` or `example.com`) and embeds `origin` in `clientDataJSON` and `SHA256(rpId)` in `authenticatorData[0..32]`. `webauthn-verifier` intentionally omits `origin` and `rpIdHash` checks on-chain because the browser/authenticator already enforces them.
- **Localhost & Staging Pitfalls**:
  - `http://localhost` is a secure context, but `http://127.0.0.1` or `http://192.168.x.x` is **not**—WebAuthn throws `SecurityError`.
  - `rp.id` must be the exact domain or a registrable suffix of `window.location.hostname`. Setting `rp.id: "example.com"` on `staging.example.com` works, but setting `rp.id: "staging.example.com"` prevents credentials from working on `app.example.com`.
  - Chrome Extensions (`chrome-extension://<id>`) cannot share `rp.id` with an `https://` web origin.
- **UP / UV / BE / BS Flags**:
  - `UP` (User Present) and `UV` (User Verified) prove the user actively approved the transaction with biometric/PIN. If `userVerification` is `"discouraged"` or `"preferred"` and the authenticator skips PIN/biometric, `UV=0` and `webauthn-verifier` will reject the signature.
  - `BE` (Backup Eligibility) and `BS` (Backup State) consistency (`BS=1 => BE=1`) prevents malformed or spoofed synced-passkey flags.

---

## 6. Cross-Platform Compatibility Matrix

| Platform / Authenticator | Passkey Sync | `UV` Support | Notes |
| --- | --- | --- | --- |
| **iOS Safari (Face ID / Touch ID)** | iCloud Keychain | Always `1` | Requires user gesture (`click`) directly calling `navigator.credentials.*`. |
| **macOS Safari / Chrome (Touch ID)** | iCloud / Chrome Profile | Always `1` | `getPublicKey()` supported in modern Safari & Chrome. |
| **Android (Passkeys / GMS)** | Google Password Manager | Always `1` | Screen lock / biometric required when `userVerification: "required"`. |
| **Windows Hello** | Local TPM / Microsoft | Always `1` | May prompt for PIN if biometrics are unavailable. |
| **YubiKey (USB / NFC)** | Hardware-bound (`BE=0`) | Requires PIN/bio | Older FIDO2 keys without PIN set fail `userVerification: "required"`. |
| **Chrome Extension (MV3)** | Profile / OS | Always `1` | Origin is `chrome-extension://<id>`; see [`demo/webauthn-passkey/`](../demo/webauthn-passkey/README.md). |

---

## 7. Local Debugging with Chrome DevTools Virtual Authenticator

1. Open Chrome DevTools -> **More tools** -> **WebAuthn**.
2. Check **Enable virtual authenticator environment**.
3. Click **Add authenticator** with:
   - **Protocol**: `ctap2`
   - **Transport**: `internal` (simulates Touch ID / Face ID) or `usb`
   - **Supports resident keys**: checked
   - **Supports user verification**: checked
4. Ensure **User verified** is checked on the virtual authenticator so `UV=1` is set in `authenticatorData`.

---

## 8. Troubleshooting Top 6 WebAuthn Errors

| Error / Symptom | Root Cause | Fix |
| --- | --- | --- |
| `SecurityError: The operation is insecure` | Non-HTTPS origin (e.g. `http://192.168.1.5` or `http://127.0.0.1`). | Use `https://` or `http://localhost`. |
| `SecurityError: Relying Party ID is not a valid domain` | `rp.id` does not match or suffix-match `location.hostname`. | Omit `rp.id` (defaults to `location.hostname`) or use a valid registrable parent domain. |
| `NotAllowedError: The operation either timed out or was not allowed` | User cancelled, no user gesture, or `allowCredentials` ID mismatch. | Trigger `credentials.create/get` directly inside a `click` handler and verify `credentialId` bytes. |
| On-chain panic `Error(Contract, #3114)` | `clientDataJSON.challenge` != `base64url(auth_payload_hash)`. | Pass the exact 32-byte Soroban auth hash as `challenge` without extra hashing. |
| On-chain panic `Error(Contract, #3116)` or UV failure | `UP` or `UV` flag is `0` in `authenticatorData`. | Set `userVerification: "required"` in both `create` and `get`. |
| On-chain `secp256r1_verify` failure | Signature is still ASN.1 DER or has high-S (`s > n/2`). | Convert DER to 64-byte `(r \|\| s)` and apply low-S normalization (`n - s`). |
