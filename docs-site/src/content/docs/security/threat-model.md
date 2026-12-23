---
title: Threat Model
description: Security threat model for the Hook-Hasp protocol.
---

> Full document: [`docs/THREAT_MODEL.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/THREAT_MODEL.md) (canonical source)

This page summarises the threat model. Read the full document for complete
attack trees, mitigations, and residual-risk assessments.

## Trust boundaries

```mermaid
graph LR
    subgraph "Trusted"
        SC["Smart Contracts\n(immutable on-chain logic)"]
        StellarConsensus["Stellar Consensus"]
    end
    subgraph "Semi-trusted"
        Relayer["Latch Relayer\n(executor key)"]
        Indexer["Event Indexer"]
    end
    subgraph "Untrusted"
        User["End User / dApp"]
        ExternalRPC["Third-party RPC node"]
    end

    User --> Relayer
    Relayer --> SC
    SC --> StellarConsensus
    Indexer --> ExternalRPC
```

## Key threats

| ID | Threat | Mitigation |
|---|---|---|
| DoS.1 | Executor key compromise | Circuit breaker + key rotation (see [Runbook](/operations/runbook/)) |
| DoS.2 | Contract TTL expiry | TTL Keeper + `ARCHIVE_RESTORATION.md` |
| Auth.1 | Signature replay | Nonce-based permit scheme |
| Auth.2 | Verifier bypass | Verifier upgrades restricted to admin |
