# Custom Policy Authoring Cookbook

This cookbook walks through designing, implementing, testing, benchmarking, and installing a custom Soroban authorization policy for `latch-smart-account` without modifying `latch-smart-account` or `account-factory`.

All code examples target `soroban-sdk = "26.1.0"` and `stellar-accounts = "=0.7.2"`.

---

## 1. The 7 Mandatory Security Invariants for Singleton Policies

Every policy in `policies/` is deployed as a **singleton** contract shared across all smart accounts. Violating any of these invariants can compromise every account using the policy:

1. **Key persistent storage by `(Address, u32)` (`(smart_account, context_rule_id)`):** Never store global or account-only state. Every storage key must include both `smart_account` and `context_rule.id` to prevent cross-account and cross-rule state collisions.
2. **Enforce `smart_account.require_auth()` on all mutators:** `install`, `uninstall`, and any custom config mutators must call `smart_account.require_auth()`. Note that `enforce` is invoked by the smart account during `__check_auth` (and also requires `smart_account.require_auth()`).
3. **Require non-empty `authenticated_signers` in `enforce`:** Never allow an unauthenticated call to satisfy a policy; verify `!authenticated_signers.is_empty()` or delegate to signer checks.
4. **Validate `ContextRuleType` on `install`:** If your policy inspects `Context::Contract` (e.g., `fn_name` or `args`), reject non-`CallContract` rules with `panic_with_error!`.
5. **Zero `unwrap()`, `expect()`, or bare `panic!()`:** Use `panic_with_error!(e, MyPolicyError::...)` with `#[contracterror]` (`#[repr(u32)]`) starting at `1`.
6. **Extend persistent storage TTL on every read/write:** Use `e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, EXTEND_AMOUNT)` so active policy state never expires mid-session.
7. **Bound loops and storage growth:** Cap vectors/histories (e.g., `MAX_ALLOWED_*`) and provide `reclaim_storage` (plus `uninstall` cleanup) so storage cannot grow unboundedly.

---

## 2. Worked Example: Minimal `max-fee-policy` (Memo / Call-Arg Guard)

Below is a complete, minimal policy that restricts `CallContract` invocations to a maximum `amount` argument (e.g., capping `transfer(from, to, amount)`).

### `policies/max-fee-policy/Cargo.toml`

```toml
[package]
name = "max-fee-policy"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib", "rlib"]

[dependencies]
soroban-sdk = { workspace = true }
stellar-accounts = { workspace = true }

[dev-dependencies]
soroban-sdk = { workspace = true, features = ["testutils"] }
proptest = { workspace = true }
```

### `policies/max-fee-policy/src/lib.rs`

```rust
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    Address, Env, Symbol, TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

const DAY_IN_LEDGERS: u32 = 17_280;
pub const EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
pub const TTL_THRESHOLD: u32 = EXTEND_AMOUNT - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum MaxAmountError {
    NotInstalled = 1,
    AlreadyInstalled = 2,
    OnlyCallContractAllowed = 3,
    InvalidMaxAmount = 4,
    UnauthorizedSigner = 5,
    AmountExceedsMax = 6,
    InvalidArgs = 7,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct MaxAmountParams {
    pub max_amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct MaxAmountData {
    pub max_amount: i128,
}

#[contracttype]
pub enum MaxAmountStorageKey {
    AccountContext(Address, u32),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct MaxAmountInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub max_amount: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct MaxAmountUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct MaxAmountEnforced {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub amount: i128,
}

fn emit_installed(e: &Env, smart_account: &Address, context_rule_id: u32, max_amount: i128) {
    MaxAmountInstalled {
        smart_account: smart_account.clone(),
        context_rule_id,
        max_amount,
    }
    .publish(e);
}

fn emit_uninstalled(e: &Env, smart_account: &Address, context_rule_id: u32) {
    MaxAmountUninstalled {
        smart_account: smart_account.clone(),
        context_rule_id,
    }
    .publish(e);
}

fn emit_enforced(e: &Env, smart_account: &Address, context_rule_id: u32, amount: i128) {
    MaxAmountEnforced {
        smart_account: smart_account.clone(),
        context_rule_id,
        amount,
    }
    .publish(e);
}

#[contract]
pub struct MaxAmountPolicy;

#[contractimpl]
impl Policy for MaxAmountPolicy {
    type AccountParams = MaxAmountParams;

    fn install(
        e: &Env,
        install_params: Self::AccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();

        if !matches!(context_rule.context_type, ContextRuleType::CallContract(_)) {
            panic_with_error!(e, MaxAmountError::OnlyCallContractAllowed);
        }
        if install_params.max_amount <= 0 {
            panic_with_error!(e, MaxAmountError::InvalidMaxAmount);
        }

        let key = MaxAmountStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, MaxAmountError::AlreadyInstalled);
        }

        let data = MaxAmountData {
            max_amount: install_params.max_amount,
        };
        e.storage().persistent().set(&key, &data);
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, EXTEND_AMOUNT);

        emit_installed(e, &smart_account, context_rule.id, install_params.max_amount);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();

        let key = MaxAmountStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(e, MaxAmountError::NotInstalled);
        }

        e.storage().persistent().remove(&key);
        emit_uninstalled(e, &smart_account, context_rule.id);
    }

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();

        if authenticated_signers.is_empty() {
            panic_with_error!(e, MaxAmountError::UnauthorizedSigner);
        }

        let key = MaxAmountStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        let data: MaxAmountData = e
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(e, MaxAmountError::NotInstalled));
        e.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, EXTEND_AMOUNT);

        let amount = extract_transfer_amount(e, &context);
        if amount > data.max_amount {
            panic_with_error!(e, MaxAmountError::AmountExceedsMax);
        }

        emit_enforced(e, &smart_account, context_rule.id, amount);
    }
}

#[contractimpl]
impl MaxAmountPolicy {
    /// Dry-run view for clients to preview whether `amount` would pass.
    pub fn check_policy(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
        amount: i128,
    ) -> bool {
        let key = MaxAmountStorageKey::AccountContext(smart_account, context_rule_id);
        let data: MaxAmountData = e
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(e, MaxAmountError::NotInstalled));
        amount > 0 && amount <= data.max_amount
    }

    /// Reclaims storage for an account/rule pair.
    pub fn reclaim_storage(e: &Env, context_rule_id: u32, smart_account: Address) {
        smart_account.require_auth();
        let key = MaxAmountStorageKey::AccountContext(smart_account.clone(), context_rule_id);
        if e.storage().persistent().has(&key) {
            e.storage().persistent().remove(&key);
            emit_uninstalled(e, &smart_account, context_rule_id);
        }
    }
}

fn extract_transfer_amount(e: &Env, context: &Context) -> i128 {
    let Context::Contract(ContractContext { fn_name, args, .. }) = context else {
        panic_with_error!(e, MaxAmountError::InvalidArgs);
    };
    if *fn_name != Symbol::new(e, "transfer") || args.len() < 3 {
        panic_with_error!(e, MaxAmountError::InvalidArgs);
    }
    let val = args
        .get(2)
        .unwrap_or_else(|| panic_with_error!(e, MaxAmountError::InvalidArgs));
    i128::try_from_val(e, &val).unwrap_or_else(|_| panic_with_error!(e, MaxAmountError::InvalidArgs))
}
```

---

## 3. Wiring into the Workspace `Cargo.toml`

Add your crate to the root `Cargo.toml` `[workspace.members]` list:

```toml
members = [
  # ...
  "policies/max-fee-policy",
]
```

---

## 4. Writing Unit & `proptest` Tests

Place tests in `policies/max-fee-policy/src/test.rs` and include `#[cfg(test)] mod test;` in `src/lib.rs`:

```rust
use super::*;
use proptest::prelude::*;
use soroban_sdk::{testutils::Address as _, Env};

#[test]
fn install_and_check_policy_works() {
    let e = Env::default();
    e.mock_all_auths();
    let contract_id = e.register(MaxAmountPolicy, ());
    let client = MaxAmountPolicyClient::new(&e, &contract_id);
    let account = Address::generate(&e);
    let target = Address::generate(&e);

    let rule = ContextRule {
        id: 1,
        context_type: ContextRuleType::CallContract(target),
        name: Symbol::new(&e, "transfer"),
        signers: Vec::new(&e),
        policies: soroban_sdk::Map::new(&e),
        valid_until: None,
    };

    client.install(&MaxAmountParams { max_amount: 1_000 }, &rule, &account);
    assert!(client.check_policy(&1, &account, &500));
    assert!(!client.check_policy(&1, &account, &1_001));
}

proptest! {
    #[test]
    fn check_policy_respects_bound(max_amt in 1i128..1_000_000, amt in 1i128..2_000_000) {
        let e = Env::default();
        e.mock_all_auths();
        let contract_id = e.register(MaxAmountPolicy, ());
        let client = MaxAmountPolicyClient::new(&e, &contract_id);
        let account = Address::generate(&e);
        let target = Address::generate(&e);
        let rule = ContextRule {
            id: 1,
            context_type: ContextRuleType::CallContract(target),
            name: Symbol::new(&e, "transfer"),
            signers: Vec::new(&e),
            policies: soroban_sdk::Map::new(&e),
            valid_until: None,
        };
        client.install(&MaxAmountParams { max_amount: max_amt }, &rule, &account);
        prop_assert_eq!(client.check_policy(&1, &account, &amt), amt <= max_amt);
    }
}
```

---

## 5. Installing on a Smart Account via `@hook-hasp/sdk`

Once deployed, attach the policy to a `CallContract` context rule using the TypeScript SDK (`sdk/src/smart-account.ts`):

```ts
import { SmartAccountClient } from "@hook-hasp/sdk";

await smartAccount.addContextRule({
  contextType: { type: "CallContract", contractAddress: tokenAddress },
  name: "capped_transfer",
  signers,
  policies: new Map([
    [maxAmountPolicyAddress, encodedMaxAmountParams],
  ]),
});
```

---

## 6. PR Checklist for Contributing a New Policy

Before opening a pull request adding a crate under `policies/`:

- [ ] Opened and discussed an issue first (see [CONTRIBUTING.md](../CONTRIBUTING.md)).
- [ ] All 7 singleton security invariants verified.
- [ ] `cargo +nightly fmt --all -- --check` passes.
- [ ] `cargo clippy --all-targets --all-features -- -D warnings` passes in the new crate.
- [ ] `cargo test` (including `proptest` property tests) passes.
- [ ] `stellar contract build` succeeds and WASM size is within budget.
- [ ] `cargo doc --no-deps` builds with zero warnings.
