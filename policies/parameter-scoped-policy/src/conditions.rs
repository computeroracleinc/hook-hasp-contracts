//! # Parameter Scoped Policy Module
//!
//! This policy restricts a context rule's signers to specific parameter values
//! when invoking a contract function. Each [`Condition`] is `(arg_index,
//! operator, expected_value)` — it pulls the real argument at `arg_index` out
//! of the actual call and compares it against `expected_value`. Conditions
//! are configured per function name; calling a function with no configured
//! conditions is rejected outright, not silently allowed through — so
//! installing this policy also acts as its own function allowlist, on top of
//! whatever `session-policy` separately allows for the same context rule.
//!
//! ## Why this is useful: two motivating examples
//!
//! - **Spender pinning.** SEP-41's `approve(from, spender, amount,
//!   expiration_ledger)` lets a session key hand another contract permission to
//!   move tokens on the account's behalf. A compromised or misbehaving session
//!   key with unrestricted `approve` access could approve an
//!   attacker-controlled address for the full balance. Pinning `spender` —
//!   `Condition { arg_index: 1, operator: Eq, expected_value: Addr(known_dex)
//!   }` — means the account will only ever authorize an `approve` naming that
//!   one trusted address, no matter what the session key is told to do.
//! - **Amount floor scoping.** A DEX `swap(..., min_amount_out, ...)` call's
//!   `min_amount_out` is slippage protection — set it too low (or to zero) and
//!   the swap is exposed to a sandwich attack. Scoping it — `Condition {
//!   arg_index: N, operator: Gte, expected_value: I128(floor) }` — means the
//!   account refuses to authorize a swap whose stated minimum return falls
//!   below a floor fixed at install time, regardless of what a buggy or
//!   malicious caller tries to submit.

use soroban_sdk::{
    auth::{Context, ContractContext},
    contracterror, contractevent, contracttype, panic_with_error, Address, Env, Map, Symbol,
    TryIntoVal, Val, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Operator {
    Eq = 0,
    Neq = 1,
    Gt = 2,
    Gte = 3,
    Lt = 4,
    Lte = 5,
}

/// Explicit types supported for parameter condition checks.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum ExpectedValue {
    U32(u32),
    I32(i32),
    U64(u64),
    I64(i64),
    U128(u128),
    I128(i128),
    Sym(Symbol),
    Addr(Address),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Condition {
    pub arg_index: u32,
    pub operator: Operator,
    pub expected_value: ExpectedValue,
}

#[contractevent]
#[derive(Clone)]
pub struct ConditionsEnforced {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub fn_name: Symbol,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct ConditionsInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct ConditionsUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ParameterScopedAccountParams {
    pub conditions: Map<Symbol, Vec<Condition>>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ParameterScopedData {
    pub conditions: Map<Symbol, Vec<Condition>>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum ParameterScopedError {
    SmartAccountNotInstalled = 1,
    OnlyCallContractAllowed = 2,
    InvalidConditions = 3,
    MethodNotAllowed = 4,
    ConditionFailed = 5,
    AlreadyInstalled = 6,
    ArgumentIndexOutOfBounds = 7,
}

#[contracttype]
pub enum ParameterScopedStorageKey {
    AccountContext(Address, u32),
}

const DAY_IN_LEDGERS: u32 = 17280;
pub const PARAMETER_SCOPED_EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
pub const PARAMETER_SCOPED_TTL_THRESHOLD: u32 = PARAMETER_SCOPED_EXTEND_AMOUNT - DAY_IN_LEDGERS;
pub const MAX_FNS: u32 = 10;
pub const MAX_CONDITIONS_PER_FN: u32 = 5;

pub fn emit_conditions_enforced(
    e: &Env,
    smart_account: Address,
    context_rule_id: u32,
    fn_name: Symbol,
) {
    ConditionsEnforced { smart_account, context_rule_id, fn_name }.publish(e);
}

pub fn emit_conditions_installed(e: &Env, smart_account: Address, context_rule_id: u32) {
    ConditionsInstalled { smart_account, context_rule_id }.publish(e);
}

pub fn emit_conditions_uninstalled(e: &Env, smart_account: Address, context_rule_id: u32) {
    ConditionsUninstalled { smart_account, context_rule_id }.publish(e);
}

/// Reads the stored conditions for a `(smart_account, context_rule)` pair,
/// refreshing the entry's TTL.
///
/// The TTL refresh runs on every successful read, including this
/// unauthenticated public view. That is intentional and consistent with the
/// other policy crates: it only prolongs an already-installed entry — the
/// caller pays the fee, no state is created or mutated, and `install` /
/// `enforce` / `uninstall` stay gated by `smart_account.require_auth()`.
/// Storage expiry is not a security boundary here.
pub fn get_conditions(
    e: &Env,
    context_rule_id: u32,
    smart_account: &Address,
) -> Map<Symbol, Vec<Condition>> {
    let key = ParameterScopedStorageKey::AccountContext(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get::<_, ParameterScopedData>(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(
                &key,
                PARAMETER_SCOPED_TTL_THRESHOLD,
                PARAMETER_SCOPED_EXTEND_AMOUNT,
            );
        })
        .map(|data| data.conditions)
        .unwrap_or_else(|| panic_with_error!(e, ParameterScopedError::SmartAccountNotInstalled))
}

/// Reads V2 arg conditions for a `(smart_account, context_rule)` pair,
/// refreshing the entry's TTL.
pub fn get_arg_conditions(
    e: &Env,
    context_rule_id: u32,
    smart_account: &Address,
) -> Map<Symbol, Vec<ArgCondition>> {
    let key =
        ParameterScopedStorageKey::AccountContextV2(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get::<_, ParameterScopedAccountParamsV2>(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(
                &key,
                PARAMETER_SCOPED_TTL_THRESHOLD,
                PARAMETER_SCOPED_EXTEND_AMOUNT,
            );
        })
        .map(|data| data.conditions)
        .unwrap_or_else(|| panic_with_error!(e, ParameterScopedError::SmartAccountNotInstalled))
}

/// Validates an [`ArgPredicate`] at install/update time.
///
/// Panics with the appropriate error code for:
/// - `RangeI128(min, max)` where `min > max` → [`ParameterScopedError::InvalidRange`]
/// - `InAddressSet` with 0 elements → [`ParameterScopedError::EmptyAddressSet`]
/// - `InAddressSet` with more than [`MAX_PREDICATE_SET_SIZE`] elements →
///   [`ParameterScopedError::AddressSetTooLarge`]
fn validate_predicate(e: &Env, predicate: &ArgPredicate) {
    match predicate {
        ArgPredicate::RangeI128(min, max) => {
            if min > max {
                panic_with_error!(e, ParameterScopedError::InvalidRange)
            }
        }
        ArgPredicate::InAddressSet(set) => {
            if set.is_empty() {
                panic_with_error!(e, ParameterScopedError::EmptyAddressSet)
            }
            if set.len() > MAX_PREDICATE_SET_SIZE {
                panic_with_error!(e, ParameterScopedError::AddressSetTooLarge)
            }
        }
        _ => {}
    }
}

/// Evaluates an [`ArgPredicate`] against `actual_arg`.
///
/// Returns `true` when the predicate passes, `false` for a type mismatch (the
/// caller should then panic with [`ParameterScopedError::ArgumentTypeMismatch`]
/// for numeric/address predicates), and panics with
/// [`ParameterScopedError::ArgumentTypeMismatch`] directly for the
/// `InAddressSet` variant when the argument cannot be decoded as an
/// [`Address`].
fn evaluate_predicate(e: &Env, actual_arg: &Val, predicate: &ArgPredicate) -> bool {
    match predicate {
        ArgPredicate::Eq(expected) => match expected {
            ExpectedValue::U32(v) => compare_ord(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::I32(v) => compare_ord(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::U64(v) => compare_ord(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::I64(v) => compare_ord(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::U128(v) => compare_ord(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::I128(v) => compare_ord(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::Sym(v) => compare_eq(e, actual_arg, v, &Operator::Eq),
            ExpectedValue::Addr(v) => compare_eq(e, actual_arg, v, &Operator::Eq),
        },
        ArgPredicate::NotEq(expected) => match expected {
            ExpectedValue::U32(v) => compare_ord(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::I32(v) => compare_ord(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::U64(v) => compare_ord(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::I64(v) => compare_ord(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::U128(v) => compare_ord(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::I128(v) => compare_ord(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::Sym(v) => compare_eq(e, actual_arg, v, &Operator::Neq),
            ExpectedValue::Addr(v) => compare_eq(e, actual_arg, v, &Operator::Neq),
        },
        ArgPredicate::MinI128(min) => {
            let Ok(actual) = actual_arg.try_into_val(e) else {
                panic_with_error!(e, ParameterScopedError::ArgumentTypeMismatch)
            };
            let actual: i128 = actual;
            actual >= *min
        }
        ArgPredicate::MaxI128(max) => {
            let Ok(actual) = actual_arg.try_into_val(e) else {
                panic_with_error!(e, ParameterScopedError::ArgumentTypeMismatch)
            };
            let actual: i128 = actual;
            actual <= *max
        }
        ArgPredicate::RangeI128(min, max) => {
            let Ok(actual) = actual_arg.try_into_val(e) else {
                panic_with_error!(e, ParameterScopedError::ArgumentTypeMismatch)
            };
            let actual: i128 = actual;
            actual >= *min && actual <= *max
        }
        ArgPredicate::MinU64(min) => {
            let Ok(actual) = actual_arg.try_into_val(e) else {
                panic_with_error!(e, ParameterScopedError::ArgumentTypeMismatch)
            };
            let actual: u64 = actual;
            actual >= *min
        }
        ArgPredicate::MaxU64(max) => {
            let Ok(actual) = actual_arg.try_into_val(e) else {
                panic_with_error!(e, ParameterScopedError::ArgumentTypeMismatch)
            };
            let actual: u64 = actual;
            actual <= *max
        }
        ArgPredicate::InAddressSet(set) => {
            let Ok(actual) = actual_arg.try_into_val(e) else {
                panic_with_error!(e, ParameterScopedError::ArgumentTypeMismatch)
            };
            let actual: Address = actual;
            set.contains(&actual)
        }
    }
}

/// Installs V2 arg-predicate conditions for the given `(smart_account,
/// context_rule)` pair.
///
/// Panics with [`ParameterScopedError::AlreadyInstalled`] if V2 conditions
/// are already present for this pair. Validates all predicates at install
/// time (see [`validate_predicate`]).
pub fn install_arg_conditions(
    e: &Env,
    params: &ParameterScopedAccountParamsV2,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    smart_account.require_auth();

    if !matches!(context_rule.context_type, ContextRuleType::CallContract(_)) {
        panic_with_error!(e, ParameterScopedError::OnlyCallContractAllowed)
    }

    if params.conditions.is_empty() || params.conditions.len() > MAX_FNS {
        panic_with_error!(e, ParameterScopedError::InvalidConditions)
    }

    for (_, fn_conditions) in params.conditions.iter() {
        if fn_conditions.is_empty() || fn_conditions.len() > MAX_ARG_CONDITIONS_PER_FN {
            panic_with_error!(e, ParameterScopedError::InvalidConditions)
        }
        for arg_cond in fn_conditions.iter() {
            validate_predicate(e, &arg_cond.predicate);
        }
    }

    let key =
        ParameterScopedStorageKey::AccountContextV2(smart_account.clone(), context_rule.id);
    if e.storage().persistent().has(&key) {
        panic_with_error!(e, ParameterScopedError::AlreadyInstalled)
    }

    e.storage().persistent().set(&key, params);
    e.storage().persistent().extend_ttl(
        &key,
        PARAMETER_SCOPED_TTL_THRESHOLD,
        PARAMETER_SCOPED_EXTEND_AMOUNT,
    );
    emit_conditions_installed(e, smart_account.clone(), context_rule.id);
}

/// Checks whether the given `(fn_name, args)` tuple satisfies the stored V2
/// arg conditions for `(smart_account, context_rule_id)`.
///
/// Returns `true` if all predicates pass, `false` if the V2 entry is absent,
/// and panics with the appropriate error on any predicate failure or type
/// mismatch.
pub fn check_policy(
    e: &Env,
    context_rule_id: u32,
    smart_account: &Address,
    fn_name: &Symbol,
    args: &Vec<Val>,
) -> bool {
    let key =
        ParameterScopedStorageKey::AccountContextV2(smart_account.clone(), context_rule_id);
    let maybe_params = e
        .storage()
        .persistent()
        .get::<_, ParameterScopedAccountParamsV2>(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(
                &key,
                PARAMETER_SCOPED_TTL_THRESHOLD,
                PARAMETER_SCOPED_EXTEND_AMOUNT,
            );
        });

    let Some(params) = maybe_params else {
        return false;
    };

    let Some(fn_conditions) = params.conditions.get(fn_name.clone()) else {
        return false;
    };

    for arg_cond in fn_conditions.iter() {
        if arg_cond.arg_index >= args.len() {
            panic_with_error!(e, ParameterScopedError::ArgumentIndexOutOfBounds)
        }
        let actual_arg = args.get(arg_cond.arg_index).unwrap_or_else(|| {
            panic_with_error!(e, ParameterScopedError::ArgumentIndexOutOfBounds)
        });
        if !evaluate_predicate(e, &actual_arg, &arg_cond.predicate) {
            panic_with_error!(e, ParameterScopedError::ConditionFailed)
        }
    }
    true
}

/// Converts `actual_arg` to `T` and evaluates `operator` against `expected`.
/// Covers all six ordered numeric [`ExpectedValue`] variants — `PartialOrd`'s
/// supertrait bound on `PartialEq` gives us `Eq`/`Neq` for free alongside the
/// ordering comparisons. Returns `false` (rather than propagating an error)
/// when `actual_arg` isn't actually a `T` — a type mismatch fails the
/// condition instead of panicking.
fn compare_ord<T>(e: &Env, actual_arg: &Val, expected: &T, operator: &Operator) -> bool
where
    T: PartialOrd,
    Val: TryIntoVal<Env, T>,
{
    let Ok(actual) = actual_arg.try_into_val(e) else {
        return false;
    };
    let actual: T = actual;
    match operator {
        Operator::Eq => actual == *expected,
        Operator::Neq => actual != *expected,
        Operator::Gt => actual > *expected,
        Operator::Gte => actual >= *expected,
        Operator::Lt => actual < *expected,
        Operator::Lte => actual <= *expected,
    }
}

/// Same conversion/mismatch handling as [`compare_ord`], for the
/// [`ExpectedValue`] variants (`Sym`, `Addr`) that only support equality —
/// `install` already rejects any other operator paired with these, but
/// `Gt`/`Gte`/`Lt`/`Lte` still need a defined (rejecting) fallback here.
fn compare_eq<T>(e: &Env, actual_arg: &Val, expected: &T, operator: &Operator) -> bool
where
    T: PartialEq,
    Val: TryIntoVal<Env, T>,
{
    let Ok(actual) = actual_arg.try_into_val(e) else {
        return false;
    };
    let actual: T = actual;
    match operator {
        Operator::Eq => actual == *expected,
        Operator::Neq => actual != *expected,
        _ => false,
    }
}

pub fn enforce(
    e: &Env,
    context: &Context,
    authenticated_signers: &Vec<Signer>,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    smart_account.require_auth();

    if authenticated_signers.is_empty() {
        panic_with_error!(e, ParameterScopedError::MethodNotAllowed)
    }

    let configured_fns = get_conditions(e, context_rule.id, smart_account);

    match context {
        Context::Contract(ContractContext { fn_name, args, .. }) => {
            let fn_conditions = configured_fns
                .get(fn_name.clone())
                .unwrap_or_else(|| panic_with_error!(e, ParameterScopedError::MethodNotAllowed));

            for cond in fn_conditions.into_iter() {
                if cond.arg_index >= args.len() {
                    panic_with_error!(e, ParameterScopedError::ArgumentIndexOutOfBounds)
                }

                let actual_arg = args.get(cond.arg_index).unwrap_or_else(|| {
                    panic_with_error!(e, ParameterScopedError::ArgumentIndexOutOfBounds)
                });

                let passed = match &cond.expected_value {
                    ExpectedValue::U32(expected) => {
                        compare_ord(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::I32(expected) => {
                        compare_ord(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::U64(expected) => {
                        compare_ord(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::I64(expected) => {
                        compare_ord(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::U128(expected) => {
                        compare_ord(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::I128(expected) => {
                        compare_ord(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::Sym(expected) => {
                        compare_eq(e, &actual_arg, expected, &cond.operator)
                    }
                    ExpectedValue::Addr(expected) => {
                        compare_eq(e, &actual_arg, expected, &cond.operator)
                    }
                };

                if !passed {
                    panic_with_error!(e, ParameterScopedError::ConditionFailed);
                }
            }

            // Also evaluate any V2 arg-predicate conditions stored for this rule,
            // if present.
            let v2_key = ParameterScopedStorageKey::AccountContextV2(
                smart_account.clone(),
                context_rule.id,
            );
            if let Some(v2_params) = e
                .storage()
                .persistent()
                .get::<_, ParameterScopedAccountParamsV2>(&v2_key)
            {
                e.storage().persistent().extend_ttl(
                    &v2_key,
                    PARAMETER_SCOPED_TTL_THRESHOLD,
                    PARAMETER_SCOPED_EXTEND_AMOUNT,
                );

                if let Some(fn_conditions_v2) = v2_params.conditions.get(fn_name.clone()) {
                    for arg_cond in fn_conditions_v2.iter() {
                        if arg_cond.arg_index >= args.len() {
                            panic_with_error!(e, ParameterScopedError::ArgumentIndexOutOfBounds)
                        }
                        let actual_arg = args.get(arg_cond.arg_index).unwrap_or_else(|| {
                            panic_with_error!(e, ParameterScopedError::ArgumentIndexOutOfBounds)
                        });
                        if !evaluate_predicate(e, &actual_arg, &arg_cond.predicate) {
                            panic_with_error!(e, ParameterScopedError::ConditionFailed)
                        }
                    }
                }
            }

            emit_conditions_enforced(e, smart_account.clone(), context_rule.id, fn_name.clone());
        }
        _ => panic_with_error!(e, ParameterScopedError::MethodNotAllowed),
    }
}

pub fn install(
    e: &Env,
    params: &ParameterScopedAccountParams,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    smart_account.require_auth();

    if !matches!(context_rule.context_type, ContextRuleType::CallContract(_)) {
        panic_with_error!(e, ParameterScopedError::OnlyCallContractAllowed)
    }

    if params.conditions.is_empty() || params.conditions.len() > MAX_FNS {
        panic_with_error!(e, ParameterScopedError::InvalidConditions)
    }

    for (_, fn_conditions) in params.conditions.iter() {
        if fn_conditions.is_empty() || fn_conditions.len() > MAX_CONDITIONS_PER_FN {
            panic_with_error!(e, ParameterScopedError::InvalidConditions)
        }

        // Validate operator compatibility
        for cond in fn_conditions.iter() {
            match cond.expected_value {
                ExpectedValue::Sym(_) | ExpectedValue::Addr(_)
                    if cond.operator != Operator::Eq && cond.operator != Operator::Neq =>
                {
                    panic_with_error!(e, ParameterScopedError::InvalidConditions)
                }
                _ => {}
            }
        }
    }

    let key = ParameterScopedStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    if e.storage().persistent().has(&key) {
        panic_with_error!(e, ParameterScopedError::AlreadyInstalled)
    }

    let data = ParameterScopedData { conditions: params.conditions.clone() };
    e.storage().persistent().set(&key, &data);
    e.storage().persistent().extend_ttl(
        &key,
        PARAMETER_SCOPED_TTL_THRESHOLD,
        PARAMETER_SCOPED_EXTEND_AMOUNT,
    );
    emit_conditions_installed(e, smart_account.clone(), context_rule.id);
}

pub fn uninstall(e: &Env, context_rule: &ContextRule, smart_account: &Address) {
    smart_account.require_auth();
    let key = ParameterScopedStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    if !e.storage().persistent().has(&key) {
        panic_with_error!(e, ParameterScopedError::SmartAccountNotInstalled)
    }
    e.storage().persistent().remove(&key);
    emit_conditions_uninstalled(e, smart_account.clone(), context_rule.id);
}

/// Reclaims all persistent storage associated with the parameter-scoped policy
/// for the given smart account and context rule. Unlike [`uninstall`], this is
/// idempotent: it succeeds even when the entry is already absent or has
/// expired, allowing users to reclaim storage rent without a live entry.
/// Requires authorization from the smart account.
pub fn reclaim_storage(e: &Env, context_rule: &ContextRule, smart_account: &Address) {
    smart_account.require_auth();
    let key = ParameterScopedStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    e.storage().persistent().remove(&key);
}
