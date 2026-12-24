//! Simple (unweighted) M-of-N threshold policy for Latch smart accounts.
//!
//! Attach this policy to a context rule to require that at least `threshold`
//! of its signers authenticate before an action is authorized — a standard
//! M-of-N multisig, with every signer counting equally (contrast with
//! `weighted-threshold-policy`, where some signers can outweigh others).
//!
//! This is a thin `#[contract]` wrapper around OZ's `simple_threshold` policy
//! (`stellar_accounts::policies::simple_threshold`) — all real logic lives
//! upstream, this crate only supplies the deployable contract shell the
//! factory and smart accounts can actually install and call.
//!
//! # How it works
//!
//! - `install` — called once per `(smart_account, context_rule)` pair, with a
//!   `threshold` (the number of signers required). Rejects `threshold == 0` or
//!   `threshold > ` the rule's current signer count.
//! - `enforce` — called during authorization; counts how many of the rule's
//!   signers actually authenticated for this call, and panics unless that count
//!   is `>= threshold`.
//! - `set_threshold` / `get_threshold` — read or change the stored threshold
//!   after installation.
//! - `validate_quorum_reachability` — read-only health check comparing the
//!     stored threshold against the signer count of the rule it is invoked
//!     with, so administrators can detect signer-set divergence before it
//!     bricks or silently weakens the quorum.
//! - `uninstall` — removes the stored threshold entirely.
//!
//! # Security Warning: Signer Set Divergence
//!
//! The threshold is validated against the signer count only at install time.
//! It is **not automatically updated** when signers are later added to or
//! removed from the account's `ContextRule`. Left unattended, this causes:
//!
//! - **DoS**: removing signers can drop the count below the stored threshold,
//!   permanently blocking any action this policy governs until the threshold is
//!   lowered.
//! - **Silent security degradation**: adding signers without raising the
//!   threshold quietly turns a strict N-of-N into a weaker N-of-(N+M).
//!
//! Two mitigations ship in this wrapper:
//!
//! - `validate_quorum_reachability` returns whether the stored threshold is
//!   still satisfiable by the signers of the rule passed in — call it with the
//!   post-change rule after any signer add/remove to detect divergence.
//! - `set_threshold` guards divergence itself: it rejects thresholds that are
//!   zero or that exceed the signer count of the rule it is invoked with (with
//!   the local `ThresholdPolicyError::InvalidThreshold` code), and emits a
//!   `ThresholdQuorumUpdated` event carrying the new threshold plus the number
//!   of signers still reachable, so indexers can alert on quorum drift.
//!
//! Whoever administers signer changes on an account using this policy should
//! still call `set_threshold` in the same transaction — before removing
//! signers, or after adding them. See OZ's `simple_threshold` module docs for
//! the full writeup and worked examples.
#![no_std]

use soroban_sdk::{
    auth::Context, contract, contracterror, contractevent, contractimpl, panic_with_error, Address,
    Env, Vec,
};
use stellar_accounts::{
    policies::{simple_threshold, simple_threshold::SimpleThresholdAccountParams, Policy},
    smart_account::{ContextRule, Signer},
};

// ── Errors ────────────────────────────────────────────────────────────────────

/// Wrapper-level error codes for the threshold policy shell.
///
/// Numbering starts fresh at `1`, keeping clear of the upstream
/// `simple_threshold` codes (3200–3203).
#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum ThresholdPolicyError {
    /// A `set_threshold` call supplied a threshold of zero, or one that
    /// exceeds the signer count of the context rule it was invoked with.
    InvalidThreshold = 1,
}

// ── Events ────────────────────────────────────────────────────────────────────

/// Emitted after every successful `set_threshold`, carrying the new threshold
/// and the number of signers still reachable in the invoked context rule.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ThresholdQuorumUpdated {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub threshold: u32,
    pub reachable_signers: u32,
}

#[contract]
pub struct ThresholdPolicy;

#[contractimpl]
impl Policy for ThresholdPolicy {
    type AccountParams = SimpleThresholdAccountParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        simple_threshold::enforce(
            e,
            &context,
            &authenticated_signers,
            &context_rule,
            &smart_account,
        )
    }

    fn install(
        e: &Env,
        install_params: Self::AccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        simple_threshold::install(e, &install_params, &context_rule, &smart_account)
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        simple_threshold::uninstall(e, &context_rule, &smart_account)
    }
}

#[contractimpl]
impl ThresholdPolicy {
    pub fn get_threshold(e: &Env, context_rule_id: u32, smart_account: Address) -> u32 {
        simple_threshold::get_threshold(e, context_rule_id, &smart_account)
    }

    /// Read-only quorum health check: reports whether the stored threshold
    /// for `(smart_account, context_rule.id)` can still be met by the signers
    /// of the `context_rule` passed in. Pass the post-change rule after any
    /// signer add/remove to detect signer-set divergence.
    ///
    /// Panics with the upstream `simple_threshold` error `#3200`
    /// (`SmartAccountNotInstalled`) when no threshold is installed for the
    /// `(smart_account, rule id)` pair.
    pub fn validate_quorum_reachability(
        e: &Env,
        context_rule: ContextRule,
        smart_account: Address,
    ) -> bool {
        let threshold = simple_threshold::get_threshold(e, context_rule.id, &smart_account);
        threshold > 0 && threshold <= context_rule.signers.len()
    }

    /// Changes the stored threshold, guarding against signer-set divergence
    /// relative to the rule it is invoked with and emitting
    /// [`ThresholdQuorumUpdated`] on success.
    ///
    /// Panics with [`ThresholdPolicyError::InvalidThreshold`] (`#1`) when
    /// `threshold` is zero or exceeds `context_rule.signers.len()`. Upstream
    /// `#3201` (`InvalidThreshold`) remains reachable through `install` and
    /// through paths that do not carry a rule's signer list.
    pub fn set_threshold(
        e: Env,
        threshold: u32,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        if threshold == 0 || threshold > context_rule.signers.len() {
            panic_with_error!(&e, ThresholdPolicyError::InvalidThreshold);
        }

        simple_threshold::set_threshold(&e, threshold, &context_rule, &smart_account);

        ThresholdQuorumUpdated {
            smart_account: smart_account.clone(),
            context_rule_id: context_rule.id,
            threshold,
            reachable_signers: context_rule.signers.len(),
        }
        .publish(&e);
    }
}

#[cfg(test)]
mod boundary_test;
