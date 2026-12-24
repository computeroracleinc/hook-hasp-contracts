# WebAuthn RP challenge manager + credential directory (#258)
Single-use 32-byte challenges (5 min TTL, `ChallengeStore` port = Redis GETDEL), origin allowlist + rpIdHash check, CBOR/COSE parsing to the exact 65-byte SEC1 key (ES256 only), metadata sealed with AES-256-GCM (operator supplies a 32-byte key).
Not included: attestation statement signature verification (fmt `none` assumed), HTTP routes, Redis/PG adapters, real Chrome/Safari/YubiKey fixtures (tests use synthetic fixtures generated with node:crypto). Tests not run.
