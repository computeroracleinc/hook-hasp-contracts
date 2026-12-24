# Session Key Security Best Practices Guide

Session keys (`policies/session-policy`) allow gaming and DeFi dApps to sign transactions without repeated biometric or wallet prompts, delivering Web2-grade UX. However, overly broad session rules—such as granting `Default` context, excessive `valid_until` horizons, or pairing with unlimited token approvals—can lead to full account drain if a browser tab is compromised via XSS.

This guide defines least-privilege design patterns and anti-patterns for implementing Hook-Hasp session keys, aligned with [THREAT_MODEL.md](THREAT_MODEL.md).

---

## The 5 Golden Rules of Safe Session Keys

1. **Always scope to `ContextRuleType::CallContract(specific_dapp_contract)` — never `Default`.**
   - `session-policy` enforces this at install time and rejects any non-`CallContract` rule with `SessionError::OnlyCallContractAllowed` (`#2`).
   - Never attach a session signer to a `Default` or `CreateContract` context rule.

2. **Allowlist only the exact leaf functions required — never `upgrade`, `add_signer`, or `approve`.**
   - Gaming example: `["make_move", "claim_turn"]`
   - DeFi example: `["swap_exact_in", "add_liquidity"]`
   - Any call to an unlisted method fails with `SessionError::MethodNotAllowed` (`#4`).

3. **Always compose `session-policy` with `spending-limit-policy` and/or `rate-limit-policy` via `composite-policy` when funds are involved.**
   - `session-policy` restricts *which* contract and *which* functions can be called, not *how much* value can be moved.
   - Pair it with `spending-limit-policy` (or `multi-token-spending-limit-policy`) and `rate-limit-policy` inside `composite-policy` to bound maximum loss per session.

4. **Use short `valid_until` ledger horizons (hours, not months) and non-extractable WebCrypto P-256 keys.**
   - `create_session` rejects `valid_until` values exceeding `MAX_SESSION_DURATION` ledgers (`SessionError #6`).
   - Generate session keys with `crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"])` (`extractable: false`), store the `CryptoKeyPair` in `IndexedDB`, and pair it with `p256-verifier`.

5. **Surface prominent 1-click `revoke_session` controls and pre-validate calls via `simulateSessionPolicyCall`.**
   - Always run `simulateSessionPolicyCall` (or `simulateTransactionWithSessionPolicy`) from `sdk/src/session-simulator.ts` before prompting or submitting.
   - Provide an immediate UI button that calls `revoke_session(session_id, smart_account)` on `session-policy`.

---

## DO vs. DON'T

### 1. Browser Key Storage (WebCrypto P-256)

**DON'T** store raw private keys in `localStorage` or `sessionStorage`, or generate extractable keys:
```ts
// ❌ DON'T: Extractable key or localStorage secret can be exfiltrated via XSS
const keyPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true, // extractable!
  ["sign", "verify"]
);
const jwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
localStorage.setItem("session_key", JSON.stringify(jwk));
```

**DO** generate non-extractable P-256 keys and persist the `CryptoKey` handle in `IndexedDB`:
```ts
// ✅ DO: Non-extractable P-256 key paired with p256-verifier
const keyPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  false, // extractable: false — private key material cannot be read by JS
  ["sign", "verify"]
);
// Store `keyPair` directly in IndexedDB (structured-cloneable without exporting)
```

### 2. Encoding & Installing Session Parameters

**DON'T** allowlist administrative or token-approval functions:
```ts
// ❌ DON'T: Over-privileged allowlist
import { encodeSessionPolicyParams } from "../sdk/src/policies";

const badParams = encodeSessionPolicyParams(["approve", "transfer", "upgrade"]);
```

**DO** allowlist only the exact leaf functions needed by the dApp:
```ts
// ✅ DO: Least-privilege leaf allowlist
import { encodeSessionPolicyParams, SessionPolicyClient } from "../sdk/src/policies";

const gameParams = encodeSessionPolicyParams(["make_move", "end_turn"]);
const client = new SessionPolicyClient(
  SESSION_POLICY_CONTRACT_ID,
  RPC_URL,
  NETWORK_PASSPHRASE
);

const allowed = await client.getAllowedFns(
  SOURCE_PUBLIC_KEY,
  CONTEXT_RULE_ID,
  SMART_ACCOUNT_ADDRESS
);
```

### 3. Pre-Validating Calls Before Submission

**DO** pre-validate every session call locally with `simulateSessionPolicyCall` (and optionally against RPC with `simulateTransactionWithSessionPolicy`):
```ts
import {
  simulateSessionPolicyCall,
  simulateTransactionWithSessionPolicy,
} from "../sdk/src/session-simulator";

const result = simulateSessionPolicyCall(installedRules, {
  contextRuleType: "CallContract",
  targetContract: GAME_CONTRACT_ID,
  fnName: "make_move",
  currentLedger: latestLedger,
});

if (!result.allowed) {
  throw new Error(`Session call blocked: ${result.reason}`);
}

// Optional: combine local rule check with Soroban RPC simulation
const rpcResult = await simulateTransactionWithSessionPolicy(
  client.server,
  builtTx,
  installedRules,
  {
    contextRuleType: "CallContract",
    targetContract: GAME_CONTRACT_ID,
    fnName: "make_move",
    currentLedger: latestLedger,
  }
);
```

---

## Threat Scenarios & Mitigations

| Threat Scenario | Attack Vector | Mitigation in Hook-Hasp |
|---|---|---|
| **XSS Key Theft** | Malicious script in a compromised tab reads `localStorage` or calls `exportKey` to steal the session key. | Use `extractable: false` WebCrypto P-256 keys in `IndexedDB` + `p256-verifier`. Even if XSS signs within the tab, `CallContract` + leaf allowlist + `spending-limit-policy` cap the blast radius. |
| **Session Replay** | Attacker replays a signed authorization or uses a leaked session after the user logs out. | Short `valid_until` ledger horizons + 1-click `revoke_session(session_id, smart_account)` which flips the on-chain revocation bitmap so subsequent calls fail immediately with `SessionRevoked` (`#7`). |
| **Expired-Session Archival Lockup** | Expired session entries accumulate in persistent storage and hit Soroban state archival / TTL limits. | Call `prune_expired_sessions(context_rules, smart_account)` or `reclaim_storage(context_rule, smart_account)` to clean up expired session state. |

---

## Error Codes & Instant Revocation Reference

From `policies/session-policy/src/lib.rs` and `policies/session-policy/src/allowlist.rs`:

- `SmartAccountNotInstalled` (`#1`): Policy is not installed for the smart account and context rule.
- `OnlyCallContractAllowed` (`#2`): Attempted to install on a non-`CallContract` context rule.
- `InvalidAllowedFns` (`#3`): `allowed_fns` is empty or exceeds `MAX_ALLOWED_FNS`.
- `MethodNotAllowed` (`#4`): Invoked function is not in `allowed_fns`, or context is not `Context::Contract`.
- `AlreadyInstalled` (`#5`): Policy already installed for this smart account and context rule.
- `SessionDurationExceeded` (`#6`): `valid_until` exceeds `MAX_SESSION_DURATION` ledgers.
- `SessionRevoked` (`#7`): Session ID was revoked via `revoke_session(session_id, smart_account)`.

To revoke a session immediately, the smart account owner invokes `revoke_session(session_id, smart_account)`. Clients can check revocation status via `is_revoked(session_id, smart_account)` and preflight-check allowlists via `check_policy(context_rule_id, smart_account, fn_name)`.
