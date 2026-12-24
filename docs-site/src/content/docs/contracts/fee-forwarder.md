---
title: Fee Forwarder
description: On-chain gasless transaction relay contract.
---

> Source: `fee-forwarder/src/lib.rs`  
> Operator guide: [Operator Runbook](/operations/runbook/)

The Fee Forwarder accepts permit-signed operations and pays Soroban fees from
a treasury, enabling gasless dApp UX. It enforces three privilege roles:
`admin`, `manager`, and `executor`.

## Role summary

| Role | Key capabilities |
|---|---|
| **admin** | Upgrade WASM, replace manager, emergency pause |
| **manager** | Add/remove executors, enable/disable fee tokens, `sweep_tokens` |
| **executor** | Submit individual sponsored transactions |

## Circuit breaker

After `CIRCUIT_BREAKER_MAX_FAILURES` consecutive submission failures, the
relayer stops accepting new transactions and raises `CircuitBreakerTripped`.
See the [runbook](/operations/runbook/#71-circuitbreakertripped) for triage steps.
