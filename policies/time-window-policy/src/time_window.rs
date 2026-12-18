//! Core logic for the time-window policy.
//!
//! Weekday and time-of-day are derived from the Unix timestamp
//! (`e.ledger().timestamp()`) using only integer division and modulo.
//! No floating-point arithmetic and no external crate dependencies are used.
//!
//! 1970-01-01 was a Thursday. On the Mon=0 basis Thursday is day 3, so
//! `weekday = (days_since_epoch + 3) % 7`.
//!
//! Overnight windows (e.g. 22:00–06:00 UTC) are supported: when
//! `start_sec_utc > end_sec_utc` the window wraps across midnight.
use soroban_sdk::{
    auth::Context,
    contracterror, contractevent, contracttype, panic_with_error, Address, Env, Vec,
};
use stellar_accounts::smart_account::{ContextRule, Signer};

// ################## ERRORS ##################

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum TimeWindowError {
    /// The policy is not installed for this smart account and context rule.
    NotInstalled = 1,
    /// `weekday_mask` was zero or exceeded `0x7F`.
    InvalidWeekdayMask = 2,
    /// `start_sec_utc` was >= 86400.
    InvalidStartSec = 3,
    /// `end_sec_utc` was > 86400.
    InvalidEndSec = 4,
    /// The current timestamp falls outside the configured weekday/time window.
    OutsideWindow = 5,
    /// No authenticated signers were provided.
    NoSigners = 6,
}

// ################## TYPES ##################

/// Installation and update parameters for the time-window policy.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct TimeWindowAccountParams {
    /// Bitmask of allowed weekdays (bit 0 = Monday … bit 6 = Sunday).
    /// Must be non-zero and ≤ 0x7F.
    pub weekday_mask: u8,
    /// Start of the allowed time window in seconds since midnight UTC (0..86400).
    pub start_sec_utc: u32,
    /// End of the allowed time window in seconds since midnight UTC (0..=86400).
    /// When `end_sec_utc < start_sec_utc` the window wraps overnight.
    pub end_sec_utc: u32,
}

/// Persistent storage structure for a single `(smart_account, context_rule)`
/// installation.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct TimeWindowData {
    pub weekday_mask: u8,
    pub start_sec_utc: u32,
    pub end_sec_utc: u32,
}

/// Storage keys for time-window policy data.
#[contracttype]
pub enum TimeWindowStorageKey {
    AccountContext(Address, u32),
}

// ################## EVENTS ##################

#[contractevent]
#[derive(Clone, Debug)]
pub struct TimeWindowInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub weekday_mask: u32,
    pub start_sec_utc: u32,
    pub end_sec_utc: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct TimeWindowUpdated {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub weekday_mask: u32,
    pub start_sec_utc: u32,
    pub end_sec_utc: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct TimeWindowEnforced {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct TimeWindowUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

// ################## CONSTANTS ##################

const DAY_IN_LEDGERS: u32 = 17280;
const EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = EXTEND_AMOUNT - DAY_IN_LEDGERS;

/// Seconds in one day.
pub const SECS_PER_DAY: u32 = 86400;

// ################## INTERNAL HELPERS ##################

/// Returns `true` when `sec_of_day` falls inside the `[start, end)` window.
///
/// When `start < end`: normal intra-day window.
/// When `start > end`: overnight wrap-around (e.g. 22:00–06:00).
/// When `end == 86400` and `start == 0`: full day, every second passes.
pub(crate) fn is_in_window(sec_of_day: u32, start: u32, end: u32) -> bool {
    let end_norm = if end == SECS_PER_DAY { 0 } else { end };

    if start < end_norm {
        sec_of_day >= start && sec_of_day < end_norm
    } else if start > end_norm {
        // Overnight: before end_norm OR on/after start.
        sec_of_day >= start || sec_of_day < end_norm
    } else {
        // start == end_norm: full day only when original end was 86400 and start was 0.
        end == SECS_PER_DAY
    }
}

/// Derives the weekday index (Mon=0 … Sun=6) from a Unix timestamp.
///
/// 1970-01-01 was Thursday (day 3 on Mon=0 basis).
pub(crate) fn weekday_from_timestamp(timestamp_secs: u64) -> u8 {
    let days_since_epoch = (timestamp_secs / u64::from(SECS_PER_DAY)) as u32;
    ((days_since_epoch + 3) % 7) as u8
}

/// Returns seconds since midnight UTC for the given Unix timestamp.
pub(crate) fn sec_of_day_from_timestamp(timestamp_secs: u64) -> u32 {
    (timestamp_secs % u64::from(SECS_PER_DAY)) as u32
}

fn validate_params(e: &Env, params: &TimeWindowAccountParams) {
    if params.weekday_mask == 0 || params.weekday_mask > 0x7F {
        panic_with_error!(e, TimeWindowError::InvalidWeekdayMask)
    }
    if params.start_sec_utc >= SECS_PER_DAY {
        panic_with_error!(e, TimeWindowError::InvalidStartSec)
    }
    if params.end_sec_utc > SECS_PER_DAY {
        panic_with_error!(e, TimeWindowError::InvalidEndSec)
    }
}

// ################## PUBLIC FREE FUNCTIONS ##################

pub fn get_time_window_data(
    e: &Env,
    context_rule_id: u32,
    smart_account: &Address,
) -> TimeWindowData {
    let key = TimeWindowStorageKey::AccountContext(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get(&key)
        .inspect(|_| {
            e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, EXTEND_AMOUNT);
        })
        .unwrap_or_else(|| panic_with_error!(e, TimeWindowError::NotInstalled))
}

/// Installs or updates (upsert) the time-window configuration.
/// Requires authorization from `smart_account`.
pub fn set_time_window(
    e: &Env,
    params: &TimeWindowAccountParams,
    context_rule_id: u32,
    smart_account: &Address,
) {
    smart_account.require_auth();
    validate_params(e, params);

    let key = TimeWindowStorageKey::AccountContext(smart_account.clone(), context_rule_id);
    let already_exists = e.storage().persistent().has(&key);

    let data = TimeWindowData {
        weekday_mask: params.weekday_mask,
        start_sec_utc: params.start_sec_utc,
        end_sec_utc: params.end_sec_utc,
    };
    e.storage().persistent().set(&key, &data);
    e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, EXTEND_AMOUNT);

    if already_exists {
        TimeWindowUpdated {
            smart_account: smart_account.clone(),
            context_rule_id,
            weekday_mask: u32::from(params.weekday_mask),
            start_sec_utc: params.start_sec_utc,
            end_sec_utc: params.end_sec_utc,
        }
        .publish(e);
    } else {
        TimeWindowInstalled {
            smart_account: smart_account.clone(),
            context_rule_id,
            weekday_mask: u32::from(params.weekday_mask),
            start_sec_utc: params.start_sec_utc,
            end_sec_utc: params.end_sec_utc,
        }
        .publish(e);
    }
}

/// Policy trait `install` — delegates to [`set_time_window`].
pub fn install(
    e: &Env,
    params: &TimeWindowAccountParams,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    set_time_window(e, params, context_rule.id, smart_account);
}

/// Removes all stored time-window data for this account and context rule.
pub fn uninstall(e: &Env, context_rule: &ContextRule, smart_account: &Address) {
    smart_account.require_auth();
    let key = TimeWindowStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    if !e.storage().persistent().has(&key) {
        panic_with_error!(e, TimeWindowError::NotInstalled)
    }
    e.storage().persistent().remove(&key);
    TimeWindowUninstalled { smart_account: smart_account.clone(), context_rule_id: context_rule.id }
        .publish(e);
}

/// Enforces the time-window policy for the current ledger timestamp.
pub fn enforce(
    e: &Env,
    _context: &Context,
    authenticated_signers: &Vec<Signer>,
    context_rule: &ContextRule,
    smart_account: &Address,
) {
    smart_account.require_auth();

    if authenticated_signers.is_empty() {
        panic_with_error!(e, TimeWindowError::NoSigners)
    }

    let data = get_time_window_data(e, context_rule.id, smart_account);
    let timestamp = e.ledger().timestamp();

    let weekday = weekday_from_timestamp(timestamp);
    let weekday_bit = 1u8 << weekday;
    if data.weekday_mask & weekday_bit == 0 {
        panic_with_error!(e, TimeWindowError::OutsideWindow)
    }

    let sec_of_day = sec_of_day_from_timestamp(timestamp);
    if !is_in_window(sec_of_day, data.start_sec_utc, data.end_sec_utc) {
        panic_with_error!(e, TimeWindowError::OutsideWindow)
    }

    TimeWindowEnforced { smart_account: smart_account.clone(), context_rule_id: context_rule.id, timestamp }
        .publish(e);
}

/// Dry-run: returns `true` if the current timestamp is inside the window.
pub fn check_policy(e: &Env, context_rule_id: u32, smart_account: &Address) -> bool {
    let data = get_time_window_data(e, context_rule_id, smart_account);
    let timestamp = e.ledger().timestamp();
    let weekday = weekday_from_timestamp(timestamp);
    if data.weekday_mask & (1u8 << weekday) == 0 {
        return false;
    }
    is_in_window(sec_of_day_from_timestamp(timestamp), data.start_sec_utc, data.end_sec_utc)
}

/// Idempotent storage-rent recovery. Requires authorization from `smart_account`.
pub fn reclaim_storage(e: &Env, context_rule: &ContextRule, smart_account: &Address) {
    smart_account.require_auth();
    let key = TimeWindowStorageKey::AccountContext(smart_account.clone(), context_rule.id);
    if e.storage().persistent().has(&key) {
        e.storage().persistent().remove(&key);
    }
}
