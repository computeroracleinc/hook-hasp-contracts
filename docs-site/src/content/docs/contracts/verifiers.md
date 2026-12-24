---
title: Verifiers
description: Pluggable authentication modules for Hook-Hasp smart accounts.
---

> Source: `latch-verifiers/`

Verifiers are standalone contracts that implement the `IVerifier` interface.
The smart account calls the registered verifier for every operation.

| Verifier | Description |
|---|---|
| **WebAuthn** | Validates FIDO2 / passkey signatures using the P-256 curve |
| **Hardware Wallet** | Validates Ed25519 signatures from hardware wallet devices |
| **Multi-sig** | Requires M-of-N signatures from a registered key set |
| **Time-locked Key** | Accepts a key only after a specified ledger timestamp |
