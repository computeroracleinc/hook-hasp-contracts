---
title: WebAuthn Integration
description: Integrate passkey / FIDO2 authentication with Hook-Hasp smart accounts.
---

The WebAuthn verifier accepts P-256 (secp256r1) signatures produced by
platform authenticators (Touch ID, Face ID, Windows Hello) or security keys
(YubiKey, etc.).

## Flow

```mermaid
sequenceDiagram
    participant User
    participant dApp
    participant Verifier as WebAuthn Verifier Contract

    User->>dApp: initiate operation
    dApp->>User: credential.get() challenge
    User->>dApp: signed assertion (P-256)
    dApp->>Verifier: verify(payload, assertion)
    Verifier-->>dApp: true / false
```

## Credential registration

Credentials are registered against the smart account at deployment time.
Rotation requires a verifier upgrade (admin operation).
