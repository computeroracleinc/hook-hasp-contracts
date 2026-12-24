---
title: Templates
description: Pre-built smart account configuration templates.
---

> Source: `templates/`

Templates are reference deployments that combine a verifier and one or more
policies into a ready-to-use smart account configuration.

| Template | Verifier | Policy | Use case |
|---|---|---|---|
| `webauthn-basic` | WebAuthn | None | Simple passkey account |
| `timelock-vault` | Multi-sig | Timelock | DAO treasury with withdrawal delay |
| `spending-limit-dapp` | WebAuthn | SpendingLimit | Consumer dApp with daily cap |
