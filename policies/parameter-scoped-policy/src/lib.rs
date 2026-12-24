#![no_std]

mod conditions;

pub use conditions::{
    ArgCondition, ArgPredicate, Condition, ExpectedValue, Operator, ParameterScopedAccountParams,
    ParameterScopedAccountParamsV2, ParameterScopedData, ParameterScopedError,
    ParameterScopedStorageKey, MAX_PREDICATE_SET_SIZE,
};
use soroban_sdk::{auth::Context, contract, contractimpl, Address, Env, Map, Symbol, Val, Vec};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, Signer},
};

#[contract]
pub struct ParameterScopedPolicy;

#[contractimpl]
impl Policy for ParameterScopedPolicy {
    type AccountParams = ParameterScopedAccountParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        conditions::enforce(e, &context, &authenticated_signers, &context_rule, &smart_account)
    }

    fn install(
        e: &Env,
        install_params: Self::AccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        conditions::install(e, &install_params, &context_rule, &smart_account)
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        conditions::uninstall(e, &context_rule, &smart_account)
    }
}

#[contractimpl]
impl ParameterScopedPolicy {
    pub fn get_conditions(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> Map<Symbol, Vec<Condition>> {
        conditions::get_conditions(e, context_rule_id, &smart_account)
    }

    /// Reclaims all persistent storage for the given smart account and context
    /// rule. Idempotent — succeeds even when the entry is already absent or
    /// expired. Requires authorization from the smart account.
    pub fn reclaim_storage(e: &Env, context_rule: ContextRule, smart_account: Address) {
        conditions::reclaim_storage(e, &context_rule, &smart_account)
    }

    /// Installs V2 arg-predicate conditions for the given `(smart_account,
    /// context_rule)` pair. Requires authorization from the smart account.
    pub fn set_arg_conditions(
        e: &Env,
        params: ParameterScopedAccountParamsV2,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        conditions::install_arg_conditions(e, &params, &context_rule, &smart_account)
    }

    /// Returns the stored V2 arg conditions for `(context_rule_id,
    /// smart_account)`, refreshing the entry's TTL.
    pub fn get_arg_conditions(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> Map<Symbol, Vec<ArgCondition>> {
        conditions::get_arg_conditions(e, context_rule_id, &smart_account)
    }

    /// Dry-run predicate check: returns `true` when all V2 predicates for
    /// `fn_name` pass against `args`, `false` when no V2 entry exists for
    /// the pair. Panics on any predicate failure or type mismatch.
    pub fn check_policy(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
        fn_name: Symbol,
        args: Vec<Val>,
    ) -> bool {
        conditions::check_policy(e, context_rule_id, &smart_account, &fn_name, &args)
    }
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod boundary_test;
#[cfg(test)]
mod predicate_test;
