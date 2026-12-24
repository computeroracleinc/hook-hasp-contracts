/**
 * Unit tests for Emergency Security & Recovery Cockpit helpers (issue #231).
 *
 * Covers:
 *   - formatLedgersHuman: inactivity ledger countdown formatting
 *   - humanToLedgers: day/hour → ledger conversion
 *   - computeInactivityState: elapsed/remaining/eligibility
 *   - validateRecoveryConfig: MAX_RECOVERY_SIGNERS and threshold constraints
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatLedgersHuman,
  humanToLedgers,
  computeInactivityState,
  validateRecoveryConfig,
  MAX_RECOVERY_SIGNERS,
  DEFAULT_INACTIVITY_DELAY_LEDGERS,
  LEDGERS_PER_DAY,
  LEDGERS_PER_HOUR,
} from "../src/emergency-cockpit/types.js";
import type { Guardian, RecoveryConfig } from "../src/emergency-cockpit/types.js";

// ── formatLedgersHuman ───────────────────────────────────────────────────────

describe("formatLedgersHuman", () => {
  it("formats 0 ledgers", () => {
    assert.equal(formatLedgersHuman(0), "0 ledgers");
  });

  it("formats negative ledgers as 0", () => {
    assert.equal(formatLedgersHuman(-100), "0 ledgers");
  });

  it("formats exactly 1 day (17 280 ledgers)", () => {
    assert.equal(formatLedgersHuman(LEDGERS_PER_DAY), "1 day");
  });

  it("formats exactly 14 days (default inactivity delay)", () => {
    assert.equal(formatLedgersHuman(DEFAULT_INACTIVITY_DELAY_LEDGERS), "14 days");
  });

  it("formats 1 day 1 hr", () => {
    assert.equal(formatLedgersHuman(LEDGERS_PER_DAY + LEDGERS_PER_HOUR), "1 day 1 hr");
  });

  it("formats sub-hour ledger counts", () => {
    const result = formatLedgersHuman(500);
    assert.equal(result, "500 ledgers");
  });

  it("formats exactly 1 hour", () => {
    assert.equal(formatLedgersHuman(LEDGERS_PER_HOUR), "1 hr");
  });

  it("formats 2 days 3 hr", () => {
    assert.equal(
      formatLedgersHuman(2 * LEDGERS_PER_DAY + 3 * LEDGERS_PER_HOUR),
      "2 days 3 hr",
    );
  });
});

// ── humanToLedgers ───────────────────────────────────────────────────────────

describe("humanToLedgers", () => {
  it("converts 0 days 0 hours to 0", () => {
    assert.equal(humanToLedgers(0, 0), 0);
  });

  it("converts 14 days 0 hours to default delay", () => {
    assert.equal(humanToLedgers(14, 0), DEFAULT_INACTIVITY_DELAY_LEDGERS);
  });

  it("converts 1 day 12 hours correctly", () => {
    assert.equal(humanToLedgers(1, 12), LEDGERS_PER_DAY + 12 * LEDGERS_PER_HOUR);
  });

  it("converts 0 days 1 hour to LEDGERS_PER_HOUR", () => {
    assert.equal(humanToLedgers(0, 1), LEDGERS_PER_HOUR);
  });

  it("round-trips with formatLedgersHuman for whole day values", () => {
    for (const days of [1, 7, 14, 30]) {
      const ledgers = humanToLedgers(days, 0);
      const formatted = formatLedgersHuman(ledgers);
      assert.match(formatted, new RegExp(`${days} day`));
    }
  });
});

// ── computeInactivityState ───────────────────────────────────────────────────

describe("computeInactivityState", () => {
  it("not eligible when elapsed < required", () => {
    const state = computeInactivityState(1000, 1500, 1000);
    assert.equal(state.elapsedLedgers, 500);
    assert.equal(state.remainingLedgers, 500);
    assert.equal(state.isEligible, false);
  });

  it("eligible when elapsed === required", () => {
    const state = computeInactivityState(1000, 2000, 1000);
    assert.equal(state.elapsedLedgers, 1000);
    assert.equal(state.remainingLedgers, 0);
    assert.equal(state.isEligible, true);
  });

  it("eligible when elapsed > required", () => {
    const state = computeInactivityState(1000, 3000, 1000);
    assert.equal(state.elapsedLedgers, 2000);
    assert.equal(state.remainingLedgers, 0);
    assert.equal(state.isEligible, true);
  });

  it("elapsed is clamped to 0 when currentLedger < lastActiveLedger", () => {
    const state = computeInactivityState(2000, 1000, 500);
    assert.equal(state.elapsedLedgers, 0);
    assert.equal(state.isEligible, false);
  });

  it("stores lastActiveLedger and currentLedger verbatim", () => {
    const state = computeInactivityState(999, 1500, 1000);
    assert.equal(state.lastActiveLedger, 999);
    assert.equal(state.currentLedger, 1500);
    assert.equal(state.requiredDelayLedgers, 1000);
  });
});

// ── validateRecoveryConfig ───────────────────────────────────────────────────

function makeGuardians(n: number): Guardian[] {
  return Array.from({ length: n }, (_, i) => ({
    address: `GUARDIAN${String(i).padStart(50, "0")}`,
    kind: "Ed25519" as const,
  }));
}

describe("validateRecoveryConfig", () => {
  it("rejects empty recovery_signers", () => {
    const cfg: RecoveryConfig = {
      recovery_signers: [],
      threshold: 1,
      inactivity_delay_ledgers: 1000,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /at least one/i.test(e)));
  });

  it("rejects more than MAX_RECOVERY_SIGNERS guardians", () => {
    const cfg: RecoveryConfig = {
      recovery_signers: makeGuardians(MAX_RECOVERY_SIGNERS + 1),
      threshold: 1,
      inactivity_delay_ledgers: 1000,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => e.includes(String(MAX_RECOVERY_SIGNERS))));
  });

  it("accepts exactly MAX_RECOVERY_SIGNERS guardians", () => {
    const guardians = makeGuardians(MAX_RECOVERY_SIGNERS);
    const cfg: RecoveryConfig = {
      recovery_signers: guardians,
      threshold: 1,
      inactivity_delay_ledgers: 1000,
    };
    const { valid } = validateRecoveryConfig(cfg);
    assert.equal(valid, true);
  });

  it("rejects threshold < 1", () => {
    const cfg: RecoveryConfig = {
      recovery_signers: makeGuardians(3),
      threshold: 0,
      inactivity_delay_ledgers: 1000,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /at least 1/i.test(e)));
  });

  it("rejects threshold > guardians.length", () => {
    const cfg: RecoveryConfig = {
      recovery_signers: makeGuardians(3),
      threshold: 4,
      inactivity_delay_ledgers: 1000,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /cannot exceed/i.test(e)));
  });

  it("accepts threshold === guardians.length", () => {
    const guardians = makeGuardians(3);
    const cfg: RecoveryConfig = {
      recovery_signers: guardians,
      threshold: 3,
      inactivity_delay_ledgers: 1000,
    };
    const { valid } = validateRecoveryConfig(cfg);
    assert.equal(valid, true);
  });

  it("rejects duplicate guardian addresses", () => {
    const guardians = makeGuardians(2);
    guardians[1] = { ...guardians[0] }; // duplicate
    const cfg: RecoveryConfig = {
      recovery_signers: guardians,
      threshold: 1,
      inactivity_delay_ledgers: 1000,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /duplicate/i.test(e)));
  });

  it("rejects inactivity_delay_ledgers < 1", () => {
    const cfg: RecoveryConfig = {
      recovery_signers: makeGuardians(2),
      threshold: 1,
      inactivity_delay_ledgers: 0,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /at least 1 ledger/i.test(e)));
  });

  it("accepts a valid 2-of-3 config", () => {
    const cfg: RecoveryConfig = {
      recovery_signers: makeGuardians(3),
      threshold: 2,
      inactivity_delay_ledgers: DEFAULT_INACTIVITY_DELAY_LEDGERS,
    };
    const { valid, errors } = validateRecoveryConfig(cfg);
    assert.equal(valid, true);
    assert.deepEqual(errors, []);
  });
});
