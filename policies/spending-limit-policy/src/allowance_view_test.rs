//! Tests for `get_remaining_allowance` and `get_window_reset_ledger` view
//! functions added in issue #218.
#![cfg(test)]
extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short,
    testutils::{Address as _, Ledger as _},
    vec, Address, Env, IntoVal, String, Val, Vec,
};
use stellar_accounts::{
    policies::spending_limit::SpendingLimitAccountParams,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

use crate::{SpendingLimitPolicy, SpendingLimitPolicyClient};

const DAY_IN_LEDGERS: u32 = 17_280;

fn setup() -> (Env, Address, Address, SpendingLimitPolicyClient<'static>) {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_sequence_number(1_000);
    e.ledger().set_timestamp(1_000_000);
    let smart_account = Address::generate(&e);
    let target = Address::generate(&e);
    let policy_id = e.register(SpendingLimitPolicy, ());
    let client = SpendingLimitPolicyClient::new(&e, &policy_id);
    (e, smart_account, target, client)
}

fn create_context_rule(e: &Env, target: &Address) -> ContextRule {
    let signer = Address::generate(e);
    let mut signers = Vec::new(e);
    signers.push_back(Signer::Delegated(signer));
    ContextRule {
        id: 42,
        context_type: ContextRuleType::CallContract(target.clone()),
        name: String::from_str(e, "test"),
        signers,
        signer_ids: Vec::new(e),
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: None,
    }
}

fn transfer_context(e: &Env, target: &Address, amount: i128) -> Context {
    let args: Vec<Val> =
        vec![e, Address::generate(e).into_val(e), Address::generate(e).into_val(e), amount.into_val(e)];
    Context::Contract(ContractContext {
        contract: target.clone(),
        fn_name: symbol_short!("transfer"),
        args,
    })
}

// ── Snapshot on a fresh install (nothing spent) ──────────────────────────────

#[test]
fn test_allowance_snapshot_fresh_install() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);

    client.install(
        &SpendingLimitAccountParams { spending_limit: 1_000, period_ledgers: 100 },
        &rule,
        &smart_account,
    );

    let snap = client.get_remaining_allowance(&rule.id, &smart_account);
    assert_eq!(snap.limit, 1_000);
    assert_eq!(snap.spent_in_window, 0);
    assert_eq!(snap.remaining, 1_000);
    // window_start_ledger = current (1000) - period (100) = 900
    assert_eq!(snap.window_start_ledger, 900);
    // window_reset_ledger = current + period when history is empty
    assert_eq!(snap.window_reset_ledger, 1_100);
}

// ── Remaining reflects partial spend ─────────────────────────────────────────

#[test]
fn test_allowance_snapshot_partial_spend() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);

    client.install(
        &SpendingLimitAccountParams { spending_limit: 500, period_ledgers: DAY_IN_LEDGERS },
        &rule,
        &smart_account,
    );

    let ctx = transfer_context(&e, &target, 200);
    client.enforce(&ctx, &rule.signers, &rule, &smart_account);

    let snap = client.get_remaining_allowance(&rule.id, &smart_account);
    assert_eq!(snap.limit, 500);
    assert_eq!(snap.spent_in_window, 200);
    assert_eq!(snap.remaining, 300);
}

// ── Remaining saturates to 0 when limit is lowered below spent ───────────────

#[test]
fn test_allowance_snapshot_limit_lowered_below_spent() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);

    client.install(
        &SpendingLimitAccountParams { spending_limit: 1_000, period_ledgers: DAY_IN_LEDGERS },
        &rule,
        &smart_account,
    );

    let ctx = transfer_context(&e, &target, 800);
    client.enforce(&ctx, &rule.signers, &rule, &smart_account);

    // Lower the limit to 500 — below the already-spent 800.
    client.set_spending_limit(&500i128, &rule, &smart_account);

    let snap = client.get_remaining_allowance(&rule.id, &smart_account);
    assert_eq!(snap.limit, 500);
    // spent_in_window may be 800 or the cached value; remaining must be 0.
    assert_eq!(snap.remaining, 0, "remaining must saturate to 0 when limit < spent");
}

// ── Window elapsed: snapshot reports automatic reset ─────────────────────────

#[test]
fn test_allowance_snapshot_window_elapsed_reports_reset() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);
    let period: u32 = 100;

    client.install(
        &SpendingLimitAccountParams { spending_limit: 1_000, period_ledgers: period },
        &rule,
        &smart_account,
    );

    let ctx = transfer_context(&e, &target, 400);
    client.enforce(&ctx, &rule.signers, &rule, &smart_account);

    // Advance ledger beyond the period — the window resets.
    e.ledger().set_sequence_number(1_000 + period + 1);

    let snap = client.get_remaining_allowance(&rule.id, &smart_account);
    assert_eq!(snap.limit, 1_000);
    // After the window elapses all entries are outside it, so spent = 0
    // and remaining = limit.
    assert_eq!(snap.spent_in_window, 0);
    assert_eq!(snap.remaining, 1_000);
}

// ── get_window_reset_ledger returns current + period when history is empty ───

#[test]
fn test_window_reset_ledger_empty_history() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);
    let period: u32 = 200;

    client.install(
        &SpendingLimitAccountParams { spending_limit: 1_000, period_ledgers: period },
        &rule,
        &smart_account,
    );

    let reset_ledger = client.get_window_reset_ledger(&rule.id, &smart_account);
    // current ledger is 1000; empty history → reset at 1000 + 200 = 1200
    assert_eq!(reset_ledger, 1_200);
}

// ── get_window_reset_ledger returns oldest entry + period ────────────────────

#[test]
fn test_window_reset_ledger_with_entry() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);
    let period: u32 = 500;

    client.install(
        &SpendingLimitAccountParams { spending_limit: 1_000, period_ledgers: period },
        &rule,
        &smart_account,
    );

    // Spend at ledger 1000.
    let ctx = transfer_context(&e, &target, 100);
    client.enforce(&ctx, &rule.signers, &rule, &smart_account);

    let reset_ledger = client.get_window_reset_ledger(&rule.id, &smart_account);
    // Oldest entry is at ledger 1000; reset at 1000 + 500 = 1500.
    assert_eq!(reset_ledger, 1_500);
}

// ── Parity: check_policy remaining matches snapshot remaining ────────────────

#[test]
fn test_allowance_snapshot_parity_with_check_policy() {
    let (e, smart_account, target, client) = setup();
    let rule = create_context_rule(&e, &target);

    client.install(
        &SpendingLimitAccountParams { spending_limit: 750, period_ledgers: 300 },
        &rule,
        &smart_account,
    );

    let ctx = transfer_context(&e, &target, 300);
    client.enforce(&ctx, &rule.signers, &rule, &smart_account);

    let snap = client.get_remaining_allowance(&rule.id, &smart_account);
    let (_, check_remaining) = client.check_policy(&rule.id, &smart_account, &1i128);
    assert_eq!(snap.remaining, check_remaining);
}
