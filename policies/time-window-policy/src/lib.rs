//! # Time-Window Policy
//!
//! Restricts smart account invocations to configured UTC hours and weekdays.
//! For example: "allow calls only Monday–Friday between 08:00 and 18:00 UTC".
//!
//! ## How it works
//!
//! - `set_time_window` — upsert that installs or updates config for a
//!   `(smart_account, context_rule_id)` pair. Requires auth from the account.
//! - `install` (Policy trait) — delegates to `set_time_window`.
//! - `enforce` — derives weekday and second-of-day from `e.ledger().timestamp()`
//!   via integer arithmetic, rejects calls outside the window.
//! - `check_policy` — read-only preflight returning whether the current
//!   timestamp would pass.
//! - `reclaim_storage` — idempotent storage-rent recovery.
//!
//! ## Time arithmetic
//!
//! Weekday and time-of-day come from the Unix timestamp using only integer
//! division and modulo — no floating-point, no external crates.
//!
//! 1970-01-01 was Thursday. On the Mon=0 basis Thursday = 3, so
//! `weekday = (days_since_epoch + 3) % 7`.
//!
//! Overnight windows (e.g. 22:00–06:00) are supported: when
//! `start_sec_utc > end_sec_utc` the window wraps across midnight.
#![no_std]

mod time_window;

pub use time_window::{
    TimeWindowAccountParams, TimeWindowData, TimeWindowError, TimeWindowStorageKey,
};

use soroban_sdk::{auth::Context, contract, contractimpl, Address, Env, Vec};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, Signer},
};

#[contract]
pub struct TimeWindowPolicy;

#[contractimpl]
impl Policy for TimeWindowPolicy {
    type AccountParams = TimeWindowAccountParams;

    fn install(
        e: &Env,
        install_params: Self::AccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        time_window::install(e, &install_params, &context_rule, &smart_account)
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        time_window::uninstall(e, &context_rule, &smart_account)
    }

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        time_window::enforce(e, &context, &authenticated_signers, &context_rule, &smart_account)
    }
}

#[contractimpl]
impl TimeWindowPolicy {
    /// Installs or updates the time-window configuration for a
    /// `(smart_account, context_rule_id)` pair. Requires auth from the account.
    pub fn set_time_window(
        e: &Env,
        params: TimeWindowAccountParams,
        context_rule_id: u32,
        smart_account: Address,
    ) {
        time_window::set_time_window(e, &params, context_rule_id, &smart_account)
    }

    /// Returns the stored configuration for a smart account and context rule.
    pub fn get_time_window_data(
        e: &Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> TimeWindowData {
        time_window::get_time_window_data(e, context_rule_id, &smart_account)
    }

    /// Returns `true` if the current ledger timestamp is inside the configured
    /// window without mutating state.
    pub fn check_policy(e: &Env, context_rule_id: u32, smart_account: Address) -> bool {
        time_window::check_policy(e, context_rule_id, &smart_account)
    }

    /// Idempotent storage-rent recovery. Requires auth from the account.
    pub fn reclaim_storage(e: &Env, context_rule: ContextRule, smart_account: Address) {
        time_window::reclaim_storage(e, &context_rule, &smart_account)
    }
}

#[cfg(test)]
mod test;
