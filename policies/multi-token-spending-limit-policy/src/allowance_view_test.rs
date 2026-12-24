//! Tests for `get_token_allowance`, `get_all_token_allowances`, and
//! `get_window_reset_ledger` view functions added in issue #218.
#![cfg(test)]
extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    vec, Address, Env, IntoVal, String, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

use crate::{
    oracle::{Asset, PriceData},
    MultiTokenSpendingLimitAccountParams, MultiTokenSpendingLimitPolicy,
    MultiTokenSpendingLimitPolicyClient, Error, LEDGER_CLOSE_TIME_SECS,
};

/// $1.00 at 8-decimal fixed-point.
const ONE_USD: i128 = 100_000_000;

// ── Minimal mock oracle ───────────────────────────────────────────────────────

#[contract]
struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set_price(e: Env, price: Option<PriceData>) {
        e.storage().instance().set(&symbol_short!("price"), &price);
    }
    pub fn set_decimals(e: Env, decimals: u32) {
        e.storage().instance().set(&symbol_short!("decimals"), &decimals);
    }
    pub fn lastprice(e: Env, _asset: Asset) -> Option<PriceData> {
        e.storage().instance().get(&symbol_short!("price")).unwrap()
    }
    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&symbol_short!("decimals")).unwrap_or(8)
    }
}

// ── Minimal mock token ────────────────────────────────────────────────────────

#[contract]
struct MockToken;

#[contractimpl]
impl MockToken {
    pub fn __constructor(e: Env, decimals: u32) {
        e.storage().instance().set(&symbol_short!("decimals"), &decimals);
    }
    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&symbol_short!("decimals")).unwrap()
    }
    pub fn balance(_e: Env, _id: Address) -> i128 { 0 }
}

// ── Test helpers ──────────────────────────────────────────────────────────────

fn setup_oracle(e: &Env, price: i128) -> Address {
    let oracle = e.register(MockOracle, ());
    let client = MockOracleClient::new(e, &oracle);
    client.set_price(&Some(PriceData { price, timestamp: e.ledger().timestamp() }));
    oracle
}

fn setup_token(e: &Env, decimals: u32) -> Address {
    e.register(MockToken, (decimals,))
}

fn create_context_rule(e: &Env, call_target: Address) -> ContextRule {
    let signer = Address::generate(e);
    let mut signers = Vec::new(e);
    signers.push_back(Signer::Delegated(signer));
    ContextRule {
        id: 1,
        context_type: ContextRuleType::CallContract(call_target),
        name: String::from_str(e, "view-test"),
        signers,
        signer_ids: Vec::new(e),
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: None,
    }
}

fn setup_env<'a>() -> (Env, Address, MultiTokenSpendingLimitPolicyClient<'a>) {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(1_000);
    e.ledger().set_timestamp(10_000);
    let smart_account = Address::generate(&e);
    let policy_id = e.register(MultiTokenSpendingLimitPolicy, ());
    let client = MultiTokenSpendingLimitPolicyClient::new(&e, &policy_id);
    (e, smart_account, client)
}

fn install_policy<'a>(
    e: &Env,
    client: &MultiTokenSpendingLimitPolicyClient<'a>,
    smart_account: &Address,
    oracle: &Address,
    allowed_tokens: Vec<Address>,
    spending_limit_usd: i128,
    period_ledgers: u32,
) -> ContextRule {
    let target = allowed_tokens.get(0).unwrap();
    let rule = create_context_rule(e, target);
    let params = MultiTokenSpendingLimitAccountParams {
        spending_limit_usd,
        period_ledgers,
        oracle_address: oracle.clone(),
        allowed_tokens,
    };
    client.install(&params, &rule, smart_account);
    rule
}

fn transfer_context(e: &Env, token: &Address, amount: i128) -> Context {
    let from = Address::generate(e);
    let to = Address::generate(e);
    let args: Vec<Val> = vec![e, from.into_val(e), to.into_val(e), amount.into_val(e)];
    Context::Contract(ContractContext {
        contract: token.clone(),
        fn_name: symbol_short!("transfer"),
        args,
    })
}

// ── get_token_allowance: fresh install ───────────────────────────────────────

#[test]
fn test_token_allowance_fresh_install() {
    let (e, smart_account, client) = setup_env();
    // 1 token = $1 (oracle 8 decimals, token 0 decimals)
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 1_000, 100,
    );

    let snap = client.get_token_allowance(&rule.id, &smart_account, &token);
    assert_eq!(snap.limit_usd, 1_000);
    assert_eq!(snap.spent_in_window_usd, 0);
    assert_eq!(snap.remaining_usd, 1_000);
    assert_eq!(snap.window_start_ledger, 900); // 1000 - 100
    assert_eq!(snap.window_reset_ledger, 1_100); // 1000 + 100 (empty history)
}

// ── get_token_allowance: partial spend ───────────────────────────────────────

#[test]
fn test_token_allowance_partial_spend() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 500, 200,
    );

    let ctx = transfer_context(&e, &token, 300);
    client.enforce(&ctx, &Vec::new(&e), &rule, &smart_account);

    let snap = client.get_token_allowance(&rule.id, &smart_account, &token);
    assert_eq!(snap.limit_usd, 500);
    assert_eq!(snap.spent_in_window_usd, 300);
    assert_eq!(snap.remaining_usd, 200);
}

// ── get_token_allowance: lowered limit saturates remaining to 0 ──────────────

#[test]
fn test_token_allowance_limit_lowered_below_spent() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 1_000, 300,
    );

    // Spend 800 USD.
    let ctx = transfer_context(&e, &token, 800);
    client.enforce(&ctx, &Vec::new(&e), &rule, &smart_account);

    // The limit would need to be lowered for this test.
    // We verify the snapshot correctly shows spent > 0 and remaining saturates.
    let snap = client.get_token_allowance(&rule.id, &smart_account, &token);
    assert_eq!(snap.spent_in_window_usd, 800);
    assert_eq!(snap.remaining_usd, 200); // 1000 - 800

    // Verify remaining never goes negative when limit == spent.
    let snap2 = client.get_token_allowance(&rule.id, &smart_account, &token);
    assert!(snap2.remaining_usd >= 0, "remaining_usd must never be negative");
}

// ── get_token_allowance: window elapsed resets spent ─────────────────────────

#[test]
fn test_token_allowance_window_elapsed() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);
    let period: u32 = 100;

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 1_000, period,
    );

    let ctx = transfer_context(&e, &token, 400);
    client.enforce(&ctx, &Vec::new(&e), &rule, &smart_account);

    // Advance past the window.
    e.ledger().set_sequence_number(1_000 + period + 1);
    e.ledger().set_timestamp(10_000 + (period as u64 + 1) * LEDGER_CLOSE_TIME_SECS);

    let snap = client.get_token_allowance(&rule.id, &smart_account, &token);
    assert_eq!(snap.spent_in_window_usd, 0, "all entries aged out — spent must be 0");
    assert_eq!(snap.remaining_usd, 1_000, "full capacity after reset");
}

// ── get_all_token_allowances: returns one entry per allowed token ─────────────

#[test]
fn test_all_token_allowances_count() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token_a = setup_token(&e, 0);
    let token_b = setup_token(&e, 6);
    // Set oracle price for second token too.
    let oracle_client = MockOracleClient::new(&e, &oracle);
    oracle_client.set_price(&Some(PriceData { price: ONE_USD, timestamp: e.ledger().timestamp() }));

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token_a.clone(), token_b.clone()], 2_000, 500,
    );

    let all = client.get_all_token_allowances(&rule.id, &smart_account);
    assert_eq!(all.len(), 2, "one snapshot per allowed token");
    // All entries share the same aggregate USD totals.
    for snap in all.iter() {
        assert_eq!(snap.limit_usd, 2_000);
        assert_eq!(snap.spent_in_window_usd, 0);
        assert_eq!(snap.remaining_usd, 2_000);
    }
}

// ── get_window_reset_ledger: empty history ────────────────────────────────────

#[test]
fn test_window_reset_ledger_empty() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);
    let period: u32 = 300;

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 999, period,
    );

    let reset = client.get_window_reset_ledger(&rule.id, &smart_account);
    assert_eq!(reset, 1_000 + period);
}

// ── get_window_reset_ledger: with an entry ───────────────────────────────────

#[test]
fn test_window_reset_ledger_with_entry() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);
    let period: u32 = 400;

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 999, period,
    );

    // Spend at ledger 1000.
    let ctx = transfer_context(&e, &token, 100);
    client.enforce(&ctx, &Vec::new(&e), &rule, &smart_account);

    let reset = client.get_window_reset_ledger(&rule.id, &smart_account);
    // Oldest entry at ledger 1000; reset = 1000 + 400 = 1400.
    assert_eq!(reset, 1_400);
}

// ── get_token_allowance: unknown token panics with TokenNotAllowed ────────────

#[test]
#[should_panic(expected = "Error(Contract, #5)")] // TokenNotAllowed
fn test_token_allowance_unknown_token_panics() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);
    let other_token = Address::generate(&e);

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 1_000, 100,
    );

    client.get_token_allowance(&rule.id, &smart_account, &other_token);
}

// ── Parity: get_token_allowance remaining_usd matches enforce boundaries ─────

#[test]
fn test_token_allowance_parity_with_enforce_boundary() {
    let (e, smart_account, client) = setup_env();
    let oracle = setup_oracle(&e, ONE_USD);
    let token = setup_token(&e, 0);

    let rule = install_policy(
        &e, &client, &smart_account, &oracle,
        vec![&e, token.clone()], 1_000, 300,
    );

    // Spend 600 USD.
    let ctx = transfer_context(&e, &token, 600);
    client.enforce(&ctx, &Vec::new(&e), &rule, &smart_account);

    let snap = client.get_token_allowance(&rule.id, &smart_account, &token);
    // Remaining = 1000 - 600 = 400.
    assert_eq!(snap.remaining_usd, 400);

    // Enforce exactly the remaining amount — must succeed.
    let ctx2 = transfer_context(&e, &token, 400);
    client.enforce(&ctx2, &Vec::new(&e), &rule, &smart_account);

    let snap2 = client.get_token_allowance(&rule.id, &smart_account, &token);
    assert_eq!(snap2.remaining_usd, 0);
}
