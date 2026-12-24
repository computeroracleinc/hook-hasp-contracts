/**
 * Unit tests for Timelocked Signer Rotation Tracker helpers (issue #229).
 *
 * Covers:
 *   - formatCountdown: countdown string formatting
 *   - isProposalReady: Pending + eta check
 *   - secondsUntilReady: remaining seconds
 *   - proposalLifecycle: Pending-waiting, Pending-ready, terminal transitions
 *   - validateProposalForm: Add and Remove validation
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatCountdown,
  isProposalReady,
  secondsUntilReady,
  proposalLifecycle,
  validateProposalForm,
} from "../src/timelock-queue/types.js";
import type { SignerProposal, ProposalFormState } from "../src/timelock-queue/types.js";

// ── Test fixtures ─────────────────────────────────────────────────────────────

const NOW = 1_700_000_000; // fixed reference timestamp (seconds)

function makeProposal(
  overrides: Partial<SignerProposal> = {},
): SignerProposal {
  return {
    id: 1,
    contextRuleId: 0,
    action: { kind: "Add", signerAddress: "GABC123", signerKind: "Ed25519" },
    eta: NOW + 3600, // 1 hour from NOW
    status: "Pending",
    proposer: "GPROPOSER0000000000000000000000000000000000000000000",
    ...overrides,
  };
}

// ── formatCountdown ───────────────────────────────────────────────────────────

describe("formatCountdown", () => {
  it("returns 'Ready' for 0 seconds", () => {
    assert.equal(formatCountdown(0), "Ready");
  });

  it("returns 'Ready' for negative seconds", () => {
    assert.equal(formatCountdown(-1), "Ready");
  });

  it("formats seconds only", () => {
    assert.equal(formatCountdown(45), "45s");
  });

  it("formats minutes and seconds", () => {
    assert.equal(formatCountdown(90), "1m 30s");
  });

  it("formats hours, minutes, seconds", () => {
    assert.equal(formatCountdown(3661), "1h 1m 1s");
  });

  it("formats days, hours, minutes, seconds", () => {
    assert.equal(formatCountdown(90061), "1d 1h 1m 1s");
  });

  it("formats exactly 1 day", () => {
    assert.equal(formatCountdown(86400), "1d");
  });

  it("formats exactly 1 hour", () => {
    assert.equal(formatCountdown(3600), "1h");
  });

  it("formats exactly 1 minute", () => {
    assert.equal(formatCountdown(60), "1m");
  });
});

// ── isProposalReady ───────────────────────────────────────────────────────────

describe("isProposalReady", () => {
  it("returns false for a Pending proposal before eta", () => {
    const p = makeProposal({ eta: NOW + 100 });
    assert.equal(isProposalReady(p, NOW), false);
  });

  it("returns true for a Pending proposal at exactly eta", () => {
    const p = makeProposal({ eta: NOW });
    assert.equal(isProposalReady(p, NOW), true);
  });

  it("returns true for a Pending proposal past eta", () => {
    const p = makeProposal({ eta: NOW - 1 });
    assert.equal(isProposalReady(p, NOW), true);
  });

  it("returns false for Executed proposal even if eta passed", () => {
    const p = makeProposal({ eta: NOW - 1, status: "Executed" });
    assert.equal(isProposalReady(p, NOW), false);
  });

  it("returns false for Cancelled proposal even if eta passed", () => {
    const p = makeProposal({ eta: NOW - 1, status: "Cancelled" });
    assert.equal(isProposalReady(p, NOW), false);
  });
});

// ── secondsUntilReady ─────────────────────────────────────────────────────────

describe("secondsUntilReady", () => {
  it("returns positive seconds when eta is in the future", () => {
    const p = makeProposal({ eta: NOW + 500 });
    assert.equal(secondsUntilReady(p, NOW), 500);
  });

  it("returns 0 when eta equals now", () => {
    const p = makeProposal({ eta: NOW });
    assert.equal(secondsUntilReady(p, NOW), 0);
  });

  it("returns 0 when eta is in the past", () => {
    const p = makeProposal({ eta: NOW - 100 });
    assert.equal(secondsUntilReady(p, NOW), 0);
  });

  it("returns 0 for non-Pending proposals", () => {
    const executed = makeProposal({ eta: NOW + 100, status: "Executed" });
    const cancelled = makeProposal({ eta: NOW + 100, status: "Cancelled" });
    assert.equal(secondsUntilReady(executed, NOW), 0);
    assert.equal(secondsUntilReady(cancelled, NOW), 0);
  });
});

// ── proposalLifecycle ─────────────────────────────────────────────────────────

describe("proposalLifecycle", () => {
  it("returns pending-waiting when Pending and before eta", () => {
    const p = makeProposal({ eta: NOW + 100 });
    assert.equal(proposalLifecycle(p, NOW), "pending-waiting");
  });

  it("returns pending-ready when Pending and eta reached", () => {
    const p = makeProposal({ eta: NOW });
    assert.equal(proposalLifecycle(p, NOW), "pending-ready");
  });

  it("returns pending-ready when Pending and past eta", () => {
    const p = makeProposal({ eta: NOW - 1 });
    assert.equal(proposalLifecycle(p, NOW), "pending-ready");
  });

  it("returns terminal for Executed", () => {
    const p = makeProposal({ status: "Executed" });
    assert.equal(proposalLifecycle(p, NOW), "terminal");
  });

  it("returns terminal for Cancelled", () => {
    const p = makeProposal({ status: "Cancelled" });
    assert.equal(proposalLifecycle(p, NOW), "terminal");
  });

  it("transitions: waiting → ready as time advances", () => {
    const eta = NOW + 50;
    const p = makeProposal({ eta });
    assert.equal(proposalLifecycle(p, NOW), "pending-waiting");
    assert.equal(proposalLifecycle(p, NOW + 50), "pending-ready");
    assert.equal(proposalLifecycle(p, NOW + 100), "pending-ready");
  });
});

// ── validateProposalForm ──────────────────────────────────────────────────────

describe("validateProposalForm", () => {
  it("accepts a valid Add form", () => {
    const form: ProposalFormState = {
      contextRuleId: 0,
      action: "Add",
      signerAddress: "GABC",
      signerKind: "Ed25519",
      signerId: 0,
    };
    assert.equal(validateProposalForm(form).valid, true);
  });

  it("accepts a valid Remove form", () => {
    const form: ProposalFormState = {
      contextRuleId: 1,
      action: "Remove",
      signerAddress: "",
      signerKind: "",
      signerId: 5,
    };
    assert.equal(validateProposalForm(form).valid, true);
  });

  it("rejects negative context rule ID", () => {
    const form: ProposalFormState = {
      contextRuleId: -1,
      action: "Add",
      signerAddress: "GABC",
      signerKind: "Ed25519",
      signerId: 0,
    };
    const { valid, errors } = validateProposalForm(form);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /context rule/i.test(e)));
  });

  it("rejects Add form with empty signer address", () => {
    const form: ProposalFormState = {
      contextRuleId: 0,
      action: "Add",
      signerAddress: "",
      signerKind: "Ed25519",
      signerId: 0,
    };
    const { valid, errors } = validateProposalForm(form);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /address/i.test(e)));
  });

  it("rejects Add form with empty signer kind", () => {
    const form: ProposalFormState = {
      contextRuleId: 0,
      action: "Add",
      signerAddress: "GABC",
      signerKind: "",
      signerId: 0,
    };
    const { valid, errors } = validateProposalForm(form);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /kind/i.test(e)));
  });

  it("rejects Remove form with negative signer ID", () => {
    const form: ProposalFormState = {
      contextRuleId: 0,
      action: "Remove",
      signerAddress: "",
      signerKind: "",
      signerId: -1,
    };
    const { valid, errors } = validateProposalForm(form);
    assert.equal(valid, false);
    assert.ok(errors.some((e) => /signer id/i.test(e)));
  });
});
