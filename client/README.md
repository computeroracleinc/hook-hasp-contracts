# @hook-hasp/client

Client-side TypeScript library for hook-hasp contract error handling.

## Modules

| Module | Purpose |
|---|---|
| `error-parser` | Parses raw `HostError: Error(Contract, #N)` strings into structured diagnostics |
| `diagnostics` | Builds and sanitises diagnostic payloads safe for clipboard / issue trackers |
| `useContractErrorHandler` | Framework-agnostic error handler with deduplication, wrappable as a React hook |

## Error domains

| Domain | Code range | Contract |
|---|---|---|
| SmartAccount | 3001–3012 | stellar-accounts upstream |
| LatchSmartAccount | 4000–4001 | latch-smart-account |
| FeeAbstraction | 5001–5003 | fee-forwarder |
| TimelockVault | 6001–6002 | templates/timelock-vault |
| VestingSchedule | 7001–7005 | templates/vesting-schedule |
| ContractLocal | 1–12 | session-policy, spending-limit-policy, etc. |
