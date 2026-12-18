#![cfg(test)]
extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext},
    testutils::Address as _,
    Address, Env, IntoVal, Map, String, Symbol, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

use super::*;

// =========================================================================
// Shared test helpers
// =========================================================================

fn setup() -> (Env, Address, u32, Address, Address) {
    let e = Env::default();
    e.mock_all_auths();
    let smart_account = Address::generate(&e);
    let target_contract = Address::generate(&e);
    let context_rule_id = 1;
    let policy_id = e.register(ParameterScopedPolicy, ());
    (e, smart_account, context_rule_id, target_contract, policy_id)
}

fn create_context_rule(e: &Env, target: &Address) -> ContextRule {
    let signer = Address::generate(e);
    let mut signers = Vec::new(e);
    signers.push_back(Signer::Delegated(signer));

    ContextRule {
        id: 1,
        context_type: ContextRuleType::CallContract(target.clone()),
        name: String::from_str(e, "parameter_scoped"),
        signers,
        signer_ids: Vec::new(e),
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: None,
    }
}

fn create_contract_context(
    e: &Env,
    target: &Address,
    fn_name: &str,
    args: Vec<soroban_sdk::Val>,
) -> Context {
    Context::Contract(ContractContext {
        contract: target.clone(),
        fn_name: Symbol::new(e, fn_name),
        args,
    })
}

/// Install a single-predicate V2 config and return everything needed to call
/// enforce / check_policy.
fn install_single_predicate(
    e: &Env,
    policy_id: &Address,
    smart_account: &Address,
    target: &Address,
    rule: &ContextRule,
    predicate: ArgPredicate,
) {
    let mut conditions = Map::new(e);
    conditions.set(
        Symbol::new(e, "swap"),
        Vec::from_array(
            e,
            [ArgCondition { arg_index: 0, predicate }],
        ),
    );
    let params = ParameterScopedAccountParamsV2 { conditions };
    e.as_contract(policy_id, || {
        conditions::install_arg_conditions(e, &params, rule, smart_account);
    });
}

// =========================================================================
// MinI128
// =========================================================================

#[test]
fn test_min_i128_accept_exact_min() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinI128(0));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [0i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    // Also install a V1 entry so enforce can proceed past get_conditions
    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Gte,
        expected_value: ExpectedValue::I128(0),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_min_i128_accept_i128_min() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinI128(i128::MIN));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [i128::MIN.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(i128::MIN),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_min_i128_accept_i128_max() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    // min = 0, arg = i128::MAX — well above the minimum
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinI128(0));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [i128::MAX.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Gte,
        expected_value: ExpectedValue::I128(0),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_min_i128_reject_below_min() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinI128(100));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [99i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(99),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

// =========================================================================
// MaxI128
// =========================================================================

#[test]
fn test_max_i128_accept_exact_max() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxI128(0));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [0i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(0),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_max_i128_accept_i128_min() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    // max = 0, arg = i128::MIN — well below the ceiling
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxI128(0));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [i128::MIN.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Lte,
        expected_value: ExpectedValue::I128(0),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_max_i128_accept_i128_max_ceiling() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxI128(i128::MAX));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [i128::MAX.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(i128::MAX),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_max_i128_reject_above_max() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxI128(100));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [101i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(101),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

// =========================================================================
// RangeI128
// =========================================================================

#[test]
fn test_range_i128_accept_at_min_boundary() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(-10, 10));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [(-10i128).into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(-10),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_range_i128_accept_at_max_boundary() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(-10, 10));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [10i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(10),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

/// min == max means only exactly that value passes (single-value range).
#[test]
fn test_range_i128_accept_min_equals_max() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(42, 42));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [42i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(42),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_range_i128_reject_min_equals_max_wrong_value() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(42, 42));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [43i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(43),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_range_i128_accept_full_range() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(i128::MIN, i128::MAX));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [0i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(0),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_range_i128_reject_below_range() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(-10, 10));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [(-11i128).into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(-11),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_range_i128_reject_above_range() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(-10, 10));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [11i128.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::I128(11),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

/// Installing a range where min > max must be rejected with InvalidRange (#11).
#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn test_range_i128_install_rejects_inverted_range() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    // min > max — invalid
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::RangeI128(10, -10));
}

// =========================================================================
// MinU64 / MaxU64
// =========================================================================

#[test]
fn test_min_u64_accept() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinU64(100));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [100u64.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U64(100),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_min_u64_reject() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinU64(100));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [99u64.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U64(99),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
fn test_max_u64_accept() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxU64(1000));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [1000u64.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U64(1000),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_max_u64_reject() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxU64(1000));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [1001u64.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U64(1001),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

// =========================================================================
// InAddressSet
// =========================================================================

#[test]
fn test_in_address_set_accept() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    let allowed = Address::generate(&e);
    let set = Vec::from_array(&e, [allowed.clone()]);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::InAddressSet(set));

    let ctx = create_contract_context(&e, &target, "swap", Vec::from_array(&e, [allowed.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    let mut v1conds = Map::new(&e);
    v1conds.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U32(0), // irrelevant — just satisfies V1 presence requirement
    }]));
    // We override v1 condition so it always passes by using a u32 arg at index 1 (which won't
    // exist). Instead, let's use a 2-arg context and check address at index 0 / dummy u32 at 1.
    // Actually simpler: install v1 with arg_index=1 on a 2-arg call.
    let mut v1conds2 = Map::new(&e);
    v1conds2.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Gte,
        expected_value: ExpectedValue::U32(0),
    }]));

    // The address arg itself is at index 0. V1 will try to decode it as u32 and return false
    // (ConditionFailed). To avoid that, we use a separate arg_index=1 for V1 and pass 2 args.
    // But install_single_predicate already set predicate on arg_index=0.
    // Let's just re-do the setup more carefully.
    let (e2, sa2, _, target2, pid2) = setup();
    let rule2 = create_context_rule(&e2, &target2);
    let allowed2 = Address::generate(&e2);
    let set2 = Vec::from_array(&e2, [allowed2.clone()]);

    let mut v2conds = Map::new(&e2);
    v2conds.set(
        Symbol::new(&e2, "swap"),
        Vec::from_array(&e2, [ArgCondition { arg_index: 1, predicate: ArgPredicate::InAddressSet(set2) }]),
    );
    e2.as_contract(&pid2, || {
        conditions::install_arg_conditions(&e2, &ParameterScopedAccountParamsV2 { conditions: v2conds }, &rule2, &sa2);
    });

    // V1: check arg 0 is a specific u32
    let mut v1c = Map::new(&e2);
    v1c.set(Symbol::new(&e2, "swap"), Vec::from_array(&e2, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U32(7),
    }]));
    e2.as_contract(&pid2, || {
        conditions::install(&e2, &ParameterScopedAccountParams { conditions: v1c }, &rule2, &sa2);
    });

    let signers2 = Vec::from_array(&e2, [Signer::Delegated(Address::generate(&e2))]);
    let ctx2 = create_contract_context(
        &e2,
        &target2,
        "swap",
        Vec::from_array(&e2, [7u32.into_val(&e2), allowed2.into_val(&e2)]),
    );
    e2.as_contract(&pid2, || {
        conditions::enforce(&e2, &ctx2, &signers2, &rule2, &sa2);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_in_address_set_reject_not_in_set() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    let allowed = Address::generate(&e);
    let not_allowed = Address::generate(&e);
    let set = Vec::from_array(&e, [allowed]);

    let mut v2conds = Map::new(&e);
    v2conds.set(
        Symbol::new(&e, "swap"),
        Vec::from_array(&e, [ArgCondition { arg_index: 1, predicate: ArgPredicate::InAddressSet(set) }]),
    );
    e.as_contract(&pid, || {
        conditions::install_arg_conditions(&e, &ParameterScopedAccountParamsV2 { conditions: v2conds }, &rule, &sa);
    });

    let mut v1c = Map::new(&e);
    v1c.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U32(1),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1c }, &rule, &sa);
    });

    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);
    let ctx = create_contract_context(
        &e,
        &target,
        "swap",
        Vec::from_array(&e, [1u32.into_val(&e), not_allowed.into_val(&e)]),
    );
    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

/// Installing an empty address set must be rejected with EmptyAddressSet (#9).
#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn test_in_address_set_install_rejects_empty_set() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    let empty_set: Vec<Address> = Vec::new(&e);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::InAddressSet(empty_set));
}

/// Installing a set with more than MAX_PREDICATE_SET_SIZE entries must be
/// rejected with AddressSetTooLarge (#10).
#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn test_in_address_set_install_rejects_oversized_set() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);

    // Build a set of MAX_PREDICATE_SET_SIZE + 1 addresses
    let mut big_set: Vec<Address> = Vec::new(&e);
    for _ in 0..=(MAX_PREDICATE_SET_SIZE as usize) {
        big_set.push_back(Address::generate(&e));
    }
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::InAddressSet(big_set));
}

/// An address set at exactly MAX_PREDICATE_SET_SIZE must be accepted.
#[test]
fn test_in_address_set_install_accepts_max_size_set() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);

    let mut max_set: Vec<Address> = Vec::new(&e);
    for _ in 0..MAX_PREDICATE_SET_SIZE {
        max_set.push_back(Address::generate(&e));
    }
    // Should not panic
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::InAddressSet(max_set));
}

// =========================================================================
// Type mismatch — ArgPredicate numeric variants must return ArgumentTypeMismatch
// =========================================================================

/// Passing a Symbol where an i128 is expected must panic with
/// ArgumentTypeMismatch (#8), not ConditionFailed.
#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn test_min_i128_type_mismatch_panics_with_argument_type_mismatch() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);

    let mut v2conds = Map::new(&e);
    v2conds.set(
        Symbol::new(&e, "swap"),
        Vec::from_array(&e, [ArgCondition { arg_index: 0, predicate: ArgPredicate::MinI128(0) }]),
    );
    e.as_contract(&pid, || {
        conditions::install_arg_conditions(&e, &ParameterScopedAccountParamsV2 { conditions: v2conds }, &rule, &sa);
    });

    let mut v1c = Map::new(&e);
    v1c.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::Sym(Symbol::new(&e, "bad")),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1c }, &rule, &sa);
    });

    // Pass a Symbol at arg 0 — the MinI128 predicate will try to extract i128 and fail
    let ctx = create_contract_context(
        &e,
        &target,
        "swap",
        Vec::from_array(&e, [Symbol::new(&e, "bad").into_val(&e)]),
    );
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);
    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

/// Passing a Symbol where a u64 is expected must panic with
/// ArgumentTypeMismatch (#8).
#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn test_min_u64_type_mismatch_panics_with_argument_type_mismatch() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);

    let mut v2conds = Map::new(&e);
    v2conds.set(
        Symbol::new(&e, "swap"),
        Vec::from_array(&e, [ArgCondition { arg_index: 0, predicate: ArgPredicate::MinU64(0) }]),
    );
    e.as_contract(&pid, || {
        conditions::install_arg_conditions(&e, &ParameterScopedAccountParamsV2 { conditions: v2conds }, &rule, &sa);
    });

    let mut v1c = Map::new(&e);
    v1c.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::Sym(Symbol::new(&e, "oops")),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1c }, &rule, &sa);
    });

    let ctx = create_contract_context(
        &e,
        &target,
        "swap",
        Vec::from_array(&e, [Symbol::new(&e, "oops").into_val(&e)]),
    );
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);
    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

/// Passing a u32 where an Address is expected for InAddressSet must panic with
/// ArgumentTypeMismatch (#8).
#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn test_in_address_set_type_mismatch_panics_with_argument_type_mismatch() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    let set = Vec::from_array(&e, [Address::generate(&e)]);

    let mut v2conds = Map::new(&e);
    v2conds.set(
        Symbol::new(&e, "swap"),
        Vec::from_array(&e, [ArgCondition { arg_index: 1, predicate: ArgPredicate::InAddressSet(set) }]),
    );
    e.as_contract(&pid, || {
        conditions::install_arg_conditions(&e, &ParameterScopedAccountParamsV2 { conditions: v2conds }, &rule, &sa);
    });

    let mut v1c = Map::new(&e);
    v1c.set(Symbol::new(&e, "swap"), Vec::from_array(&e, [Condition {
        arg_index: 0,
        operator: Operator::Eq,
        expected_value: ExpectedValue::U32(1),
    }]));
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1c }, &rule, &sa);
    });

    // Pass u32 at arg index 1 instead of Address
    let ctx = create_contract_context(
        &e,
        &target,
        "swap",
        Vec::from_array(&e, [1u32.into_val(&e), 42u32.into_val(&e)]),
    );
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);
    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}

// =========================================================================
// check_policy dry-run method
// =========================================================================

#[test]
fn test_check_policy_returns_true_when_predicate_passes() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MinI128(0));

    let args = Vec::from_array(&e, [100i128.into_val(&e)]);
    let fn_name = Symbol::new(&e, "swap");

    e.as_contract(&pid, || {
        let result = conditions::check_policy(&e, 1, &sa, &fn_name, &args);
        assert!(result);
    });
}

#[test]
fn test_check_policy_returns_false_when_no_v2_entry() {
    let (e, sa, _, target, pid) = setup();
    let fn_name = Symbol::new(&e, "swap");
    let args = Vec::from_array(&e, [100i128.into_val(&e)]);

    // No V2 entry installed
    e.as_contract(&pid, || {
        let result = conditions::check_policy(&e, 1, &sa, &fn_name, &args);
        assert!(!result);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_check_policy_panics_on_predicate_failure() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);
    install_single_predicate(&e, &pid, &sa, &target, &rule, ArgPredicate::MaxI128(50));

    let fn_name = Symbol::new(&e, "swap");
    // arg = 100 > max = 50 → ConditionFailed
    let args = Vec::from_array(&e, [100i128.into_val(&e)]);

    e.as_contract(&pid, || {
        conditions::check_policy(&e, 1, &sa, &fn_name, &args);
    });
}

// =========================================================================
// Backward-compatibility: V1 conditions still work unchanged
// =========================================================================

#[test]
fn test_backward_compat_v1_exact_match_still_works() {
    let (e, sa, _, target, pid) = setup();
    let rule = create_context_rule(&e, &target);

    let mut v1conds = Map::new(&e);
    v1conds.set(
        Symbol::new(&e, "transfer"),
        Vec::from_array(&e, [Condition {
            arg_index: 0,
            operator: Operator::Eq,
            expected_value: ExpectedValue::U32(99),
        }]),
    );
    e.as_contract(&pid, || {
        conditions::install(&e, &ParameterScopedAccountParams { conditions: v1conds }, &rule, &sa);
    });

    let ctx = create_contract_context(&e, &target, "transfer", Vec::from_array(&e, [99u32.into_val(&e)]));
    let signers = Vec::from_array(&e, [Signer::Delegated(Address::generate(&e))]);

    e.as_contract(&pid, || {
        conditions::enforce(&e, &ctx, &signers, &rule, &sa);
    });
}
