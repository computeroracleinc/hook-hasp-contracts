//! # Timelock Vault — per-user savings contract template
//!
//! A simple, single-purpose contract that users deploy from their own Latch
//! smart account. Funds (native XLM or any SAC/SEP-41 token) sent to the
//! vault stay locked until a specified ledger sequence, regardless of who is
//! asking — the timelock is enforced unconditionally. Withdrawal additionally
//! requires owner authorization, so the vault adds a time gate *on top of*
//! the account's existing signer/policy stack; it never replaces it.
//!
//! # Deposit
//!
//! No explicit `deposit()` is *required* — anyone can send funds to the
//! vault's contract address via a plain `token::transfer`. A thin
//! [`deposit()`](TimelockVault::deposit) convenience method is provided
//! anyway to emit a [`Deposited`] event for indexer and audit-trail
//! purposes.
//!
//! # Withdrawal
//!
//! [`withdraw()`](TimelockVault::withdraw) enforces **both**:
//!
//! 1. `owner.require_auth()` — only the owning smart account may withdraw.
//! 2. The unlock schedule — either the single `unlock_ledger` (nothing
//!    withdrawable before it) or, for tranche vaults, the cumulative cap
//!    described below.
//!
//! Neither check alone is sufficient: owner-only would defeat the timelock,
//! schedule-only would let anyone drain it.
//!
//! # Tranche schedules (optional)
//!
//! A vault deployed with the plain constructor keeps the single-ledger
//! behavior above — legacy single-unlock vaults (including already-deployed
//! instances) are fully backward compatible. To release funds gradually
//! instead, deploy the vault with `__constructor(owner,
//! first_tranche.unlock_ledger)` and immediately call
//! [`initialize_tranche_schedule()`](TimelockVault::initialize_tranche_schedule)
//! — a one-time initializer that must run before any deposit or withdrawal.
//!
//! Each [`UnlockTranche`] pairs an `unlock_ledger` with a cumulative
//! `max_cumulative_bps` (basis points out of 10_000). Schedules are ordered,
//! capped at [`MAX_TRANCHES`] (24) entries, must start strictly in the
//! future, use strictly ascending ledgers and strictly increasing cumulative
//! bps (a tranche that unlocks nothing new is rejected as meaningless), and
//! must end at exactly 10_000 bps. Malformed schedules fail initialization
//! with [`VaultError::InvalidTrancheSchedule`].
//!
//! Per token, withdrawals are capped at
//! `floor(effective_deposited * unlocked_bps / 10_000)` where
//! `effective_deposited` is the larger of the tracked deposit total and the
//! vault's current balance plus withdrawals to date — so funds transferred
//! straight to the vault address still count toward the cap and are never
//! permanently locked. The final tranche therefore unlocks the full
//! remaining balance, and rounding always floors so fractional smallest-unit
//! amounts stay locked until full unlock rather than over-withdrawing.
//!
//! # Immutability
//!
//! `unlock_ledger` is set once in the constructor and cannot be moved
//! earlier. A tranche schedule is likewise one-shot: once finalized, or once
//! the vault has recorded any deposit or withdrawal activity, it can no
//! longer be installed or replaced. An `extend_lock()` (push-only, never
//! earlier) is a reasonable follow-up if there is demand, but for a first
//! version immutability is simpler and easier to audit.
//!
//! # State lifetime
//!
//! `Owner`, `UnlockLedger`, the optional schedule entries, and the per-token
//! accounting entries live in **persistent** storage. Their TTL is refreshed
//! on construction, on every [`deposit()`](TimelockVault::deposit), on
//! [`withdraw()`](TimelockVault::withdraw), and by the permissionless
//! [`bump_ttl()`](TimelockVault::bump_ttl). Because `withdraw` cannot run
//! until something unlocks, a vault whose lock is longer than
//! `EXTEND_AMOUNT` (~120 days) and which receives no deposits in the
//! meantime **must** have `bump_ttl()` called at least once per ~120-day
//! window — otherwise the entries are archived before the first withdrawal
//! is possible, and `withdraw` then traps until they are restored with a
//! separate `RestoreFootprint`. Anyone (a keeper, the owner's wallet) can
//! call `bump_ttl()`; it moves no funds.
//!
//! # What This Is Not
//!
//! - Not a linear/cliff vesting schedule (see the `vesting-schedule`
//!   template for that).
//! - Not a dead-man's switch or inheritance vault.
//! - Not a recurring payment escrow.
//! - Not a shared singleton — each user deploys their own instance.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, token, Address, Env, IntoVal, InvokeError, TryFromVal, Val, Vec,
};

// ────────────────────────────────────────────────────────────────────────────
// Safe-transfer helper
// ────────────────────────────────────────────────────────────────────────────

/// Performs a token `transfer(from, to, amount)` via `try_invoke_contract`.
///
/// Accepts standard SEP-41 / SAC tokens returning `void` (`()`) as well as
/// tokens returning boolean `true`, while strictly rejecting boolean `false`
/// (`Val::FALSE`), unexpected return shapes, contract errors, or host aborts
/// with [`VaultError::TokenTransferFailed`].
fn safe_transfer(e: &Env, token: &Address, from: &Address, to: &Address, amount: &i128) {
    let args = soroban_sdk::vec![e, from.into_val(e), to.into_val(e), (*amount).into_val(e)];
    let result = e.try_invoke_contract::<Val, InvokeError>(
        token,
        &symbol_short!("transfer"),
        args,
    );
    match result {
        Ok(Ok(val)) if val.is_void() || bool::try_from_val(e, &val) == Ok(true) => {}
        _ => panic_with_error!(e, VaultError::TokenTransferFailed),
    }
}

// ────────────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────────────

/// Maximum number of tranches an unlock schedule may contain.
pub const MAX_TRANCHES: u32 = 24;

/// Persistent storage keys.
#[contracttype]
pub enum DataKey {
    /// The smart-account address that owns this vault.
    Owner,
    /// Ledger sequence at which withdrawal becomes possible. For single-unlock
    /// vaults this is the constructor value; for tranche vaults it is the
    /// final tranche's ledger, so the legacy getter reports full unlock.
    UnlockLedger,
    /// Optional ordered unlock schedule (`Vec<UnlockTranche>`). Absent for
    /// legacy single-unlock vaults.
    Tranches,
    /// Whether the (optional) tranche schedule has been finalized.
    ScheduleFinalized,
    /// Whether any deposit or withdrawal has been recorded yet.
    VaultActivity,
    /// Cumulative amount deposited through `deposit()`, per token.
    TotalDeposited(Address),
    /// Cumulative amount withdrawn through `withdraw()`, per token.
    TotalWithdrawn(Address),
}

/// One step of an ordered cumulative unlock schedule.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnlockTranche {
    /// Ledger sequence from which this tranche applies.
    pub unlock_ledger: u32,
    /// Cumulative share of deposits unlocked at this tranche, in basis
    /// points out of 10_000.
    pub max_cumulative_bps: u32,
}

/// Contract error codes.
///
/// Numbering starts fresh at `1` — this is a standalone template, not part of
/// the upstream `stellar-accounts` error-numbering convention.
#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    /// `withdraw` was called while nothing is unlocked under either the
    /// single-ledger or the tranche schedule.
    StillLocked = 1,
    /// The constructor received an `unlock_ledger` that is not in the future.
    InvalidUnlockLedger = 2,
    /// A required storage entry (`Owner` or `UnlockLedger`) was not found, or
    /// the tranche-schedule initializer was called by an address that does
    /// not match the stored owner. This can only occur if the contract was
    /// never properly initialized or if persistent storage was archived
    /// without being restored.
    NotInitialized = 3,
    /// A token transfer failed — the token contract returned an error, returned
    /// `false`, or returned a non-standard value the vault cannot accept.
    TokenTransferFailed = 4,
    /// The withdrawal amount is below the caller's declared minimum
    /// (`min_amount_out`), or `min_amount_out` itself is zero or negative.
    SlippageExceeded = 5,
    /// The deposit or withdrawal `amount` is zero or negative.
    InvalidAmount = 6,
    /// The tranche schedule is malformed — empty, longer than
    /// [`MAX_TRANCHES`], starting at or before the current ledger, not
    /// strictly ascending by ledger, using a cumulative bps outside
    /// `1..=10_000`, repeating or decreasing cumulative bps, or not ending
    /// at exactly 10_000 bps.
    InvalidTrancheSchedule = 7,
    /// A tranche schedule was already finalized for this vault, or the vault
    /// has already recorded deposit/withdrawal activity and can therefore no
    /// longer adopt one.
    TrancheScheduleAlreadySet = 8,
    /// A checked deposit/withdrawal/withdrawal-cap arithmetic operation
    /// overflowed `i128`.
    ArithmeticOverflow = 9,
    /// The withdrawal would push the token's cumulative withdrawals past the
    /// cumulative cap unlocked by the schedule so far.
    WithdrawalCapExceeded = 10,
}

// ────────────────────────────────────────────────────────────────────────────
// Events
// ────────────────────────────────────────────────────────────────────────────

/// Emitted by [`TimelockVault::deposit`] for indexing purposes.
#[contractevent]
#[derive(Clone, Debug)]
pub struct Deposited {
    #[topic]
    pub token: Address,
    pub from: Address,
    pub amount: i128,
}

/// Emitted by [`TimelockVault::withdraw`] on a successful withdrawal.
#[contractevent]
#[derive(Clone, Debug)]
pub struct Withdrawn {
    #[topic]
    pub token: Address,
    pub to: Address,
    pub amount: i128,
}

// ────────────────────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────────────────────

const DAY_IN_LEDGERS: u32 = 17_280;
/// How far to extend persistent-entry TTLs on access.
const EXTEND_AMOUNT: u32 = 120 * DAY_IN_LEDGERS; // ~120 days
/// Minimum remaining TTL before we bother extending.
const TTL_THRESHOLD: u32 = EXTEND_AMOUNT - DAY_IN_LEDGERS;

// ────────────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────────────

/// Refreshes the TTL of the vault's persistent state so it outlives the lock.
///
/// `Owner` and `UnlockLedger` are extended unconditionally, as before. The
/// optional schedule/activity entries are extended only when present, so
/// legacy single-unlock vaults keep their exact historical storage surface.
///
/// Called from the constructor, `initialize_tranche_schedule`, `deposit`,
/// `withdraw`, and the public `bump_ttl`. For a lock longer than
/// `EXTEND_AMOUNT` this has to be invoked (via `bump_ttl` or a `deposit`) at
/// least once per `EXTEND_AMOUNT` window — `withdraw` can't reach its own TTL
/// bump until something unlocks.
fn extend_state_ttl(e: &Env) {
    let persistent = e.storage().persistent();
    persistent.extend_ttl(&DataKey::Owner, TTL_THRESHOLD, EXTEND_AMOUNT);
    persistent.extend_ttl(&DataKey::UnlockLedger, TTL_THRESHOLD, EXTEND_AMOUNT);
    if persistent.has(&DataKey::Tranches) {
        persistent.extend_ttl(&DataKey::Tranches, TTL_THRESHOLD, EXTEND_AMOUNT);
    }
    if persistent.has(&DataKey::ScheduleFinalized) {
        persistent.extend_ttl(&DataKey::ScheduleFinalized, TTL_THRESHOLD, EXTEND_AMOUNT);
    }
    if persistent.has(&DataKey::VaultActivity) {
        persistent.extend_ttl(&DataKey::VaultActivity, TTL_THRESHOLD, EXTEND_AMOUNT);
    }
}

/// Extends the TTL of the per-token accounting entries, covering only keys
/// that are present. Called after the accounting write so the just-written
/// key is always included.
fn extend_token_ttl(e: &Env, token: &Address) {
    let persistent = e.storage().persistent();
    let deposited_key = DataKey::TotalDeposited(token.clone());
    let withdrawn_key = DataKey::TotalWithdrawn(token.clone());
    if persistent.has(&deposited_key) {
        persistent.extend_ttl(&deposited_key, TTL_THRESHOLD, EXTEND_AMOUNT);
    }
    if persistent.has(&withdrawn_key) {
        persistent.extend_ttl(&withdrawn_key, TTL_THRESHOLD, EXTEND_AMOUNT);
    }
}

/// Validates an ordered tranche schedule and returns the final tranche's
/// unlock ledger.
///
/// Rules: the schedule must be non-empty and at most [`MAX_TRANCHES`]
/// entries long; the first tranche's `unlock_ledger` must be strictly after
/// the current ledger sequence (the construction-time future check); every
/// later ledger must be strictly ascending (sorted, never equal); every
/// `max_cumulative_bps` must lie in `1..=10_000` and be strictly greater
/// than the previous tranche's — equal consecutive cumulative bps are
/// rejected because a tranche that unlocks nothing new is meaningless — and
/// the final tranche's `max_cumulative_bps` must equal exactly `10_000`.
///
/// Every violation panics with [`VaultError::InvalidTrancheSchedule`].
fn validate_tranches(e: &Env, tranches: &Vec<UnlockTranche>) -> u32 {
    if tranches.is_empty() || tranches.len() > MAX_TRANCHES {
        panic_with_error!(e, VaultError::InvalidTrancheSchedule);
    }

    let sequence = e.ledger().sequence();
    let mut last_ledger: u32 = 0;
    let mut last_bps: u32 = 0;
    let mut first = true;
    for tranche in tranches.iter() {
        if tranche.max_cumulative_bps == 0 || tranche.max_cumulative_bps > 10_000 {
            panic_with_error!(e, VaultError::InvalidTrancheSchedule);
        }
        if first {
            // Construction-time future check for the schedule's first entry.
            if tranche.unlock_ledger <= sequence {
                panic_with_error!(e, VaultError::InvalidTrancheSchedule);
            }
            first = false;
        } else if tranche.unlock_ledger <= last_ledger || tranche.max_cumulative_bps <= last_bps {
            panic_with_error!(e, VaultError::InvalidTrancheSchedule);
        }
        last_ledger = tranche.unlock_ledger;
        last_bps = tranche.max_cumulative_bps;
    }
    if last_bps != 10_000 {
        panic_with_error!(e, VaultError::InvalidTrancheSchedule);
    }
    last_ledger
}

/// Returns the cumulative bps unlocked by the vault's schedule at the current
/// ledger: for tranche vaults the highest `max_cumulative_bps` among tranches
/// whose `unlock_ledger` has been reached (0 if none), otherwise the legacy
/// single-unlock behavior — `10_000` once the stored `UnlockLedger` is
/// reached, `0` before it.
fn unlocked_bps(e: &Env) -> u32 {
    let sequence = e.ledger().sequence();
    let tranches: Option<Vec<UnlockTranche>> = e.storage().persistent().get(&DataKey::Tranches);
    if let Some(tranches) = tranches {
        let mut unlocked: u32 = 0;
        for tranche in tranches.iter() {
            if tranche.unlock_ledger <= sequence && tranche.max_cumulative_bps > unlocked {
                unlocked = tranche.max_cumulative_bps;
            }
        }
        return unlocked;
    }

    let unlock_ledger: u32 = e
        .storage()
        .persistent()
        .get(&DataKey::UnlockLedger)
        .unwrap_or_else(|| panic_with_error!(e, VaultError::NotInitialized));
    if sequence >= unlock_ledger {
        10_000
    } else {
        0
    }
}

/// Reads the vault's balance of a token via `try_invoke_contract`.
///
/// Falls back to `0` for tokens that do not expose `balance` — cap enforcement
/// then relies on the tracked deposit/withdraw totals alone, which `deposit`
/// records regardless of the token's return shape.
fn current_balance(e: &Env, token: &Address) -> i128 {
    let vault = e.current_contract_address();
    let args = soroban_sdk::vec![e, vault.into_val(e)];
    let result = e.try_invoke_contract::<Val, InvokeError>(
        token,
        &symbol_short!("balance"),
        args,
    );
    match result {
        Ok(Ok(val)) => i128::try_from_val(e, &val).unwrap_or(0),
        _ => 0,
    }
}

/// Returns the effective deposited total for a token: the larger of the
/// tracked [`DataKey::TotalDeposited`] sum and the vault's current balance
/// plus the tracked [`DataKey::TotalWithdrawn`] sum.
///
/// The reconstructed figure makes funds transferred straight to the vault
/// address (bypassing `deposit()`) still count toward the withdrawal cap, so
/// they can never be permanently locked below it. Uses checked `i128` addition
/// with [`VaultError::ArithmeticOverflow`].
fn effective_deposited(e: &Env, token: &Address) -> i128 {
    let persistent = e.storage().persistent();
    let tracked: i128 = persistent
        .get(&DataKey::TotalDeposited(token.clone()))
        .unwrap_or(0);
    let withdrawn: i128 = persistent
        .get(&DataKey::TotalWithdrawn(token.clone()))
        .unwrap_or(0);
    let reconstructed = current_balance(e, token)
        .checked_add(withdrawn)
        .unwrap_or_else(|| panic_with_error!(e, VaultError::ArithmeticOverflow));
    tracked.max(reconstructed)
}

// ────────────────────────────────────────────────────────────────────────────
// Contract
// ────────────────────────────────────────────────────────────────────────────

#[contract]
pub struct TimelockVault;

#[contractimpl]
impl TimelockVault {
    // ── Constructor ────────────────────────────────────────────────────

    /// Initializes the vault.
    ///
    /// # Arguments
    ///
    /// * `owner` — the user's smart-account C-address. Withdrawal goes through
    ///   the account's full signer/policy stack; the vault only adds the time
    ///   lock on top.
    /// * `unlock_ledger` — the ledger sequence at or after which withdrawal
    ///   becomes possible. Must be strictly greater than the current ledger.
    ///   For a tranche vault, pass the first tranche's `unlock_ledger` here
    ///   and immediately call
    ///   [`initialize_tranche_schedule`](TimelockVault::initialize_tranche_schedule).
    ///
    /// # Errors
    ///
    /// * [`VaultError::InvalidUnlockLedger`] — `unlock_ledger` is not in the
    ///   future.
    pub fn __constructor(e: &Env, owner: Address, unlock_ledger: u32) {
        if unlock_ledger <= e.ledger().sequence() {
            panic_with_error!(e, VaultError::InvalidUnlockLedger);
        }

        e.storage().persistent().set(&DataKey::Owner, &owner);
        e.storage().persistent().set(&DataKey::UnlockLedger, &unlock_ledger);
        // Schedule/activity flags are seeded up front; `Tranches` is
        // deliberately NOT written — its absence marks a legacy single-unlock
        // vault and keeps the deployed-ABI surface additive.
        e.storage().persistent().set(&DataKey::ScheduleFinalized, &false);
        e.storage().persistent().set(&DataKey::VaultActivity, &false);

        // Ensure the config outlives the lock itself. For locks longer than
        // `EXTEND_AMOUNT`, `bump_ttl` (or a `deposit`) must keep it alive
        // until unlock — see the module-level "State lifetime" note.
        extend_state_ttl(e);
    }

    // ── Tranche schedule initialization ────────────────────────────────

    /// Installs the vault's ordered cumulative unlock schedule. One-shot:
    /// callable only by the stored owner, before any deposit or withdrawal
    /// has been recorded and before a schedule has already been finalized.
    ///
    /// Multi-tranche vaults deploy as
    /// `__constructor(owner, first_tranche.unlock_ledger)` followed by this
    /// initializer, so malformed schedules fail at construction time with a
    /// typed error and no partially-initialized vault can hold funds.
    ///
    /// # Arguments
    ///
    /// * `owner` — must equal the stored vault owner; `owner.require_auth()`
    ///   is called.
    /// * `tranches` — ordered [`UnlockTranche`] list, validated by
    ///   [`validate_tranches`] rules (see its documentation).
    ///
    /// # Errors
    ///
    /// * [`VaultError::InvalidTrancheSchedule`] — the schedule is malformed.
    /// * [`VaultError::TrancheScheduleAlreadySet`] — a schedule already
    ///   exists, or the vault has recorded deposit/withdrawal activity.
    /// * [`VaultError::NotInitialized`] — the stored owner is missing, or
    ///   `owner` does not match it.
    pub fn initialize_tranche_schedule(e: Env, owner: Address, tranches: Vec<UnlockTranche>) {
        let final_unlock_ledger = validate_tranches(&e, &tranches);

        let persistent = e.storage().persistent();
        if persistent.get(&DataKey::ScheduleFinalized).unwrap_or(false) {
            panic_with_error!(&e, VaultError::TrancheScheduleAlreadySet);
        }
        if persistent.get(&DataKey::VaultActivity).unwrap_or(false) {
            panic_with_error!(&e, VaultError::TrancheScheduleAlreadySet);
        }
        let stored_owner: Address = persistent
            .get(&DataKey::Owner)
            .unwrap_or_else(|| panic_with_error!(&e, VaultError::NotInitialized));
        if owner != stored_owner {
            panic_with_error!(&e, VaultError::NotInitialized);
        }
        owner.require_auth();

        persistent.set(&DataKey::Tranches, &tranches);
        persistent.set(&DataKey::ScheduleFinalized, &true);
        // The legacy getter reports the full-unlock point of the schedule.
        persistent.set(&DataKey::UnlockLedger, &final_unlock_ledger);

        extend_state_ttl(&e);
    }

    // ── Keep-alive ─────────────────────────────────────────────────────

    /// Extends the TTL of the vault's persistent state (`Owner`,
    /// `UnlockLedger`, and — when present — the optional tranche schedule,
    /// schedule-finalized, and activity entries) so it survives until
    /// withdrawal becomes possible.
    ///
    /// Permissionless by design: anyone may pay to keep a vault alive — a
    /// keeper bot, the owner's wallet, a depositor. It moves no funds and
    /// changes no parameter, so it takes no authorization.
    ///
    /// **Why it exists:** `withdraw` is the only other call that refreshes
    /// these TTLs, and it cannot run until something unlocks. A vault whose
    /// lock is longer than `EXTEND_AMOUNT` (~120 days) would otherwise have
    /// its state archived before the first withdrawal is possible, which
    /// makes `withdraw` trap until it is restored out of band. For a lock
    /// longer than ~120 days, call this at least once per ~120-day window (a
    /// `deposit` has the same effect).
    pub fn bump_ttl(e: &Env) {
        extend_state_ttl(e);
    }

    // ── Deposit ────────────────────────────────────────────────────────

    /// Convenience method that transfers tokens into the vault and emits a
    /// [`Deposited`] event for indexing.
    ///
    /// Not strictly required — anyone can `token::transfer` directly to the
    /// vault address. This method exists purely so that deposits are
    /// discoverable by event-based indexers without scanning every token
    /// contract's transfer logs, and so the per-token deposited total feeding
    /// the withdrawal cap is recorded.
    ///
    /// # Arguments
    ///
    /// * `from` — the depositor. `from.require_auth()` is called.
    /// * `token` — the SEP-41 / SAC token contract address.
    /// * `amount` — stroops (or equivalent smallest unit) to deposit. Must be
    ///   greater than zero.
    ///
    /// # Errors
    ///
    /// * [`VaultError::InvalidAmount`] — `amount` is zero or negative.
    /// * [`VaultError::TokenTransferFailed`] — token transfer failed or returned `false`.
    /// * [`VaultError::ArithmeticOverflow`] — the per-token deposited total
    ///   overflowed `i128`.
    pub fn deposit(e: Env, from: Address, token: Address, amount: i128) {
        if amount <= 0 {
            panic_with_error!(&e, VaultError::InvalidAmount);
        }
        from.require_auth();

        let vault_addr = e.current_contract_address();
        safe_transfer(&e, &token, &from, &vault_addr, &amount);

        // Any deposit also keeps the vault's state alive, so an
        // actively-funded long-lock vault needs no separate `bump_ttl`.
        let persistent = e.storage().persistent();
        let deposited_key = DataKey::TotalDeposited(token.clone());
        let tracked: i128 = persistent.get(&deposited_key).unwrap_or(0);
        let updated = tracked
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&e, VaultError::ArithmeticOverflow));
        persistent.set(&deposited_key, &updated);
        persistent.set(&DataKey::VaultActivity, &true);

        extend_state_ttl(&e);
        extend_token_ttl(&e, &token);

        Deposited { token, from, amount }.publish(&e);
    }

    // ── Withdraw ───────────────────────────────────────────────────────

    /// Transfers tokens out of the vault. Requires owner authorization,
    /// something unlocked under the schedule, the caller's slippage minimum,
    /// and — for tranche vaults — that the withdrawal stays within the
    /// cumulative cap unlocked so far for that token.
    ///
    /// # Arguments
    ///
    /// * `token` — the SEP-41 / SAC token contract address to withdraw.
    /// * `amount` — stroops (or equivalent smallest unit) to withdraw. Must be
    ///   greater than zero.
    /// * `to` — recipient address.
    /// * `min_amount_out` — the minimum amount the caller is willing to
    ///   receive. Must be greater than zero. If `amount` is less than
    ///   `min_amount_out`, the call is rejected with
    ///   [`VaultError::SlippageExceeded`].
    ///
    /// # Errors
    ///
    /// * [`VaultError::InvalidAmount`] — `amount` is zero or negative.
    /// * [`VaultError::SlippageExceeded`] — `min_amount_out` is zero or
    ///   negative, or `amount` is less than `min_amount_out`.
    /// * [`VaultError::StillLocked`] — nothing is unlocked yet under either
    ///   the single-ledger or the tranche schedule.
    /// * [`VaultError::WithdrawalCapExceeded`] — the withdrawal would push
    ///   the token's cumulative withdrawals past
    ///   `floor(effective_deposited * unlocked_bps / 10_000)`.
    /// * [`VaultError::TokenTransferFailed`] — token transfer failed or returned `false`.
    /// * [`VaultError::ArithmeticOverflow`] — a withdrawal-cap computation
    ///   overflowed `i128`.
    /// * Panics via `require_auth` if caller is not the owner.
    pub fn withdraw(e: Env, token: Address, amount: i128, to: Address, min_amount_out: i128) {
        if amount <= 0 {
            panic_with_error!(&e, VaultError::InvalidAmount);
        }
        // ── Slippage gate ──
        if min_amount_out <= 0 || amount < min_amount_out {
            panic_with_error!(&e, VaultError::SlippageExceeded);
        }

        // ── Owner gate ──
        let owner: Address = e
            .storage()
            .persistent()
            .get(&DataKey::Owner)
            .unwrap_or_else(|| panic_with_error!(&e, VaultError::NotInitialized));
        owner.require_auth();

        // ── Time gate ──
        // For legacy vaults this is the single-ledger check as before. For
        // tranche vaults `UnlockLedger` holds the FINAL tranche's ledger, so
        // partial tranche withdrawals must not be blocked by it — the
        // schedule itself gates them through the cumulative cap below.
        let unlock_ledger: u32 = e
            .storage()
            .persistent()
            .get(&DataKey::UnlockLedger)
            .unwrap_or_else(|| panic_with_error!(&e, VaultError::NotInitialized));
        if e.ledger().sequence() < unlock_ledger && unlocked_bps(&e) == 0 {
            panic_with_error!(&e, VaultError::StillLocked);
        }

        // ── Cumulative-cap gate ──
        let withdrawable = Self::get_withdrawable_amount(&e, token.clone());
        if amount > withdrawable {
            panic_with_error!(&e, VaultError::WithdrawalCapExceeded);
        }

        // ── Transfer ──
        let vault_addr = e.current_contract_address();
        safe_transfer(&e, &token, &vault_addr, &to, &amount);

        // Record the withdrawal against the token's cumulative cap.
        let persistent = e.storage().persistent();
        let withdrawn_key = DataKey::TotalWithdrawn(token.clone());
        let withdrawn: i128 = persistent.get(&withdrawn_key).unwrap_or(0);
        let updated = withdrawn
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&e, VaultError::ArithmeticOverflow));
        persistent.set(&withdrawn_key, &updated);
        persistent.set(&DataKey::VaultActivity, &true);

        // Bump TTLs so the vault stays alive for future withdrawals.
        extend_state_ttl(&e);
        extend_token_ttl(&e, &token);

        Withdrawn { token, to, amount }.publish(&e);
    }

    // ── Read-only queries ──────────────────────────────────────────────

    /// Returns the vault owner's address.
    pub fn get_owner(e: &Env) -> Address {
        e.storage()
            .persistent()
            .get(&DataKey::Owner)
            .unwrap_or_else(|| panic_with_error!(e, VaultError::NotInitialized))
    }

    /// Returns the ledger sequence at which withdrawal unlocks. For tranche
    /// vaults this is the final tranche's ledger, i.e. the full-unlock point.
    pub fn get_unlock_ledger(e: &Env) -> u32 {
        e.storage()
            .persistent()
            .get(&DataKey::UnlockLedger)
            .unwrap_or_else(|| panic_with_error!(e, VaultError::NotInitialized))
    }

    /// Returns the vault's current balance of the given token.
    pub fn get_balance(e: &Env, token: Address) -> i128 {
        token::TokenClient::new(e, &token).balance(&e.current_contract_address())
    }

    /// Returns the cumulative bps unlocked at the current ledger: `0` before
    /// the first applicable tranche (or the legacy unlock ledger), the
    /// applicable tranche's `max_cumulative_bps` once reached, and `10_000`
    /// at or after full unlock.
    pub fn get_unlocked_bps(e: &Env) -> u32 {
        unlocked_bps(e)
    }

    /// Returns the amount of the given token currently withdrawable:
    /// `floor(effective_deposited * unlocked_bps / 10_000)` minus the
    /// withdrawals already recorded for that token, clamped at zero.
    ///
    /// `effective_deposited` counts both `deposit()`-recorded deposits and
    /// funds transferred straight to the vault address (see
    /// [`effective_deposited`]), so directly-sent funds are never locked out.
    pub fn get_withdrawable_amount(e: &Env, token: Address) -> i128 {
        let bps = unlocked_bps(e) as i128;
        let cap = effective_deposited(e, &token)
            .checked_mul(bps)
            .unwrap_or_else(|| panic_with_error!(e, VaultError::ArithmeticOverflow))
            / 10_000;
        let withdrawn: i128 = e
            .storage()
            .persistent()
            .get(&DataKey::TotalWithdrawn(token))
            .unwrap_or(0);
        cap.checked_sub(withdrawn).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
