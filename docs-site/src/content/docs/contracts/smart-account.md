---
title: Smart Account (Latch)
description: The user-owned modular smart account contract.
---

> Full specification and context rules: [`docs/CONTEXT_RULES_AT_CREATION.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/CONTEXT_RULES_AT_CREATION.md)

The Latch smart account is a verifier-agnostic Soroban contract that:

1. Authenticates operations via a pluggable **verifier** (WebAuthn, hardware wallet, multi-sig).
2. Enforces optional **spending policies** before execution.
3. Executes arbitrary target-contract calls on behalf of the owner.

## Verifier interface

Each verifier must implement the `IVerifier` trait, which exposes a single
`verify(payload, signature) -> bool` method. The smart account calls this
before executing any operation.

## Policy interface

Each policy must implement `IPolicy::check(op) -> Result<(), PolicyError>`.
Policies run after verification and before execution so they can inspect the
full operation context.
