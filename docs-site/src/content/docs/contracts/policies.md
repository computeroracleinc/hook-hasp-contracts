---
title: Policies
description: Spending-limit and access-control policy contracts.
---

Policies are optional modules that enforce constraints on operations before
execution. They are registered per smart account at deployment or via an
upgrade.

| Policy | Description |
|---|---|
| **SpendingLimit** | Caps token outflows per ledger window |
| **Timelock** | Delays execution until a minimum ledger timestamp |
| **Allowlist** | Restricts target contracts to a pre-approved set |
| **RateLimit** | Caps the number of operations per time window |
