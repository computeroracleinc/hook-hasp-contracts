---
title: Error Codes
description: Canonical error codes returned by Hook-Hasp contracts.
---

All Hook-Hasp contracts return structured error codes so dApps and relayers
can handle failures programmatically.

| Code | Constant | Contract | Description |
|---|---|---|---|
| 1 | `AuthFailed` | Latch | Verifier rejected the signature |
| 2 | `PolicyViolation` | Latch | A policy check blocked the operation |
| 3 | `NotOwner` | Latch / Factory | Caller is not the account owner |
| 10 | `InvalidFeeToken` | FeeForwarder | Token is not on the fee whitelist |
| 11 | `InsufficientFee` | FeeForwarder | Provided fee amount is below minimum |
| 12 | `CircuitOpen` | FeeForwarder | Circuit breaker is active |
| 20 | `Archived` | Any | Required contract state is archived (restore first) |
| 21 | `UpgradeDenied` | Any | Caller lacks `admin` role for upgrade |

For the full catalogue, see `docs/` in the repository root.
