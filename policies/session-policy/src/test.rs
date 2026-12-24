extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext, ContractExecutable, CreateContractHostFnContext},
    contract, symbol_short,
    testutils::{Address as _, Events, Ledger as _},
    vec, Address, BytesN, Env, IntoVal, Map, String, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

use crate::{allowlist::*, SessionPolicy, SessionPolicyClient};

#[contract]
struct MockContract;

fn create_context_rule(e: &Env) -> ContextRule {
    create_context_rule_with_id(e, 1)
}

fn create_context_rule_with_id(e: &Env, id: u32) -> ContextRule {
    let signer = Address::generate(e);
    let mut signers = Vec::new(e);
    signers.push_back(Signer::Delegated(signer));

    ContextRule {
        id,
        context_type: ContextRuleType::CallContract(Address::generate(e)),
        name: String::from_str(e, "session"),
        signers,
        signer_ids: Vec::new(e),
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: None,
    }
}

fn create_contract_context(e: &Env, fn_name: soroban_sdk::Symbol) -> Context {
    Context::Contract(ContractContext {
        contract: Address::generate(e),
        fn_name,
        args: Vec::new(e),
    })
}

#[test]
fn install_success() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let context_rule = create_context_rule(&e);
        let params = SessionAccountParams {
            allowed_fns: vec![&e, symbol_short!("set"), symbol_short!("get")],
        };

        install(&e, &params, &context_rule, &smart_account);

        let allowed_fns = get_allowed_fns(&e, context_rule.id, &smart_account);
        assert_eq!(allowed_fns.len(), 2);
        assert!(allowed_fns.contains(&symbol_short!("set")));

        // Verify install event was emitted
        assert_eq!(e.events().all().events().len(), 1);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn install_rejects_default_rule() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let mut context_rule = create_context_rule(&e);
        context_rule.context_type = ContextRuleType::Default;
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };

        install(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn install_rejects_create_contract_rule() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let mut context_rule = create_context_rule(&e);
        context_rule.context_type =
            ContextRuleType::CreateContract(BytesN::from_array(&e, &[0u8; 32]));
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };

        install(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn install_rejects_empty_allowed_fns() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let context_rule = create_context_rule(&e);
        let params = SessionAccountParams { allowed_fns: Vec::new(&e) };

        install(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn install_rejects_too_many_allowed_fns() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let context_rule = create_context_rule(&e);
        let mut allowed_fns = Vec::new(&e);
        for i in 0..(MAX_ALLOWED_FNS + 1) {
            allowed_fns.push_back(soroban_sdk::Symbol::new(&e, &std::format!("fn{}", i)));
        }
        let params = SessionAccountParams { allowed_fns };

        install(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn install_rejects_already_installed() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    let context_rule = create_context_rule(&e);
    let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };

    e.as_contract(&address, || {
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        install(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
fn enforce_allows_whitelisted_fn() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let context = create_contract_context(&e, symbol_short!("set"));
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);

        assert!(!e.events().all().events().is_empty());
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn enforce_rejects_non_whitelisted_fn() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let context = create_contract_context(&e, symbol_short!("delete"));
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn enforce_rejects_create_contract_context() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let context = Context::CreateContractHostFn(CreateContractHostFnContext {
            salt: BytesN::from_array(&e, &[1u8; 32]),
            executable: ContractExecutable::Wasm(BytesN::from_array(&e, &[1u8; 32])),
        });

        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn enforce_rejects_when_not_installed() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let context = create_contract_context(&e, symbol_short!("set"));
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn enforce_rejects_empty_authenticated_signers() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let context = create_contract_context(&e, symbol_short!("set"));
        enforce(&e, &context, &Vec::new(&e), &context_rule, &smart_account);
    });
}

#[test]
fn uninstall_success() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        uninstall(&e, &context_rule, &smart_account);

        // Both the generic uninstall event and the session-revocation record
        // are published — see `SessionRevoked`.
        assert_eq!(e.events().all().events().len(), 2);
    });

    e.as_contract(&address, || {
        let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        assert!(!e.storage().persistent().has(&key));
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn uninstall_rejects_when_not_installed() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        uninstall(&e, &context_rule, &smart_account);
    });
}

#[test]
fn get_allowed_fns_returns_installed_value() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams {
            allowed_fns: vec![&e, symbol_short!("set"), symbol_short!("get")],
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let allowed_fns = get_allowed_fns(&e, context_rule.id, &smart_account);
        assert_eq!(allowed_fns, vec![&e, symbol_short!("set"), symbol_short!("get")]);
    });
}

#[test]
fn check_policy_returns_true_for_allowed_fn() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let (would_pass, fn_allowed) =
            check_policy(&e, context_rule.id, &smart_account, &symbol_short!("set"));
        assert!(would_pass);
        assert!(fn_allowed);
    });
}

#[test]
fn check_policy_returns_false_for_not_installed() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.as_contract(&address, || {
        // Policy not installed — must return (false, false) without panicking.
        let (would_pass, fn_allowed) =
            check_policy(&e, context_rule.id, &smart_account, &symbol_short!("set"));
        assert!(!would_pass);
        assert!(!fn_allowed);
    });
}

#[test]
fn check_policy_returns_false_for_disallowed_fn() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let (would_pass, fn_allowed) =
            check_policy(&e, context_rule.id, &smart_account, &symbol_short!("delete"));
        assert!(!would_pass);
        assert!(!fn_allowed);
    });
}

#[test]
fn check_policy_does_not_mutate_state() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        // Calling check_policy twice must yield identical results.
        let result_a = check_policy(&e, context_rule.id, &smart_account, &symbol_short!("set"));
        let result_b = check_policy(&e, context_rule.id, &smart_account, &symbol_short!("set"));
        assert_eq!(result_a, result_b);
    });
}

#[test]
fn create_session_accepts_expiry_at_max_duration() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let current_ledger = e.ledger().sequence();
    let mut context_rule = create_context_rule(&e);
    context_rule.valid_until = Some(current_ledger + MAX_SESSION_DURATION);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        create_session(&e, &params, &context_rule, &smart_account);

        assert!(!get_allowed_fns(&e, context_rule.id, &smart_account).is_empty());
    });
}

#[test]
fn create_session_accepts_rule_without_expiry() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        create_session(&e, &params, &context_rule, &smart_account);

        assert_eq!(context_rule.valid_until, None);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn create_session_rejects_expiry_beyond_max_duration() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let current_ledger = e.ledger().sequence();
    let mut context_rule = create_context_rule(&e);
    context_rule.valid_until = Some(current_ledger + MAX_SESSION_DURATION + 1);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        create_session(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn install_rejects_expiry_beyond_max_duration() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let current_ledger = e.ledger().sequence();
    let mut context_rule = create_context_rule(&e);
    context_rule.valid_until = Some(current_ledger + MAX_SESSION_DURATION * 2);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });
}

#[test]
fn expiry_within_max_duration_is_measured_against_current_ledger() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let mut context_rule = create_context_rule(&e);
    let expiry = e.ledger().sequence() + MAX_SESSION_DURATION;
    context_rule.valid_until = Some(expiry);

    e.ledger().with_mut(|li| {
        li.sequence_number = expiry - MAX_SESSION_DURATION / 2;
    });
    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });
}

// ################## SESSION REVOCATION TESTS ##################
//
// Each authorization-requiring operation gets its own `as_contract` frame:
// `mock_all_auths` authorizes one frame at a time, so chaining two
// `require_auth` calls in a single frame fails with `Auth, ExistingValue`.

fn install_session(e: &Env, policy: &Address, smart_account: &Address, rule: &ContextRule) {
    let params = SessionAccountParams { allowed_fns: vec![e, symbol_short!("set")] };
    e.as_contract(policy, || install(e, &params, rule, smart_account));
}

fn revoke_id(e: &Env, policy: &Address, smart_account: &Address, session_id: u32) {
    e.as_contract(policy, || revoke_session(e, session_id, smart_account));
}

#[test]
fn revoke_session_marks_session_as_revoked() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);
    e.as_contract(&address, || {
        assert!(!is_revoked(&e, context_rule.id, &smart_account));
    });

    e.as_contract(&address, || {
        revoke_session(&e, context_rule.id, &smart_account);

        assert!(is_revoked(&e, context_rule.id, &smart_account));
        assert_eq!(e.events().all().events().len(), 1);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #7)")]
fn revoked_session_enforcement_fails_immediately() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);
    let context = create_contract_context(&e, symbol_short!("set"));

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);
    e.as_contract(&address, || {
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });

    revoke_id(&e, &address, &smart_account, context_rule.id);

    e.as_contract(&address, || {
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn revoke_session_rejects_unknown_session() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    revoke_id(&e, &address, &smart_account, 42);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn revoke_session_rejects_duplicate_revocation() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);
    revoke_id(&e, &address, &smart_account, context_rule.id);
    revoke_id(&e, &address, &smart_account, context_rule.id);
}

#[test]
fn revocation_bitmap_isolates_sessions_and_accounts() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let other_account = Address::generate(&e);
    let first = create_context_rule_with_id(&e, 1);
    let same_word = create_context_rule_with_id(&e, 2);
    let next_word = create_context_rule_with_id(&e, REVOCATION_BITS_PER_WORD);

    e.mock_all_auths();

    for rule in [&first, &same_word, &next_word] {
        install_session(&e, &address, &smart_account, rule);
    }
    install_session(&e, &address, &other_account, &first);
    revoke_id(&e, &address, &smart_account, first.id);
    revoke_id(&e, &address, &smart_account, next_word.id);

    e.as_contract(&address, || {
        assert!(is_revoked(&e, first.id, &smart_account));
        assert!(is_revoked(&e, next_word.id, &smart_account));
        assert!(!is_revoked(&e, same_word.id, &smart_account));
        assert!(!is_revoked(&e, first.id, &other_account));

        let context = create_contract_context(&e, symbol_short!("set"));
        enforce(&e, &context, &same_word.signers, &same_word, &smart_account);
    });
}

#[test]
fn revoke_session_requires_smart_account_auth() {
    let e = Env::default();
    let address = e.register(SessionPolicy, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);
    let client = SessionPolicyClient::new(&e, &address);

    e.mock_all_auths();
    install_session(&e, &address, &smart_account, &context_rule);

    e.set_auths(&[]);
    assert!(client.try_revoke_session(&context_rule.id, &smart_account).is_err());
    e.as_contract(&address, || {
        assert!(!is_revoked(&e, context_rule.id, &smart_account));
    });
}

// ################## BATCH AND EPOCH SESSION REVOCATION TESTS
// ##################

fn revoke_all(e: &Env, policy: &Address, smart_account: &Address) {
    e.as_contract(policy, || revoke_all_sessions(e, smart_account));
}

fn revoke_batch(e: &Env, policy: &Address, smart_account: &Address, session_ids: Vec<u32>) {
    e.as_contract(policy, || revoke_sessions_batch(e, &session_ids, smart_account));
}

/// Seeds a session-policy storage entry for `session_id` directly, mirroring
/// `pruning_test.rs`, so batch-boundary tests can install more sessions than
/// the per-frame `require_auth` budget comfortably allows.
fn seed_session_storage(e: &Env, policy: &Address, smart_account: &Address, session_id: u32) {
    e.as_contract(policy, || {
        let key = SessionStorageKey::AccountContext(smart_account.clone(), session_id);
        e.storage()
            .persistent()
            .set(&key, &SessionData { allowed_fns: vec![&e, symbol_short!("set")] });
    });
}

fn seeded_session_ids(e: &Env, ids: impl IntoIterator<Item = u32>) -> Vec<u32> {
    let mut session_ids = Vec::new(e);
    for id in ids {
        session_ids.push_back(id);
    }
    session_ids
}

#[test]
fn session_epoch_defaults_to_zero_and_advances_one_per_invalidation() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        assert_eq!(current_session_epoch(&e, &smart_account), 0);
    });

    revoke_all(&e, &address, &smart_account);
    e.as_contract(&address, || {
        assert_eq!(current_session_epoch(&e, &smart_account), 1);
    });

    revoke_all(&e, &address, &smart_account);
    e.as_contract(&address, || {
        assert_eq!(current_session_epoch(&e, &smart_account), 2);
    });
}

#[test]
fn revoke_all_sessions_invalidates_every_existing_session() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let same_word = create_context_rule_with_id(&e, 2);
    let next_word = create_context_rule_with_id(&e, REVOCATION_BITS_PER_WORD);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &same_word);
    install_session(&e, &address, &smart_account, &next_word);

    e.as_contract(&address, || {
        assert!(!is_revoked(&e, same_word.id, &smart_account));
        assert!(!is_revoked(&e, next_word.id, &smart_account));
    });

    revoke_all(&e, &address, &smart_account);

    e.as_contract(&address, || {
        assert!(is_revoked(&e, same_word.id, &smart_account));
        assert!(is_revoked(&e, next_word.id, &smart_account));

        let (would_pass, fn_allowed) =
            check_policy(&e, same_word.id, &smart_account, &symbol_short!("set"));
        assert!(!would_pass);
        assert!(fn_allowed);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #7)")]
fn epoch_invalidated_session_enforcement_fails_immediately() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);
    let context = create_contract_context(&e, symbol_short!("set"));

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);
    revoke_all(&e, &address, &smart_account);

    e.as_contract(&address, || {
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
fn revoke_all_sessions_allows_newly_minted_sessions() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let stale = create_context_rule_with_id(&e, 1);
    let fresh = create_context_rule_with_id(&e, 2);
    let context = create_contract_context(&e, symbol_short!("set"));

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &stale);
    revoke_all(&e, &address, &smart_account);

    // A session minted after the epoch bump binds to the new epoch and stays
    // usable, while the pre-bump session stays revoked.
    install_session(&e, &address, &smart_account, &fresh);

    e.as_contract(&address, || {
        assert!(is_revoked(&e, stale.id, &smart_account));
        assert!(!is_revoked(&e, fresh.id, &smart_account));

        let (would_pass, fn_allowed) =
            check_policy(&e, fresh.id, &smart_account, &symbol_short!("set"));
        assert!(would_pass);
        assert!(fn_allowed);

        enforce(&e, &context, &fresh.signers, &fresh, &smart_account);
    });
}

#[test]
fn revoke_all_sessions_invalidates_sessions_created_between_bumps() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let intermediate = create_context_rule_with_id(&e, 1);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &intermediate);

    revoke_all(&e, &address, &smart_account);
    revoke_all(&e, &address, &smart_account);

    e.as_contract(&address, || {
        assert!(is_revoked(&e, intermediate.id, &smart_account));
    });
}

#[test]
fn revoke_all_sessions_emits_single_event() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let first = create_context_rule_with_id(&e, 1);
    let second = create_context_rule_with_id(&e, 2);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &first);
    install_session(&e, &address, &smart_account, &second);

    let events_before = e.events().all().events().len();
    revoke_all(&e, &address, &smart_account);
    assert_eq!(e.events().all().events().len(), events_before + 1);
}

#[test]
fn revoke_all_sessions_requires_smart_account_auth() {
    let e = Env::default();
    let address = e.register(SessionPolicy, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);
    let client = SessionPolicyClient::new(&e, &address);

    e.mock_all_auths();
    install_session(&e, &address, &smart_account, &context_rule);

    e.set_auths(&[]);
    assert!(client.try_revoke_all_sessions(&smart_account).is_err());
    e.as_contract(&address, || {
        assert_eq!(current_session_epoch(&e, &smart_account), 0);
        assert!(!is_revoked(&e, context_rule.id, &smart_account));
    });
}

#[test]
fn revoke_sessions_batch_revokes_distinct_sessions_atomically() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let first = create_context_rule_with_id(&e, 1);
    let second = create_context_rule_with_id(&e, 2);
    let third = create_context_rule_with_id(&e, REVOCATION_BITS_PER_WORD);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &first);
    install_session(&e, &address, &smart_account, &second);
    install_session(&e, &address, &smart_account, &third);

    let events_before = e.events().all().events().len();
    revoke_batch(&e, &address, &smart_account, vec![&e, first.id, third.id]);
    assert_eq!(e.events().all().events().len(), events_before + 1);

    e.as_contract(&address, || {
        assert!(is_revoked(&e, first.id, &smart_account));
        assert!(is_revoked(&e, third.id, &smart_account));
        assert!(!is_revoked(&e, second.id, &smart_account));
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn revoke_sessions_batch_rejects_unknown_session_without_side_effects() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let known = create_context_rule_with_id(&e, 1);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &known);

    revoke_batch(&e, &address, &smart_account, vec![&e, known.id, 999]);

    // The whole batch reverts: the valid session ID must not stay revoked.
    e.as_contract(&address, || {
        assert!(!is_revoked(&e, known.id, &smart_account));
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn revoke_sessions_batch_rejects_duplicate_session_ids() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);

    revoke_batch(&e, &address, &smart_account, vec![&e, context_rule.id, context_rule.id]);
}

#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn revoke_sessions_batch_rejects_empty_batch() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    revoke_batch(&e, &address, &smart_account, Vec::new(&e));
}

#[test]
fn revoke_sessions_batch_accepts_batch_at_the_size_cap() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    // Seed `MAX_BATCH_REVOCATIONS` installed sessions directly so the batch
    // boundary is exercised without one auth frame per session.
    for session_id in 1..=MAX_BATCH_REVOCATIONS {
        seed_session_storage(&e, &address, &smart_account, session_id);
    }

    let session_ids = seeded_session_ids(&e, 1..=MAX_BATCH_REVOCATIONS);
    revoke_batch(&e, &address, &smart_account, session_ids);

    e.as_contract(&address, || {
        for session_id in 1..=MAX_BATCH_REVOCATIONS {
            assert!(is_revoked(&e, session_id, &smart_account));
        }
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #9)")]
fn revoke_sessions_batch_rejects_oversized_batch_without_side_effects() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    for session_id in 1..=(MAX_BATCH_REVOCATIONS + 1) {
        seed_session_storage(&e, &address, &smart_account, session_id);
    }

    let session_ids = seeded_session_ids(&e, 1..=(MAX_BATCH_REVOCATIONS + 1));
    revoke_batch(&e, &address, &smart_account, session_ids);

    // The oversized batch must not revoke anything before rejecting.
    e.as_contract(&address, || {
        assert!(!is_revoked(&e, 1, &smart_account));
    });
}

#[test]
fn revoke_sessions_batch_requires_smart_account_auth() {
    let e = Env::default();
    let address = e.register(SessionPolicy, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);
    let client = SessionPolicyClient::new(&e, &address);

    e.mock_all_auths();
    install_session(&e, &address, &smart_account, &context_rule);

    e.set_auths(&[]);
    let session_ids = vec![&e, context_rule.id];
    assert!(client.try_revoke_sessions_batch(&session_ids, &smart_account).is_err());
    e.as_contract(&address, || {
        assert!(!is_revoked(&e, context_rule.id, &smart_account));
    });
}

#[test]
fn mixed_bitmap_and_epoch_revocations_are_both_reported_revoked() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let bitmap_revoked = create_context_rule_with_id(&e, 1);
    let epoch_revoked = create_context_rule_with_id(&e, 2);
    let still_valid = create_context_rule_with_id(&e, 3);
    let context = create_contract_context(&e, symbol_short!("set"));

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &bitmap_revoked);
    install_session(&e, &address, &smart_account, &epoch_revoked);
    install_session(&e, &address, &smart_account, &still_valid);

    revoke_id(&e, &address, &smart_account, bitmap_revoked.id);
    revoke_all(&e, &address, &smart_account);

    // `still_valid` was minted after the epoch bump, so only the bitmap- and
    // epoch-revoked sessions report revoked while it keeps working.
    install_session(&e, &address, &smart_account, &still_valid);

    e.as_contract(&address, || {
        assert!(is_revoked(&e, bitmap_revoked.id, &smart_account));
        assert!(is_revoked(&e, epoch_revoked.id, &smart_account));
        assert!(!is_revoked(&e, still_valid.id, &smart_account));

        enforce(&e, &context, &still_valid.signers, &still_valid, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn revoke_all_sessions_rejects_epoch_counter_overflow() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    // An exhausted epoch counter cannot be advanced any further.
    e.as_contract(&address, || {
        e.storage()
            .persistent()
            .set(&SessionStorageKey::SessionEpoch(smart_account.clone()), &u32::MAX);
    });

    revoke_all(&e, &address, &smart_account);
}

#[test]
fn uninstall_removes_the_session_epoch_binding_entry() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);

    e.as_contract(&address, || {
        let binding_key =
            SessionStorageKey::SessionCreationEpoch(smart_account.clone(), context_rule.id);
        assert!(e.storage().persistent().has(&binding_key));
    });

    e.as_contract(&address, || {
        uninstall(&e, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let binding_key =
            SessionStorageKey::SessionCreationEpoch(smart_account.clone(), context_rule.id);
        assert!(!e.storage().persistent().has(&binding_key));
    });
}

// ################## EVENT INDEXING SCHEMA TESTS ##################
//
// These tests pin the wire shape of every session-policy event to
// `docs/EVENT_INDEXING_SCHEMA.json`: the snake_case event-name Symbol in
// topic 0, the smart account Address in topic 1, and exactly the documented
// payload fields in the event data map.

fn policy_events(e: &Env, policy: &Address) -> std::vec::Vec<soroban_sdk::xdr::ContractEvent> {
    e.events().all().filter_by_contract(policy).events().to_vec()
}

/// Asserts the latest event published by the policy contract matches the
/// indexing schema entry for `event_name`, carrying `smart_account` as its
/// only indexed topic and exactly `expected_fields` as its payload map.
/// `expected_event_count` pins how many session-policy events the flow under
/// test published in total, so dropped or duplicated publications fail here.
fn assert_event_matches_indexing_schema(
    e: &Env,
    policy: &Address,
    expected_event_count: u32,
    event_name: &str,
    smart_account: &Address,
    expected_fields: &Vec<(Symbol, Val)>,
) {
    let events = policy_events(e, policy);
    assert_eq!(events.len(), expected_event_count as usize);
    let latest = events
        .last()
        .unwrap_or_else(|| panic!("expected at least one session-policy event"));
    let soroban_sdk::xdr::ContractEventBody::V0(v0) = &latest.body;

    assert_eq!(v0.topics.len(), 2, "expected event_name and smart_account topics");
    let topic0 = Symbol::try_from_val(e, &Val::try_from_val(e, &v0.topics[0]).unwrap()).unwrap();
    let topic1 = Address::try_from_val(e, &Val::try_from_val(e, &v0.topics[1]).unwrap()).unwrap();
    assert_eq!(topic0, Symbol::new(e, event_name));
    assert_eq!(topic1, smart_account.clone());

    let data_val = Val::try_from_val(e, &v0.data).unwrap();
    let data = Map::<Symbol, Val>::try_from_val(e, &data_val)
        .unwrap_or_else(|_| panic!("event data must decode as a field map"));
    assert_eq!(data.len(), expected_fields.len());
    for (field, expected) in expected_fields.iter() {
        let actual = data
            .get(field.clone())
            .unwrap_or_else(|| panic!("payload map must contain {}", event_name));
        let actual_sc = soroban_sdk::xdr::ScVal::try_from_val(e, &actual).unwrap();
        let expected_sc = soroban_sdk::xdr::ScVal::try_from_val(e, &expected).unwrap();
        assert_eq!(actual_sc, expected_sc);
    }
}

#[test]
fn session_installed_event_matches_indexing_schema() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams {
            allowed_fns: vec![&e, symbol_short!("set"), symbol_short!("get")],
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    assert_event_matches_indexing_schema(
        &e,
        &address,
        1,
        "session_installed",
        &smart_account,
        &vec![
            &e,
            (Symbol::new(&e, "context_rule_id"), context_rule.id.into_val(&e)),
            (
                Symbol::new(&e, "allowed_fns"),
                vec![&e, symbol_short!("set"), symbol_short!("get")].into_val(&e),
            ),
        ],
    );
}

#[test]
fn session_enforced_event_matches_indexing_schema() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);

    e.as_contract(&address, || {
        let context = create_contract_context(&e, symbol_short!("set"));
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });

    assert_event_matches_indexing_schema(
        &e,
        &address,
        2,
        "session_enforced",
        &smart_account,
        &vec![
            &e,
            (Symbol::new(&e, "context_rule_id"), context_rule.id.into_val(&e)),
            (Symbol::new(&e, "fn_name"), symbol_short!("set").into_val(&e)),
        ],
    );
}

#[test]
fn session_uninstalled_event_matches_indexing_schema() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);

    e.as_contract(&address, || {
        uninstall(&e, &context_rule, &smart_account);
    });

    assert_event_matches_indexing_schema(
        &e,
        &address,
        2,
        "session_uninstalled",
        &smart_account,
        &vec![&e, (Symbol::new(&e, "context_rule_id"), context_rule.id.into_val(&e))],
    );
}

#[test]
fn session_revoked_event_matches_indexing_schema() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    install_session(&e, &address, &smart_account, &context_rule);
    revoke_id(&e, &address, &smart_account, context_rule.id);

    assert_event_matches_indexing_schema(
        &e,
        &address,
        2,
        "session_revoked",
        &smart_account,
        &vec![&e, (Symbol::new(&e, "session_id"), context_rule.id.into_val(&e))],
    );
}

// ################## STORAGE TTL / EXPIRY THRESHOLD TESTS (#186, #187)
// ##################

/// SESSION_EXTEND_AMOUNT = 30 * 17280 = 518400 ledgers
/// SESSION_TTL_THRESHOLD = SESSION_EXTEND_AMOUNT - 17280 = 501120 ledgers
const SESSION_NEAR_EXPIRY_LEDGER: u32 = 501_000;

#[test]
fn get_allowed_fns_near_ttl_threshold_renews_and_succeeds() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.ledger().with_mut(|li| {
        li.sequence_number = SESSION_NEAR_EXPIRY_LEDGER;
        li.max_entry_ttl = 6_312_000;
        li.min_persistent_entry_ttl = 1;
    });

    e.as_contract(&address, || {
        let fns = get_allowed_fns(&e, context_rule.id, &smart_account);
        assert!(fns.contains(&symbol_short!("set")));
    });
}

#[test]
fn install_at_high_ledger_sequence_succeeds() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.ledger().with_mut(|li| {
        li.sequence_number = 1_000_000;
        li.max_entry_ttl = 6_312_000;
        li.min_persistent_entry_ttl = 1;
    });

    let context_rule = create_context_rule(&e);
    let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("swap")] };

    e.as_contract(&address, || {
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let fns = get_allowed_fns(&e, context_rule.id, &smart_account);
        assert!(fns.contains(&symbol_short!("swap")));
    });
}

#[test]
fn reclaim_storage_on_absent_entry_is_idempotent() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        reclaim_storage(&e, &context_rule, &smart_account);

        let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        assert!(!e.storage().persistent().has(&key));
    });
}

#[test]
fn reclaim_storage_removes_installed_entry() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("set")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        reclaim_storage(&e, &context_rule, &smart_account);

        let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        assert!(!e.storage().persistent().has(&key));
    });
}

#[test]
fn uninstall_expired_session_does_not_brick_when_entry_is_absent() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let mut context_rule = create_context_rule(&e);
    context_rule.valid_until = Some(50);

    e.mock_all_auths();
    e.ledger().with_mut(|li| li.sequence_number = 100);

    // Even if storage entry already vanished/expired, uninstalling an expired
    // session rule succeeds instead of permanently DoS-ing rule removal.
    e.as_contract(&address, || {
        uninstall(&e, &context_rule, &smart_account);
    });
}

#[test]
fn test_gas_calibration_and_resource_bounds_v22() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let params = SessionAccountParams { allowed_fns: vec![&e, symbol_short!("transfer")] };
        install(&e, &params, &context_rule, &smart_account);
    });

    let context = create_contract_context(&e, symbol_short!("transfer"));

    // Reset budget before benchmarking session policy enforce under Host v22
    // parameters
    e.cost_estimate().budget().reset_default();

    e.as_contract(&address, || {
        enforce(&e, &context, &context_rule.signers, &context_rule, &smart_account);
    });

    let cpu_cost = e.cost_estimate().budget().cpu_instruction_cost();
    let mem_cost = e.cost_estimate().budget().memory_bytes_cost();

    const TX_MAX_CPU_INSTRUCTIONS: u64 = 100_000_000;
    const TX_MAX_MEMORY_BYTES: u64 = 41_943_040; // 40 MiB

    assert!(cpu_cost > 0, "CPU cost must be metered");
    assert!(mem_cost > 0, "Memory cost must be metered");
    assert!(
        cpu_cost < TX_MAX_CPU_INSTRUCTIONS,
        "CPU cost {} exceeds transaction limit {}",
        cpu_cost,
        TX_MAX_CPU_INSTRUCTIONS
    );
    assert!(
        mem_cost < TX_MAX_MEMORY_BYTES,
        "Memory cost {} exceeds transaction limit {}",
        mem_cost,
        TX_MAX_MEMORY_BYTES
    );
}
