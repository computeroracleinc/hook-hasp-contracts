# Latch Contracts — Bug Bounty Program Specification

**Status:** Draft / Ready for Mainnet Activation  
**Alignment:** [`docs/AUDIT_SCOPE.md`](AUDIT_SCOPE.md) & [`SECURITY.md`](../SECURITY.md)

## 1. Program Overview

This specification defines the Bug Bounty Program for Latch Contracts on Stellar Soroban, structured for launch alongside Mainnet deployment (e.g., via Immunefi or equivalent platform).

## 2. Rewards by Severity

Payouts are denominated in USDC (or equivalent XLM) and scaled by impact and likelihood:

| Severity | Smart Contracts | Off-Chain (`sdk/`, `client/`) |
|---|---|---|
| **Critical** | `$TBD (e.g., up to $50,000)` | `$TBD (e.g., up to $10,000)` |
| **High** | `$TBD (e.g., up to $15,000)` | `$TBD (e.g., up to $5,000)` |
| **Medium** | `$TBD (e.g., up to $5,000)` | `$TBD (e.g., up to $1,500)` |
| **Low** | `$TBD (e.g., up to $1,000)` | `$TBD (e.g., up to $500)` |

*Exact payout caps will be finalized prior to Mainnet launch.*

## 3. In-Scope Assets

All production crates listed in [`docs/AUDIT_SCOPE.md`](AUDIT_SCOPE.md) and `Cargo.toml` workspace members:

- **Core & Factory:** `latch-smart-account`, `account-factory/contracts/factory-contract`
- **Verifiers:** `ed25519-verifier`, `p256-verifier`, `secp256k1-verifier`, `webauthn-verifier`
- **Policies:** `threshold-policy`, `weighted-threshold-policy`, `session-policy`, `parameter-scoped-policy`, `spending-limit-policy`, `multi-token-spending-limit-policy`, `recipient-allowlist-policy`, `rate-limit-policy`, `composite-policy`
- **Relayer / Templates:** `fee-forwarder`, `templates/timelock-vault`, `templates/vesting-schedule`
- **Off-Chain:** `sdk/`, `client/`

## 4. Out-of-Scope

- `demo/` (`demo/modified-ed25519-verifier`, `demo/webauthn-passkey`)
- `account-factory/contracts/dummy-account`, `account-factory/contracts/dummy-singleton`
- Known and accepted risks documented in [`docs/AUDIT_SCOPE.md`](AUDIT_SCOPE.md)
- Findings without a reproducible PoC on a local Soroban test environment or Testnet

## 5. Safe Harbor

We will not pursue legal action against researchers who:

1. Act in good faith and avoid privacy violations, data destruction, or service disruption on live networks.
2. Test exclusively against local Soroban environments or Testnet (never Mainnet user accounts).
3. Report findings privately via `superfranky@3k1labs.com` or GitHub Private Vulnerability Reporting and allow up to `90 days` for remediation before public disclosure.
