---
title: Audit Scope
description: Scope and methodology for Hook-Hasp security audits.
---

> Full document: [`docs/AUDIT_SCOPE.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/AUDIT_SCOPE.md)

## In scope

- All Soroban contracts in `contracts/` and `fee-forwarder/`
- Verifier contracts in `latch-verifiers/`
- Off-chain relayer logic in `latch-relayer/src/`

## Out of scope

- Third-party Stellar/Soroban host functions
- Network-level consensus security
- Individual dApp integrations

## Methodology

Audits combine manual code review, fuzzing via `cargo-fuzz`, and differential
testing against the reference Solidity implementation where applicable. See
`docs/DIFFERENTIAL_TESTING.md` for details.
