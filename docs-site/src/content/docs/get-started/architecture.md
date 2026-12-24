---
title: Architecture
description: High-level overview of the Hook-Hasp system components and their interactions.
---

## System Diagram

```mermaid
graph TD
    User["User / dApp"] -->|"permit-signed op"| Relayer["Latch Relayer"]
    Relayer -->|"sponsored tx"| FeeForwarder["Fee Forwarder Contract"]
    FeeForwarder -->|"invoke"| SmartAccount["Smart Account (Latch)"]
    SmartAccount -->|"verify"| Verifier["Verifier Contract\n(WebAuthn / Hardware / Multi-sig)"]
    SmartAccount -->|"enforce"| Policy["Policy Contract\n(Spending Limits / Timelock)"]
    SmartAccount -->|"execute"| Target["Target Contract\n(DEX / DeFi / Transfer)"]
    FeeForwarder -->|"deduct fee"| FeeToken["SEP-41 Fee Token"]

    Indexer["Event Indexer"] -->|"stream events"| RPC["Soroban RPC"]
    Indexer -->|"write"| DB["PostgreSQL"]

    Keeper["TTL Keeper\n(keepalive_singletons.sh)"] -->|"extend TTL"| SmartAccount
    Keeper -->|"extend TTL"| FeeForwarder
```

## Components

| Component | Location | Role |
|---|---|---|
| Factory | `contracts/factory/` | Deploys smart accounts deterministically |
| Smart Account (Latch) | `contracts/latch/` | The user-owned account contract |
| Verifiers | `latch-verifiers/` | Pluggable auth modules (WebAuthn, hardware, etc.) |
| Policies | `contracts/policies/` | Spending limits, timelocks, allowlists |
| Fee Forwarder | `fee-forwarder/` | Sponsored transaction relay on-chain |
| TypeScript SDK | `sdk/` | Client library for dApp integration |
| Latch Relayer | `latch-relayer/` | Off-chain sponsored transaction submitter |
| Event Indexer | `event-indexer/` | Off-chain PostgreSQL event streamer |
| TTL Keeper | `scripts/keepalive_singletons.sh` | Keeps contract instances alive |
