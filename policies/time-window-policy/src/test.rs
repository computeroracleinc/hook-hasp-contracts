extern crate std;

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract,
    testutils::{Address as _, Ledger, LedgerInfo},
    Address, Env, Vec,
};
use stellar_accounts::smart_account::{ContextRule, ContextRuleType, Signer};

use crate::time_window::{
    check_policy, enforce, install, is_in_window, reclaim_storage, sec_of_day_from_timestamp,
    set_time_window, uninstall, weekday_from_timestamp, TimeWindowAccountParams,
    TimeWindowStorageKey,
};

#[contract]
struct MockContract;

// ################## TEST HELPERS ##################

fn create_context_rule(e: &Env) -> ContextRule {
    let signer = Address::generate(e);
    let mut signers = Vec::new(e);
    signers.push_back(Signer::Delegated(signer));

    ContextRule {
        id: 1,
        context_type: ContextRuleType::Default,
        name: soroban_sdk::String::from_str(e, "time-window"),
        signers,
        signer_ids: Vec::new(e),
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: None,
    }
}

fn create_contract_context(e: &Env) -> Context {
    Context::Contract(ContractContext {
        contract: Address::generate(e),
        fn_name: soroban_sdk::symbol_short!("call"),
        args: Vec::new(e),
    })
}

/// Weekday bitmask for Monday through Friday (bits 0–4).
const MON_TO_FRI: u8 = 0b0001_1111; // 0x1F
/// Weekday bitmask for every day of the week.
const ALL_DAYS: u8 = 0x7F;

fn params_all_day_all_week() -> TimeWindowAccountParams {
    TimeWindowAccountParams { weekday_mask: ALL_DAYS, start_sec_utc: 0, end_sec_utc: 86400 }
}

fn params_mon_fri_9_to_17() -> TimeWindowAccountParams {
    TimeWindowAccountParams {
        weekday_mask: MON_TO_FRI,
        start_sec_utc: 9 * 3600,
        end_sec_utc: 17 * 3600,
    }
}

fn set_timestamp(e: &Env, ts: u64) {
    e.ledger().set(LedgerInfo { timestamp: ts, ..e.ledger().get() });
}

// ################## PURE UNIT TESTS: is_in_window ##################

#[test]
fn is_in_window_normal_intraday() {
    // 09:00–17:00, sec = 10:00 → inside
    assert!(is_in_window(10 * 3600, 9 * 3600, 17 * 3600));
    // sec = 09:00 exactly → inside (inclusive start)
    assert!(is_in_window(9 * 3600, 9 * 3600, 17 * 3600));
    // sec = 17:00 exactly → outside (exclusive end)
    assert!(!is_in_window(17 * 3600, 9 * 3600, 17 * 3600));
    // sec = 08:59 → outside
    assert!(!is_in_window(9 * 3600 - 1, 9 * 3600, 17 * 3600));
}

#[test]
fn is_in_window_overnight_wrap() {
    // 22:00–06:00 overnight window
    let start = 22 * 3600;
    let end = 6 * 3600;
    // 23:00 → inside (after start)
    assert!(is_in_window(23 * 3600, start, end));
    // 00:00 → inside (before end)
    assert!(is_in_window(0, start, end));
    // 05:59 → inside
    assert!(is_in_window(5 * 3600 + 3599, start, end));
    // 06:00 → outside (exclusive end)
    assert!(!is_in_window(6 * 3600, start, end));
    // 12:00 → outside
    assert!(!is_in_window(12 * 3600, start, end));
    // 22:00 exactly → inside (inclusive start)
    assert!(is_in_window(22 * 3600, start, end));
}

#[test]
fn is_in_window_full_day_end_86400() {
    // start=0, end=86400 covers the entire day
    assert!(is_in_window(0, 0, 86400));
    assert!(is_in_window(43200, 0, 86400));
    assert!(is_in_window(86399, 0, 86400));
}

#[test]
fn is_in_window_midnight_boundary() {
    // Window ends at exact midnight (end = 86400 ≡ 0 next day).
    // A second before midnight (86399) should be inside [22:00, 86400).
    assert!(is_in_window(86399, 22 * 3600, 86400));
    // 00:00 of next day — sec_of_day resets to 0, which must be outside
    // [22:00, 86400) normalised to [22:00, 0) — that is an overnight window
    // with end_norm=0, so sec=0 is NOT < 0, and 0 is NOT >= 22*3600.
    // Therefore 00:00 is outside. Confirm:
    assert!(!is_in_window(0, 22 * 3600, 86400));
}

#[test]
fn is_in_window_empty_window_start_eq_end() {
    // start == end (not 86400) → empty window, nothing passes.
    assert!(!is_in_window(0, 3600, 3600));
    assert!(!is_in_window(3600, 3600, 3600));
}

// ################## PURE UNIT TESTS: weekday arithmetic ##################

#[test]
fn weekday_epoch_is_thursday() {
    // 1970-01-01 00:00:00 UTC = Unix epoch 0.
    // Thursday on Mon=0 basis is 3.
    assert_eq!(weekday_from_timestamp(0), 3);
}

#[test]
fn weekday_epoch_plus_1_day_is_friday() {
    assert_eq!(weekday_from_timestamp(86400), 4);
}

#[test]
fn weekday_epoch_plus_3_days_is_sunday() {
    // Thu + 3 = Sun (index 6).
    assert_eq!(weekday_from_timestamp(3 * 86400), 6);
}

#[test]
fn weekday_sunday_to_monday_rollover() {
    // 1970-01-04 is Sunday (Thu+3=Sun, index 6).
    // 1970-01-05 must be Monday (index 0).
    let sun = 3 * 86400_u64;
    let mon = 4 * 86400_u64;
    assert_eq!(weekday_from_timestamp(sun), 6, "1970-01-04 should be Sunday");
    assert_eq!(weekday_from_timestamp(mon), 0, "1970-01-05 should be Monday");
}

#[test]
fn weekday_leap_day_feb_29_2000() {
    // 2000-02-29: days since epoch = 10_986.
    // 10_986 + 3 = 10_989; 10_989 % 7 = 10_989 - 1_569*7 = 10_989 - 10_983 = 6 → Sunday.
    // Verify: 2000-01-01 was Saturday (5). Jan has 31 days, Feb 1 = 36th day.
    // Days from epoch to 2000-02-29: use pre-computed value.
    // From an external source: 2000-02-29 00:00:00 UTC = 951_782_400.
    let ts = 951_782_400_u64;
    let days = ts / 86400; // 11_016
    let wd = ((days + 3) % 7) as u8; // (11_016 + 3) % 7 = 11_019 % 7
    // 11_019 / 7 = 1574 remainder 1 → index 1 = Tuesday.
    assert_eq!(weekday_from_timestamp(ts), wd);
    // Mostly verifying the function is consistent with its own formula.
    assert_eq!(wd, 1, "2000-02-29 was a Tuesday");
}

#[test]
fn sec_of_day_from_timestamp_midnight() {
    assert_eq!(sec_of_day_from_timestamp(0), 0);
    assert_eq!(sec_of_day_from_timestamp(86400), 0);
}

#[test]
fn sec_of_day_from_timestamp_noon() {
    assert_eq!(sec_of_day_from_timestamp(43200), 43200);
    assert_eq!(sec_of_day_from_timestamp(86400 + 43200), 43200);
}

// ################## INSTALL / SET_TIME_WINDOW ##################

#[test]
fn set_time_window_installs_successfully() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        set_time_window(&e, &params_all_day_all_week(), 1, &smart_account);
        // Should emit exactly one "installed" event.
        assert_eq!(e.events().all().events().len(), 1);
    });
}

#[test]
fn set_time_window_updates_on_second_call() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        set_time_window(&e, &params_all_day_all_week(), 1, &smart_account);
    });
    e.as_contract(&address, || {
        // Second call: should update (emit "updated" event) rather than error.
        let updated =
            TimeWindowAccountParams { weekday_mask: MON_TO_FRI, start_sec_utc: 0, end_sec_utc: 0 };
        set_time_window(&e, &updated, 1, &smart_account);
        // 2 events total: installed + updated.
        assert_eq!(e.events().all().events().len(), 2);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn set_time_window_rejects_zero_mask() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let bad = TimeWindowAccountParams {
            weekday_mask: 0,
            start_sec_utc: 0,
            end_sec_utc: 86400,
        };
        set_time_window(&e, &bad, 1, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn set_time_window_rejects_mask_above_7f() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let bad = TimeWindowAccountParams {
            weekday_mask: 0x80,
            start_sec_utc: 0,
            end_sec_utc: 86400,
        };
        set_time_window(&e, &bad, 1, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn set_time_window_rejects_start_at_86400() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let bad = TimeWindowAccountParams {
            weekday_mask: ALL_DAYS,
            start_sec_utc: 86400,
            end_sec_utc: 0,
        };
        set_time_window(&e, &bad, 1, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn set_time_window_rejects_end_above_86400() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        let bad = TimeWindowAccountParams {
            weekday_mask: ALL_DAYS,
            start_sec_utc: 0,
            end_sec_utc: 86401,
        };
        set_time_window(&e, &bad, 1, &smart_account);
    });
}

#[test]
fn set_time_window_accepts_end_at_86400() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);

    e.mock_all_auths();

    // end_sec_utc == 86400 is explicitly allowed.
    e.as_contract(&address, || {
        set_time_window(&e, &params_all_day_all_week(), 1, &smart_account);
    });
}

// ################## INSTALL (Policy trait) ##################

#[test]
fn install_delegates_to_set_time_window() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
        assert_eq!(e.events().all().events().len(), 1);
    });
}

// ################## UNINSTALL ##################

#[test]
fn uninstall_success() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        uninstall(&e, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let key = TimeWindowStorageKey::AccountContext(smart_account.clone(), context_rule.id);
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

// ################## ENFORCE ##################

#[test]
fn enforce_allows_inside_window_all_days() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    // Epoch 0: Thursday 00:00:00 UTC — inside all_days, all_hours window.
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
        assert!(!e.events().all().events().is_empty());
    });
}

#[test]
fn enforce_allows_thursday_inside_mon_fri_window() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    // Epoch 0 is Thursday 00:00:00 UTC.
    // Mon-Fri window, 09:00–17:00. Set timestamp to Thursday 10:00:00.
    // Thursday on Mon=0 basis is index 3, bit 3 of MON_TO_FRI (0x1F) is set.
    let thursday_10am = 3 * 3600_u64; // epoch day 0, 10:00 UTC
    // Actually epoch is Thursday so just Thursday 10:00 = 10*3600
    set_timestamp(&e, 10 * 3600);

    e.as_contract(&address, || {
        install(&e, &params_mon_fri_9_to_17(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
    let _ = thursday_10am; // suppress warning
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn enforce_rejects_saturday_on_weekday_only_policy() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    // 1970-01-03 is Saturday: days=2, (2+3)%7=5=Sat, bit 5 not set in MON_TO_FRI.
    set_timestamp(&e, 2 * 86400);

    e.as_contract(&address, || {
        install(&e, &params_mon_fri_9_to_17(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        // 09:30 on Saturday — weekday mask blocks it.
        set_timestamp(&e, 2 * 86400 + 9 * 3600 + 1800);
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn enforce_rejects_outside_time_window() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    // Thursday (epoch day 0) but at 08:00 — before 09:00 window start.
    set_timestamp(&e, 8 * 3600_u64);

    e.as_contract(&address, || {
        install(&e, &params_mon_fri_9_to_17(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn enforce_rejects_empty_signers() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        let empty_signers: Vec<Signer> = Vec::new(&e);
        enforce(&e, &ctx, &empty_signers, &context_rule, &smart_account);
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
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

// ################## ENFORCE: epoch-0 boundary ##################

#[test]
fn enforce_epoch_0_thursday_all_days_passes() {
    // epoch ts=0: sec_of_day=0, weekday=Thursday(3), bit 3 of ALL_DAYS(0x7F) is set.
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
fn enforce_epoch_0_thursday_in_mon_fri_mask_passes() {
    // A Mon-Fri mask (0x1F) has bit 3 (Thu) set, so epoch 0 (Thu) should pass.
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    // epoch 0, 00:00 UTC — set time window to allow all hours on weekdays.
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        // Window: Mon-Fri, midnight to midnight (all hours).
        let params = TimeWindowAccountParams {
            weekday_mask: MON_TO_FRI,
            start_sec_utc: 0,
            end_sec_utc: 86400,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

// ################## ENFORCE: midnight boundaries ##################

#[test]
fn enforce_at_midnight_start_included() {
    // Window [00:00, 06:00), sec_of_day = 0 → inside (inclusive start).
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    // Monday 00:00:00 UTC.  First Monday after epoch is 1970-01-05 = day 4,
    // ts = 4 * 86400 = 345600.
    set_timestamp(&e, 4 * 86400);

    e.as_contract(&address, || {
        let params = TimeWindowAccountParams {
            weekday_mask: 1u8, // Monday only
            start_sec_utc: 0,
            end_sec_utc: 6 * 3600,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn enforce_at_window_end_excluded() {
    // Window [00:00, 06:00), sec_of_day = 6*3600 = 21600 → outside (exclusive end).
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    // Monday 06:00:00 UTC.
    set_timestamp(&e, 4 * 86400 + 6 * 3600);

    e.as_contract(&address, || {
        let params = TimeWindowAccountParams {
            weekday_mask: 1u8, // Monday only
            start_sec_utc: 0,
            end_sec_utc: 6 * 3600,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

// ################## ENFORCE: Sunday→Monday rollover ##################

#[test]
fn enforce_sunday_to_monday_rollover() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let ctx_rule = create_context_rule(&e);

    e.mock_all_auths();

    // 1970-01-04 is Sunday (day index 6).
    let sunday_ts = 3 * 86400_u64;
    // 1970-01-05 is Monday (day index 0).
    let monday_ts = 4 * 86400_u64;

    // Sunday-only policy (bit 6 = 0b100_0000 = 0x40).
    let sunday_only =
        TimeWindowAccountParams { weekday_mask: 0x40, start_sec_utc: 0, end_sec_utc: 86400 };

    e.as_contract(&address, || {
        set_timestamp(&e, sunday_ts);
        install(&e, &sunday_only, &ctx_rule, &smart_account);
    });

    // Sunday passes.
    e.as_contract(&address, || {
        set_timestamp(&e, sunday_ts + 3600);
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &ctx_rule.signers, &ctx_rule, &smart_account);
    });

    // Monday must be rejected by the Sunday-only policy.
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        e.as_contract(&address, || {
            set_timestamp(&e, monday_ts + 3600);
            let ctx = create_contract_context(&e);
            enforce(&e, &ctx, &ctx_rule.signers, &ctx_rule, &smart_account);
        });
    }));
    assert!(result.is_err(), "Monday should be rejected by sunday-only policy");
}

// ################## ENFORCE: overnight wrap-around ##################

#[test]
fn enforce_overnight_window_inside() {
    // Window 22:00–06:00, check at 23:00 on a Thursday (epoch + 23h).
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 23 * 3600_u64);

    e.as_contract(&address, || {
        let params = TimeWindowAccountParams {
            weekday_mask: ALL_DAYS,
            start_sec_utc: 22 * 3600,
            end_sec_utc: 6 * 3600,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
fn enforce_overnight_window_inside_before_end() {
    // Window 22:00–06:00, check at 03:00 (inside before end).
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 86400 + 3 * 3600_u64); // second day, 03:00

    e.as_contract(&address, || {
        let params = TimeWindowAccountParams {
            weekday_mask: ALL_DAYS,
            start_sec_utc: 22 * 3600,
            end_sec_utc: 6 * 3600,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn enforce_overnight_window_outside() {
    // Window 22:00–06:00, check at 12:00 — outside.
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 12 * 3600_u64);

    e.as_contract(&address, || {
        let params = TimeWindowAccountParams {
            weekday_mask: ALL_DAYS,
            start_sec_utc: 22 * 3600,
            end_sec_utc: 6 * 3600,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

// ################## ENFORCE: leap day ##################

#[test]
fn enforce_leap_day_feb_29_2000() {
    // 2000-02-29 00:00:00 UTC = 951_782_400.
    // Weekday = Tuesday (index 1, bit 1).
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    let ts: u64 = 951_782_400;
    set_timestamp(&e, ts);

    e.as_contract(&address, || {
        // Tuesday is bit 1 (0b0000_0010 = 0x02).
        let params = TimeWindowAccountParams {
            weekday_mask: 0x02, // Tuesday only
            start_sec_utc: 0,
            end_sec_utc: 86400,
        };
        install(&e, &params, &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let ctx = create_contract_context(&e);
        enforce(&e, &ctx, &context_rule.signers, &context_rule, &smart_account);
    });
}

// ################## CHECK POLICY ##################

#[test]
fn check_policy_returns_true_when_inside_window() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        assert!(check_policy(&e, context_rule.id, &smart_account));
    });
}

#[test]
fn check_policy_returns_false_when_outside_window() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    // Saturday (1970-01-03 = day 2, (2+3)%7=5=Sat), outside Mon-Fri window.
    set_timestamp(&e, 2 * 86400 + 10 * 3600);

    e.as_contract(&address, || {
        install(&e, &params_mon_fri_9_to_17(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        assert!(!check_policy(&e, context_rule.id, &smart_account));
    });
}

#[test]
fn check_policy_is_read_only() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();
    set_timestamp(&e, 0);

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        let r1 = check_policy(&e, context_rule.id, &smart_account);
        let r2 = check_policy(&e, context_rule.id, &smart_account);
        assert_eq!(r1, r2);
    });
}

// ################## RECLAIM STORAGE ##################

#[test]
fn reclaim_storage_removes_existing_entry() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    e.as_contract(&address, || {
        install(&e, &params_all_day_all_week(), &context_rule, &smart_account);
    });

    e.as_contract(&address, || {
        reclaim_storage(&e, &context_rule, &smart_account);
        let key = TimeWindowStorageKey::AccountContext(smart_account.clone(), context_rule.id);
        assert!(!e.storage().persistent().has(&key));
    });
}

#[test]
fn reclaim_storage_is_idempotent_when_absent() {
    let e = Env::default();
    let address = e.register(MockContract, ());
    let smart_account = Address::generate(&e);
    let context_rule = create_context_rule(&e);

    e.mock_all_auths();

    // Should not panic even when nothing is installed.
    e.as_contract(&address, || {
        reclaim_storage(&e, &context_rule, &smart_account);
    });
}
