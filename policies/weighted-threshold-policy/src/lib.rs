//! Weighted M-of-N threshold policy for Latch smart accounts.
//!
//! Like `threshold-policy`, but signers aren't equal: each signer in a
//! context rule is assigned an individual weight, and authorization
//! requires the *sum* of authenticated signers' weights to reach a minimum
//! threshold — not just a headcount. This lets some signers outweigh
//! others, e.g. CEO=100, CTO=75, CFO=75, threshold=150 requires either the
//! CEO plus anyone else, or both the CTO and CFO together.
//!
//! This is a thin `#[contract]` wrapper around OZ's `weighted_threshold`
//! policy (`stellar_accounts::policies::weighted_threshold`) — all real
//! logic lives upstream, this crate only supplies the deployable contract
//! shell the factory and smart accounts can actually install and call.
//!
//! # How it works
//!
//! - `install` — called once per `(smart_account, context_rule)` pair, with a
//!   signer→weight map and a `threshold`. Rejects `threshold == 0` or a
//!   threshold that exceeds the sum of all configured weights.
//! - `enforce` — called during authorization; sums the weights of the signers
//!   who actually authenticated for this call (unweighted/unknown signers
//!   contribute 0), and panics unless that sum is `>= threshold`.
//! - `validate_quorum_reachability` — read-only health check returning a
//!   [`QuorumHealthReport`] describing how much of the configured weight is
//!   still attached to signers present in the invoked rule, how many stored
//!   weights are orphaned, and whether the stored threshold remains
//!   reachable from that reachable weight alone.
//! - `set_signer_weight` / `get_signer_weights` — read or change one signer's
//!   weight after installation, guarded so the change cannot make the stored
//!   threshold unreachable from the invoked rule's signers.
//! - `set_threshold` / `get_threshold` — read or change the stored threshold
//!   after installation, guarded against thresholds unreachable from the
//!   weight still attached to the invoked rule's signers.
//! - `prune_orphaned_weights` — authorized maintenance entry point that
//!   rewrites the stored weights map without entries for signers no longer
//!   present in the invoked rule, preserving the stored threshold.
//! - `uninstall` — removes all stored weights and the threshold.
//!
//! # Security Warning: Signer Set Divergence
//!
//! Signer weights and the threshold are validated against each other at
//! install time and after every dynamic update (`set_signer_weight` and
//! `set_threshold`). Neither is **automatically updated** when signers are
//! later added to or removed from the account's `ContextRule`. Left unattended,
//! this causes:
//!
//! - **DoS**: removing a heavily-weighted signer can drop total available
//!   weight below the stored threshold, permanently blocking any action this
//!   policy governs until the threshold is lowered.
//! - **Silent security degradation**: adding signers without assigning them
//!   weight contributes 0 by default (harmless but confusing); adding weighted
//!   signers without raising the threshold quietly weakens a 150-of-250
//!   multisig into e.g. 150-of-350.
//!
//! This wrapper ships dedicated synchronization health checks on top of the
//! upstream policy:
//!
//! - `validate_quorum_reachability` returns a [`QuorumHealthReport`] whose
//!   `active_total_weight` counts only weights attached to signers present in
//!   the invoked rule, whose `orphaned_weight_count` counts stored weight
//!   entries whose signer no longer appears in that rule, and whose
//!   `is_reachable` states whether the stored threshold can still be met from
//!   the active weight alone. Invoke it with the post-change rule after any
//!   signer add/remove to detect divergence before it bricks the quorum.
//! - `set_threshold` and `set_signer_weight` are reachability-aware: they
//!   reject (with the local `WeightedPolicyError::UnreachableThreshold` code)
//!   any update whose resulting threshold could not be met by the weight
//!   still attached to the invoked rule's signers — including thresholds that
//!   are satisfiable only by counting orphaned weight entries. On success they
//!   emit `WeightedQuorumUpdated` / `SignerWeightQuorumUpdated` carrying the
//!   new threshold or weight plus the remaining reachable weight, so indexers
//!   can alert on quorum drift.
//! - `prune_orphaned_weights` is opt-in maintenance gated on
//!   `smart_account.require_auth()`: it reports the current health, refuses to
//!   run when the account is already bricked (`PruneWouldBrickQuorum`, since
//!   pruning keeps only reachable weight and must never make things worse),
//!   and otherwise rewrites the stored persistent entry atomically in one
//!   transaction — upstream `install` refuses to overwrite an existing entry,
//!   so the prune flow uninstalls and reinstalls with the orphan-free map and
//!   the preserved threshold, then emits `OrphanedWeightsPruned` with the
//!   number of stale entries removed. With nothing orphaned it stays a no-op
//!   storage-wise and still emits the event with `pruned_count == 0`.
//!
//! Whoever administers signer changes on an account using this policy should
//! still keep weights and threshold in sync in the same transaction — before
//! removing signers, or after adding them. See OZ's `weighted_threshold`
//! module docs for the full writeup and worked examples.
#![no_std]

use soroban_sdk::{
    auth::Context, contract, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Map, Vec,
};
use stellar_accounts::{
    policies::{
        weighted_threshold,
        weighted_threshold::{WeightedThresholdAccountParams, WeightedThresholdError},
        Policy,
    },
    smart_account::{ContextRule, Signer},
};

// ── Errors ────────────────────────────────────────────────────────────────────

/// Wrapper-level error codes for the weighted threshold policy shell.
///
/// Numbering starts fresh at `1`, keeping clear of the upstream
/// `weighted_threshold` codes (3210–3214).
#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum WeightedPolicyError {
    /// A threshold update could not be met by the weight still attached to
    /// signers present in the invoked context rule.
    UnreachableThreshold = 1,
    /// `prune_orphaned_weights` was called while the stored threshold already
    /// exceeded the reachable weight; pruning keeps only reachable weight and
    /// must never leave the account bricked mid-prune.
    PruneWouldBrickQuorum = 2,
}

// ── Types ─────────────────────────────────────────────────────────────────────

/// Read-only snapshot of how the stored weighted-quorum configuration relates
/// to the signers of the context rule it is inspected with.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuorumHealthReport {
    /// Sum of weights attached to signers present in the inspected rule.
    pub active_total_weight: u32,
    /// Stored threshold for the `(smart_account, rule id)` pair.
    pub threshold: u32,
    /// Number of stored weight entries whose signer is absent from the rule.
    pub orphaned_weight_count: u32,
    /// Whether the stored threshold can be met from `active_total_weight`.
    pub is_reachable: bool,
}

// ── Events ────────────────────────────────────────────────────────────────────

/// Emitted after every successful `set_threshold`, carrying the new threshold
/// and the weight still reachable from the invoked rule's signers.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WeightedQuorumUpdated {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub threshold: u32,
    pub active_total_weight: u32,
}

/// Emitted after every successful `set_signer_weight`, carrying the updated
/// signer and weight plus the weight still reachable from the invoked rule's
/// signers after the change.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SignerWeightQuorumUpdated {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub signer: Signer,
    pub weight: u32,
    pub active_total_weight: u32,
}

/// Emitted by `prune_orphaned_weights`, with the number of stored weight
/// entries removed (zero for the no-op path).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrphanedWeightsPruned {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub pruned_count: u32,
}

#[contract]
pub struct WeightedThresholdPolicy;

fn validate_threshold(e: &Env, threshold: u32, signer_weights: &Map<Signer, u32>) {
    let mut total_weight: u32 = 0;
    for weight in signer_weights.values() {
        total_weight = total_weight
            .checked_add(weight)
            .unwrap_or_else(|| panic_with_error!(e, WeightedThresholdError::MathOverflow));
    }

    if threshold == 0 || threshold > total_weight {
        panic_with_error!(e, WeightedThresholdError::InvalidThreshold);
    }
}

/// Sums the configured weights of the signers present in `context_rule`.
///
/// Weight entries whose signer no longer appears in the rule are ignored —
/// orphaned weight must never count toward quorum reachability.
fn active_weight(e: &Env, signer_weights: &Map<Signer, u32>, context_rule: &ContextRule) -> u32 {
    let mut total_weight: u32 = 0;
    for signer in context_rule.signers.iter() {
        let weight = signer_weights.get(signer.clone()).unwrap_or(0);
        total_weight = total_weight
            .checked_add(weight)
            .unwrap_or_else(|| panic_with_error!(e, WeightedThresholdError::MathOverflow));
    }
    total_weight
}

/// Builds the read-only health snapshot for the stored configuration relative
/// to the signers of `context_rule`.
///
/// Panics with the upstream `weighted_threshold` errors (`#3210`
/// `SmartAccountNotInstalled` and friends) when nothing is installed for the
/// `(smart_account, rule id)` pair.
fn health_report(e: &Env, context_rule: &ContextRule, smart_account: &Address) -> QuorumHealthReport {
    let threshold = weighted_threshold::get_threshold(e, context_rule.id, smart_account);
    let signer_weights = weighted_threshold::get_signer_weights(e, context_rule, smart_account);

    let active_total_weight = active_weight(e, &signer_weights, context_rule);

    let mut matched_weight_entries: u32 = 0;
    for signer in context_rule.signers.iter() {
        if signer_weights.get(signer.clone()).is_some() {
            matched_weight_entries = matched_weight_entries.checked_add(1).unwrap_or_else(|| {
                panic_with_error!(e, WeightedThresholdError::MathOverflow)
            });
        }
    }

    let orphaned_weight_count = signer_weights.len().checked_sub(matched_weight_entries).unwrap_or(0);

    let is_reachable = threshold > 0 && active_total_weight >= threshold;

    QuorumHealthReport {
        active_total_weight,
        threshold,
        orphaned_weight_count,
        is_reachable,
    }
}

#[contractimpl]
impl Policy for WeightedThresholdPolicy {
    type AccountParams = WeightedThresholdAccountParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        weighted_threshold::enforce(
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
        validate_threshold(e, install_params.threshold, &install_params.signer_weights);
        weighted_threshold::install(e, &install_params, &context_rule, &smart_account)
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        weighted_threshold::uninstall(e, &context_rule, &smart_account)
    }
}

#[contractimpl]
impl WeightedThresholdPolicy {
    pub fn get_threshold(e: &Env, context_rule_id: u32, smart_account: Address) -> u32 {
        weighted_threshold::get_threshold(e, context_rule_id, &smart_account)
    }

    pub fn get_signer_weights(
        e: &Env,
        context_rule: ContextRule,
        smart_account: Address,
    ) -> Map<Signer, u32> {
        weighted_threshold::get_signer_weights(e, &context_rule, &smart_account)
    }

    /// Read-only quorum health check for the stored weighted configuration
    /// relative to the signers of the `context_rule` passed in. Pass the
    /// post-change rule after any signer add/remove to detect divergence
    /// before it bricks or silently weakens the quorum.
    ///
    /// Panics with the upstream `weighted_threshold` error `#3210`
    /// (`SmartAccountNotInstalled`) when nothing is installed for the
    /// `(smart_account, rule id)` pair.
    pub fn validate_quorum_reachability(
        e: &Env,
        context_rule: ContextRule,
        smart_account: Address,
    ) -> QuorumHealthReport {
        health_report(e, &context_rule, &smart_account)
    }

    /// Changes the stored threshold, guarding reachability relative to the
    /// rule it is invoked with and emitting [`WeightedQuorumUpdated`] on
    /// success.
    ///
    /// Panics with [`WeightedPolicyError::UnreachableThreshold`] (`#1`) when
    /// `threshold` is zero or exceeds the weight still attached to signers
    /// present in `context_rule` — including thresholds satisfiable only by
    /// counting orphaned weight entries. Upstream `#3211`
    /// (`InvalidThreshold`) remains reachable through `install`.
    pub fn set_threshold(
        e: Env,
        threshold: u32,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        let signer_weights =
            weighted_threshold::get_signer_weights(&e, &context_rule, &smart_account);
        let active_total_weight = active_weight(&e, &signer_weights, &context_rule);
        if threshold == 0 || threshold > active_total_weight {
            panic_with_error!(&e, WeightedPolicyError::UnreachableThreshold);
        }

        weighted_threshold::set_threshold(&e, threshold, &context_rule, &smart_account);

        WeightedQuorumUpdated {
            smart_account: smart_account.clone(),
            context_rule_id: context_rule.id,
            threshold,
            active_total_weight,
        }
        .publish(&e);
    }

    /// Changes one signer's stored weight, guarding reachability relative to
    /// the rule it is invoked with and emitting
    /// [`SignerWeightQuorumUpdated`] on success.
    ///
    /// Panics with [`WeightedPolicyError::UnreachableThreshold`] (`#1`) when
    /// the post-change weight attached to signers present in
    /// `context_rule` can no longer reach the stored threshold. Upstream
    /// `#3211` (`InvalidThreshold`) remains reachable through `install`.
    pub fn set_signer_weight(
        e: Env,
        signer: Signer,
        weight: u32,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        let threshold = weighted_threshold::get_threshold(&e, context_rule.id, &smart_account);
        let mut signer_weights =
            weighted_threshold::get_signer_weights(&e, &context_rule, &smart_account);
        signer_weights.set(signer.clone(), weight);

        let post_active_total_weight = active_weight(&e, &signer_weights, &context_rule);
        if threshold > post_active_total_weight {
            panic_with_error!(&e, WeightedPolicyError::UnreachableThreshold);
        }

        weighted_threshold::set_signer_weight(&e, &signer, weight, &context_rule, &smart_account);

        SignerWeightQuorumUpdated {
            smart_account: smart_account.clone(),
            context_rule_id: context_rule.id,
            signer: signer.clone(),
            weight,
            active_total_weight: post_active_total_weight,
        }
        .publish(&e);
    }

    /// Opt-in maintenance entry point that removes stored weight entries for
    /// signers no longer present in the invoked `context_rule`, preserving
    /// the stored threshold. Gated on `smart_account.require_auth()`.
    ///
    /// The whole flow runs atomically in one transaction: because upstream
    /// `install` refuses to overwrite an existing persistent entry, the prune
    /// uninstalls and reinstalls with the orphan-free weights map and the
    /// preserved threshold, so the stale entry — including its orphaned
    /// signer keys — is rewritten away entirely.
    ///
    /// Panics with [`WeightedPolicyError::PruneWouldBrickQuorum`] (`#2`)
    /// when the stored threshold already exceeds the reachable weight, since
    /// pruning only ever keeps reachable weight and must not be the
    /// transaction that leaves the quorum unreachable. Emits
    /// [`OrphanedWeightsPruned`] with the number of entries removed (zero on
    /// the no-op path, which leaves storage untouched).
    pub fn prune_orphaned_weights(e: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();

        let report = health_report(&e, &context_rule, &smart_account);
        if report.threshold > report.active_total_weight {
            panic_with_error!(&e, WeightedPolicyError::PruneWouldBrickQuorum);
        }

        if report.orphaned_weight_count == 0 {
            OrphanedWeightsPruned {
                smart_account,
                context_rule_id: context_rule.id,
                pruned_count: 0,
            }
            .publish(&e);
            return;
        }

        let stale_weights =
            weighted_threshold::get_signer_weights(&e, &context_rule, &smart_account);
        let mut pruned_weights = Map::new(&e);
        for signer in context_rule.signers.iter() {
            if let Some(weight) = stale_weights.get(signer.clone()) {
                pruned_weights.set(signer, weight);
            }
        }

        weighted_threshold::uninstall(&e, &context_rule, &smart_account);
        weighted_threshold::install(
            &e,
            &WeightedThresholdAccountParams {
                signer_weights: pruned_weights,
                threshold: report.threshold,
            },
            &context_rule,
            &smart_account,
        );

        OrphanedWeightsPruned {
            smart_account,
            context_rule_id: context_rule.id,
            pruned_count: report.orphaned_weight_count,
        }
        .publish(&e);
    }
}

#[cfg(test)]
mod test;

#[cfg(test)]
mod boundary_test;

#[cfg(test)]
mod fuzz_test;
