//! # Method Allowlist Policy Module
//!
//! This policy restricts a context rule's signers to a fixed set of
//! contract function names. It is the building block behind Latch session
//! keys: a `ContextRule` scoped to `CallContract(dapp_contract)` combines an
//! ephemeral signer with this policy so the session key may only invoke the
//! allowlisted functions on that one contract.
//!
//! Session expiry is provided by the smart account's own `ContextRule`
//! machinery (`valid_until`). This policy narrows a `CallContract` rule down
//! to specific function names, rejects sessions whose `valid_until` is further
//! than [`MAX_SESSION_DURATION`] ledgers in the future, and adds immediate
//! revocation mechanisms: the account owner can flip a bit in a per-account
//! revocation bitmap to cancel one session or a bounded batch of sessions, or
//! advance a per-account session epoch to cancel every existing session at
//! once, without altering the account's rule structure.
use soroban_sdk::{
    auth::{Context, ContractContext},
    contracterror, contractevent, contracttype, panic_with_error, Address, Env, Symbol, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

/// Event emitted when a session policy is enforced.
#[contractevent]
#[derive(Clone)]
pub struct SessionEnforced {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub fn_name: Symbol,
}

/// Event emitted when a session policy is installed.
#[contractevent]
#[derive(Clone, Debug)]
pub struct SessionInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub allowed_fns: Vec<Symbol>,
}

/// Event emitted when a session policy is uninstalled.
#[contractevent]
#[derive(Clone, Debug)]
pub struct SessionUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

/// Event emitted when the account owner revokes a session.
#[contractevent]
#[derive(Clone, Debug)]
pub struct SessionRevoked {
    #[topic]
    pub smart_account: Address,
    pub session_id: u32,
}

/// Event emitted when the account owner revokes several sessions in a single
/// transaction.
#[contractevent]
#[derive(Clone, Debug)]
pub struct SessionsBatchRevoked {
    #[topic]
    pub smart_account: Address,
    pub session_ids: Vec<u32>,
}

/// Event emitted when the account owner invalidates every existing session at
/// once by advancing the account's session epoch.
#[contractevent]
#[derive(Clone, Debug)]
pub struct AllSessionsRevoked {
    #[topic]
    pub smart_account: Address,
    pub new_epoch: u32,
}

/// Installation parameters for the session (method allowlist) policy.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct SessionAccountParams {
    /// The function names on the rule's `CallContract` target that this
    /// session key is permitted to invoke.
    pub allowed_fns: Vec<Symbol>,
}

/// Internal storage structure for the session allowlist.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct SessionData {
    /// The function names this session key is permitted to invoke.
    pub allowed_fns: Vec<Symbol>,
}

/// Error codes for session policy operations.
///
/// This is a standalone, independently-deployed contract, not a module of
/// the upstream `stellar-accounts` crate, so it is not part of that crate's
/// shared error-numbering convention (see its `CLAUDE.md`). Numbering starts
/// fresh at `1`.
#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum SessionError {
    /// The smart account does not have a session policy installed for this
    /// context rule.
    SmartAccountNotInstalled = 1,
    /// Only the `CallContract` context rule type is allowed.
    OnlyCallContractAllowed = 2,
    /// `allowed_fns` was empty or exceeded `MAX_ALLOWED_FNS`.
    InvalidAllowedFns = 3,
    /// The context's function name is not in the allowlist, or the context
    /// is not a `Context::Contract` variant.
    MethodNotAllowed = 4,
    /// The policy was already installed for this smart account and context
    /// rule.
    AlreadyInstalled = 5,
    /// The context rule's `valid_until` is more than `MAX_SESSION_DURATION`
    /// ledgers in the future.
    SessionDurationExceeded = 6,
    /// The session has been revoked and can no longer be used.
    SessionRevoked = 7,
    /// The session was already revoked.
    SessionAlreadyRevoked = 8,
    /// `session_ids` was empty, or exceeded `MAX_BATCH_REVOCATIONS`.
    InvalidBatchRevocation = 9,
    /// The account's session epoch counter reached `u32::MAX`, so no further
    /// epoch invalidation is representable.
    EpochOverflow = 10,
}

/// Storage keys for session policy data.
#[contracttype]
pub enum SessionStorageKey {
    /// Storage key for the allowlist of a smart account context rule.
    AccountContext(Address, u32),
    /// Storage key for one word of a smart account's revocation bitmap. The
    /// `u32` is the word index (`session_id / 64`); each set bit marks the
    /// session whose ID is `word_index * 64 + bit` as revoked.
    RevocationBitmap(Address, u32),
    /// Storage key for a smart account's current session epoch. Every
    /// `revoke_all_sessions` call increments it by one, which invalidates all
    /// sessions created under earlier epochs. Accounts that never called it
    /// implicitly sit at epoch 0.
    SessionEpoch(Address),
    /// Storage key for the epoch a session was created in, keyed by smart
    /// account and session ID. A session is treated as revoked once the
    /// account's current [`SessionEpoch`] differs from this value.
    SessionCreationEpoch(Address, u32),
}

// ################## CONSTANTS ##################

const DAY_IN_LEDGERS: u32 = 17280;
pub const SESSION_EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
pub const SESSION_TTL_THRESHOLD: u32 = SESSION_EXTEND_AMOUNT - DAY_IN_LEDGERS;

/// Maximum number of allowed function names per session policy.
/// Bounds the linear scan performed in `enforce` and the storage size.
pub const MAX_ALLOWED_FNS: u32 = 10;

/// Maximum lifetime of a session, expressed as a ledger delta from the
/// current ledger. A context rule with a `valid_until` further ahead than
/// this is rejected when the session is created. Rules without an expiry are
/// left to the smart account's own rule management.
pub const MAX_SESSION_DURATION: u32 = 30 * DAY_IN_LEDGERS;

/// Number of session IDs tracked by a single revocation bitmap word.
/// Bounded by the width of `u64`, keeping one storage entry per 64 sessions.
pub const REVOCATION_BITS_PER_WORD: u32 = u64::BITS;

/// Maximum number of session IDs accepted by a single
/// `revoke_sessions_batch` call. Bounds the storage reads and writes performed
/// by one transaction.
pub const MAX_BATCH_REVOCATIONS: u32 = 64;

// ################## HELPER ##################

/// Emits the [`SessionEnforced`] event.
pub fn emit_session_enforced(
    e: &Env,
    smart_account: &Address,
    context_rule_id: u32,
    fn_name: &Symbol,
) {
    SessionEnforced {
        smart_account: smart_account.clone(),
        context_rule_id,
        fn_name: fn_name.clone(),
    }
    .publish(e);
}

/// Emits the [`SessionInstalled`] event.
pub fn emit_session_installed(
    e: &Env,
    smart_account: &Address,
    context_rule_id: u32,
    allowed_fns: &Vec<Symbol>,
) {
    SessionInstalled {
        smart_account: smart_account.clone(),
        context_rule_id,
        allowed_fns: allowed_fns.clone(),
    }
    .publish(e);
}

/// Emits the [`SessionUninstalled`] event.
pub fn emit_session_uninstalled(e: &Env, smart_account: &Address, context_rule_id: u32) {
    SessionUninstalled { smart_account: smart_account.clone(), context_rule_id }.publish(e);
}

/// Emits the [`SessionRevoked`] event.
pub fn emit_session_revoked(e: &Env, smart_account: &Address, session_id: u32) {
    SessionRevoked { smart_account: smart_account.clone(), session_id }.publish(e);
}

fn emit_sessions_batch_revoked(e: &Env, smart_account: &Address, session_ids: &Vec<u32>) {
    SessionsBatchRevoked { smart_account: smart_account.clone(), session_ids: session_ids.clone() }
        .publish(e);
}

fn emit_all_sessions_revoked(e: &Env, smart_account: &Address, new_epoch: u32) {
    AllSessionsRevoked { smart_account: smart_account.clone(), new_epoch }.publish(e);
}

// ################## QUERY STATE ##################

/// Simulates policy enforcement without mutating state.
///
/// Returns `(would_pass, fn_allowed)`:
/// - Both are `true` when `fn_name` is in the installed allowlist.
/// - Both are `false` when the policy is not installed, so clients can call
///   this as a preflight check without needing to catch a contract error.
pub fn check_policy(
    e: &Env,
    context_rule_id: u32,
    smart_account: &Address,
    fn_name: &Symbol,
) -> (bool, bool) {
    let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule_id);
    let data = e
        .storage()
        .persistent()
        .get::<_, SessionData>(&key)
        .or_else(|| e.storage().temporary().get::<_, SessionData>(&key));
    let Some(data) = data else {
        return (false, false);
    };
    let fn_allowed = data.allowed_fns.contains(fn_name);
    let would_pass = fn_allowed && !is_revoked(e, context_rule_id, smart_account);
    (would_pass, fn_allowed)
}

/// Retrieves the allowlist for a smart account's session policy without
/// performing any unauthenticated storage mutations (only TTL extension).
pub fn get_allowed_fns(e: &Env, context_rule_id: u32, smart_account: &Address) -> Vec<Symbol> {
    let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule_id);
    if let Some(data) = e.storage().persistent().get::<_, SessionData>(&key) {
        e.storage().persistent().extend_ttl(&key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);
        return data.allowed_fns;
    }
    if let Some(data) = e.storage().temporary().get::<_, SessionData>(&key) {
        e.storage().temporary().extend_ttl(&key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);
        return data.allowed_fns;
    }
    panic_with_error!(e, SessionError::SmartAccountNotInstalled)
}

/// Returns whether a session ID has been revoked for the given smart account.
///
/// A session counts as revoked when either revocation mechanism marks it:
/// its bit is set in the per-account revocation bitmap, or the account's
/// current session epoch has moved past the epoch the session was created in.
/// The revocation bitmap is stored as sparse `u64` words, so checking a
/// session reads only its own word. The word's TTL is refreshed on read so a
/// long-lived revocation cannot expire while its session is still active.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `session_id` - The context rule ID identifying the session.
/// * `smart_account` - The address of the smart account.
pub fn is_revoked(e: &Env, session_id: u32, smart_account: &Address) -> bool {
    if session_creation_epoch(e, session_id, smart_account)
        != current_session_epoch(e, smart_account)
    {
        return true;
    }

    let (word_index, bit) = bitmap_position(session_id);
    let key = SessionStorageKey::RevocationBitmap(smart_account.clone(), word_index);
    e.storage()
        .persistent()
        .get::<_, u64>(&key)
        .map(|word| {
            e.storage().persistent().extend_ttl(&key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);
            word & (1u64 << bit) != 0
        })
        .unwrap_or(false)
}

/// Returns the smart account's current session epoch.
///
/// Sessions created while the account sits at epoch `N` are valid only while
/// the account remains at epoch `N`; every `revoke_all_sessions` call advances
/// the epoch by one.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `smart_account` - The address of the smart account.
pub fn current_session_epoch(e: &Env, smart_account: &Address) -> u32 {
    let key = SessionStorageKey::SessionEpoch(smart_account.clone());
    e.storage()
        .persistent()
        .get::<_, u32>(&key)
        .map(|epoch| {
            e.storage().persistent().extend_ttl(&key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);
            epoch
        })
        .unwrap_or(0)
}

/// Returns the epoch a session was created in, defaulting to epoch `0` for
/// sessions installed before per-account epochs existed. The entry's TTL is
/// refreshed on read so a long-lived binding cannot expire while its session is
/// still active.
fn session_creation_epoch(e: &Env, session_id: u32, smart_account: &Address) -> u32 {
    let key = SessionStorageKey::SessionCreationEpoch(smart_account.clone(), session_id);
    e.storage()
        .persistent()
        .get::<_, u32>(&key)
        .map(|epoch| {
            e.storage().persistent().extend_ttl(&key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);
            epoch
        })
        .unwrap_or(0)
}

/// Splits a session ID into the index of its bitmap word and its bit within
/// that word.
fn bitmap_position(session_id: u32) -> (u32, u32) {
    (session_id / REVOCATION_BITS_PER_WORD, session_id % REVOCATION_BITS_PER_WORD)
}

/// Returns whether the session storage entry for `session_id` exists for the
/// given smart account, in either storage tier.
fn has_session_entry(e: &Env, session_id: u32, smart_account: &Address) -> bool {
    let key = SessionStorageKey::AccountContext(smart_account.clone(), session_id);
    e.storage().persistent().has(&key) || e.storage().temporary().has(&key)
}

// ################## CHANGE STATE ##################

/// Enforces the session policy: the session must not have been revoked, and
/// the context must be a `Context::Contract` invocation whose `fn_name` is in
/// the installed allowlist. Requires authorization from the smart account.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `context` - The authorization context.
/// * `authenticated_signers` - The list of authenticated signers.
/// * `context_rule` - The context rule for this policy.
/// * `smart_account` - The address of the smart account.
///
/// # Errors
///
/// * [`SessionError::SessionRevoked`] - When the session was revoked through
///   the revocation bitmap or invalidated by a session epoch bump performed by
///   the account owner.
/// * [`SessionError::MethodNotAllowed`] - When there are no authenticated
///   signers, the context is not a `Context::Contract` invocation, or the
///   function name is not in the allowlist.
/// * refer to [`get_allowed_fns`] errors.
///
/// # Events
///
/// * topics - `["session_enforced", smart_account: Address]`
/// * data - `[context_rule_id: u32, fn_name: Symbol]`
pub fn enforce(
    e: &Env,
    context: &Context,
    authenticated_signers: &Vec<Signer>,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    // Require authorization from the smart_account
    smart_account.require_auth();

    if authenticated_signers.is_empty() {
        panic_with_error!(e, SessionError::MethodNotAllowed)
    }

    if is_revoked(e, context_rule.id, smart_account) {
        panic_with_error!(e, SessionError::SessionRevoked)
    }

    let allowed_fns = get_allowed_fns(e, context_rule.id, smart_account);

    match context {
        Context::Contract(ContractContext { fn_name, .. }) => {
            if !allowed_fns.contains(fn_name) {
                panic_with_error!(e, SessionError::MethodNotAllowed)
            }

            emit_session_enforced(e, smart_account, context_rule.id, fn_name);
        }
        _ => panic_with_error!(e, SessionError::MethodNotAllowed),
    }
}

/// Creates a session by storing the policy's allowlist for a smart account's
/// context rule. Only `CallContract` context rules are allowed, the allowlist
/// must be non-empty and bounded, and a configured `valid_until` may not be
/// more than [`MAX_SESSION_DURATION`] ledgers ahead of the current ledger.
/// Requires authorization from the smart account.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `params` - Installation parameters containing the allowed function names.
/// * `context_rule` - The context rule for this policy.
/// * `smart_account` - The address of the smart account.
///
/// # Errors
///
/// * [`SessionError::OnlyCallContractAllowed`] - When the context rule type is
///   not `CallContract`.
/// * [`SessionError::InvalidAllowedFns`] - When `allowed_fns` is empty or
///   exceeds `MAX_ALLOWED_FNS`.
/// * [`SessionError::AlreadyInstalled`] - When the policy was already installed
///   for this smart account and context rule.
/// * [`SessionError::SessionDurationExceeded`] - When `valid_until` is further
///   than `MAX_SESSION_DURATION` ledgers in the future.
///
/// # Events
///
/// * topics - `["session_installed", smart_account: Address]`
/// * data - `[context_rule_id: u32, allowed_fns: Vec<Symbol>]`
pub fn create_session(
    e: &Env,
    params: &SessionAccountParams,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    // Require authorization from the smart_account
    smart_account.require_auth();

    if !matches!(context_rule.context_type, ContextRuleType::CallContract(_)) {
        panic_with_error!(e, SessionError::OnlyCallContractAllowed)
    }

    if params.allowed_fns.is_empty() || params.allowed_fns.len() > MAX_ALLOWED_FNS {
        panic_with_error!(e, SessionError::InvalidAllowedFns)
    }

    validate_session_duration(e, context_rule);

    let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule.id);

    if e.storage().persistent().has(&key) || e.storage().temporary().has(&key) {
        panic_with_error!(e, SessionError::AlreadyInstalled)
    }

    let data = SessionData { allowed_fns: params.allowed_fns.clone() };

    e.storage().persistent().set(&key, &data);
    e.storage().persistent().extend_ttl(&key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);

    // Bind the session to the account's current epoch so a later
    // `revoke_all_sessions` epoch bump invalidates it, while sessions minted
    // after the bump stay valid.
    let epoch_key = SessionStorageKey::SessionCreationEpoch(smart_account.clone(), context_rule.id);
    e.storage().persistent().set(&epoch_key, &current_session_epoch(e, smart_account));
    e.storage().persistent().extend_ttl(&epoch_key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);

    emit_session_installed(e, smart_account, context_rule.id, &params.allowed_fns);
}

/// Reclaims all persistent and temporary storage associated with the session
/// policy for the given smart account and context rule. Unlike [`uninstall`],
/// this is idempotent: it succeeds even when the entry is already absent or
/// has expired. Requires authorization from the smart account.
pub fn reclaim_storage(e: &Env, context_rule: &ContextRule, smart_account: &Address) {
    smart_account.require_auth();

    let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    e.storage().persistent().remove(&key);
    e.storage().temporary().remove(&key);

    let epoch_key = SessionStorageKey::SessionCreationEpoch(smart_account.clone(), context_rule.id);
    e.storage().persistent().remove(&epoch_key);
}

/// Installs the session policy on a smart account. This is the path used by
/// the smart account when it creates a session context rule, and delegates to
/// [`create_session`] so the session duration limit is enforced.
///
/// # Errors
///
/// * Refer to [`create_session`] errors.
pub fn install(
    e: &Env,
    params: &SessionAccountParams,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    create_session(e, params, context_rule, smart_account)
}

/// Rejects context rules whose expiry is beyond the maximum session duration,
/// measured against the host's current ledger sequence.
fn validate_session_duration(e: &Env, context_rule: &ContextRule) {
    if let Some(valid_until) = context_rule.valid_until {
        let max_valid_until = e.ledger().sequence().saturating_add(MAX_SESSION_DURATION);
        if valid_until > max_valid_until {
            panic_with_error!(e, SessionError::SessionDurationExceeded)
        }
    }
}

/// Uninstalls the session policy from a smart account, removing all stored
/// allowlist data for the account and context rule. Requires authorization
/// from the smart account.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `context_rule` - The context rule for this policy.
/// * `smart_account` - The address of the smart account.
///
/// # Errors
///
/// * [`SessionError::SmartAccountNotInstalled`] - When the policy is not
///   installed for the given smart account and context rule.
///
/// # Events
///
/// * topics - `["session_uninstalled", smart_account: Address]`
/// * data - `[context_rule_id: u32]`
/// * topics - `["session_revoked", smart_account: Address]` / data -
///   `[context_rule_id: u32]` — same uninstall, published as an explicit
///   session-revocation record for account-history indexing.
pub fn uninstall(e: &Env, context_rule: &ContextRule, smart_account: &Address) {
    // Require authorization from the smart_account
    smart_account.require_auth();

    let key = SessionStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    let has_entry = e.storage().persistent().has(&key) || e.storage().temporary().has(&key);
    let is_expired_rule = matches!(context_rule.valid_until, Some(valid_until) if e.ledger().sequence() > valid_until);

    // Do not brick `remove_policy` / `remove_context_rule` when an expired
    // session's storage entry has already been pruned or expired.
    if !has_entry && !is_expired_rule {
        panic_with_error!(e, SessionError::SmartAccountNotInstalled)
    }

    e.storage().persistent().remove(&key);
    e.storage().temporary().remove(&key);

    let epoch_key = SessionStorageKey::SessionCreationEpoch(smart_account.clone(), context_rule.id);
    e.storage().persistent().remove(&epoch_key);

    emit_session_uninstalled(e, smart_account, context_rule.id);
}

/// Revokes a session by setting its bit in the smart account's revocation
/// bitmap. The bit is checked by [`enforce`] on the very next call, giving the
/// account owner an immediate cancellation mechanism that does not depend on
/// the session's `valid_until` or require removing its context rule.
///
/// Requires authorization from the smart account, so only its owner (through
/// the account's own authorization) can revoke a session. Context rule IDs are
/// never reused by an account, so a revocation remains effective for the
/// lifetime of that session ID.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `session_id` - The context rule ID identifying the session to revoke.
/// * `smart_account` - The address of the smart account.
///
/// # Errors
///
/// * [`SessionError::SmartAccountNotInstalled`] - When no session policy is
///   installed for this smart account and session ID.
/// * [`SessionError::SessionAlreadyRevoked`] - When the session was already
///   revoked.
///
/// # Events
///
/// * topics - `["session_revoked", smart_account: Address]`
/// * data - `[session_id: u32]`
pub fn revoke_session(e: &Env, session_id: u32, smart_account: &Address) {
    // Require authorization from the smart_account (i.e. its owner).
    smart_account.require_auth();

    let session_key = SessionStorageKey::AccountContext(smart_account.clone(), session_id);
    if !e.storage().persistent().has(&session_key) {
        panic_with_error!(e, SessionError::SmartAccountNotInstalled)
    }

    let (word_index, bit) = bitmap_position(session_id);
    let bitmap_key = SessionStorageKey::RevocationBitmap(smart_account.clone(), word_index);
    let mask = 1u64 << bit;
    let word = e.storage().persistent().get::<_, u64>(&bitmap_key).unwrap_or(0);

    if word & mask != 0 {
        panic_with_error!(e, SessionError::SessionAlreadyRevoked)
    }

    e.storage().persistent().set(&bitmap_key, &(word | mask));
    e.storage().persistent().extend_ttl(&bitmap_key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);

    emit_session_revoked(e, smart_account, session_id);
}

/// Revokes several sessions in one transaction by setting each session's bit
/// in the smart account's revocation bitmap.
///
/// Validation runs for every supplied session ID before any bit is written, so
/// a batch that names an unknown session or a duplicate ID leaves the bitmap
/// untouched: the batch either revokes every listed session or none of them.
/// The batch size is bounded by [`MAX_BATCH_REVOCATIONS`] to keep the
/// transaction's storage footprint predictable.
///
/// Requires authorization from the smart account, so only its owner (through
/// the account's own authorization) can revoke sessions.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `session_ids` - The context rule IDs identifying the sessions to revoke.
/// * `smart_account` - The address of the smart account.
///
/// # Errors
///
/// * [`SessionError::InvalidBatchRevocation`] - When `session_ids` is empty or
///   exceeds `MAX_BATCH_REVOCATIONS`.
/// * [`SessionError::SmartAccountNotInstalled`] - When any listed session has
///   no session policy installed for this smart account.
/// * [`SessionError::SessionAlreadyRevoked`] - When any listed session is
///   already revoked, including a duplicate ID within the batch.
///
/// # Events
///
/// * topics - `["sessions_batch_revoked", smart_account: Address]`
/// * data - `[session_ids: Vec<u32>]`
pub fn revoke_sessions_batch(e: &Env, session_ids: &Vec<u32>, smart_account: &Address) {
    // Require authorization from the smart_account (i.e. its owner).
    smart_account.require_auth();

    if session_ids.is_empty() || session_ids.len() > MAX_BATCH_REVOCATIONS {
        panic_with_error!(e, SessionError::InvalidBatchRevocation)
    }

    // Validate the whole batch up front so a failure cannot leave a partially
    // revoked set behind.
    for session_id in session_ids.iter() {
        if !has_session_entry(e, session_id, smart_account) {
            panic_with_error!(e, SessionError::SmartAccountNotInstalled)
        }
    }

    // Apply each revocation bit directly. Batches are capped at
    // `MAX_BATCH_REVOCATIONS` IDs, so this performs at most that many
    // bounded read-modify-write cycles on the sparse bitmap words. A repeated
    // ID finds its bit already set and is rejected below.
    for session_id in session_ids.iter() {
        let (word_index, bit) = bitmap_position(session_id);
        let mask = 1u64 << bit;
        let bitmap_key = SessionStorageKey::RevocationBitmap(smart_account.clone(), word_index);
        let word = e.storage().persistent().get::<_, u64>(&bitmap_key).unwrap_or(0);

        if word & mask != 0 {
            panic_with_error!(e, SessionError::SessionAlreadyRevoked)
        }

        e.storage().persistent().set(&bitmap_key, &(word | mask));
        e.storage().persistent().extend_ttl(
            &bitmap_key,
            SESSION_TTL_THRESHOLD,
            SESSION_EXTEND_AMOUNT,
        );
    }

    emit_sessions_batch_revoked(e, smart_account, session_ids);
}

/// Invalidates every session the smart account currently has, in constant gas,
/// by advancing the account's session epoch.
///
/// Existing sessions were bound to the epoch they were created in, so moving
/// the account to a new epoch marks all of them revoked without iterating over
/// the revocation bitmap. Sessions minted after the bump bind to the new epoch
/// and remain valid. This is the bulk counterpart of [`revoke_session`] for
/// responders to a suspected compromise of a whole device or dApp cluster.
///
/// Requires authorization from the smart account, so only its owner (through
/// the account's own authorization) can trigger the invalidation.
///
/// # Arguments
///
/// * `e` - Access to the Soroban environment.
/// * `smart_account` - The address of the smart account.
///
/// # Errors
///
/// * [`SessionError::EpochOverflow`] - When the account's session epoch counter
///   already sits at `u32::MAX` and cannot be advanced further.
///
/// # Events
///
/// * topics - `["all_sessions_revoked", smart_account: Address]`
/// * data - `[new_epoch: u32]`
pub fn revoke_all_sessions(e: &Env, smart_account: &Address) {
    // Require authorization from the smart_account (i.e. its owner).
    smart_account.require_auth();

    let epoch_key = SessionStorageKey::SessionEpoch(smart_account.clone());
    let current_epoch = current_session_epoch(e, smart_account);
    let new_epoch = current_epoch
        .checked_add(1)
        .unwrap_or_else(|| panic_with_error!(e, SessionError::EpochOverflow));

    e.storage().persistent().set(&epoch_key, &new_epoch);
    e.storage().persistent().extend_ttl(&epoch_key, SESSION_TTL_THRESHOLD, SESSION_EXTEND_AMOUNT);

    emit_all_sessions_revoked(e, smart_account, new_epoch);
}
