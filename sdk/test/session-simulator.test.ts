import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { encodeContextRule, SessionPolicyClient } from "../src/policies.js";
import {
  classifyContextRuleSigners,
  formatSandboxSimulationBadge,
  getExpiredSessionsBanner,
  getSessionCountdown,
  resolveSessionDurationLedgers,
  SESSION_DURATION_PRESETS,
  SESSION_MAX_DURATION_LEDGERS,
  simulateSessionPolicyCall,
  validateSessionCreationParams,
} from "../src/session-simulator.js";
import type { ContextRule, SessionPolicyRule } from "../src/types.js";

const SAMPLE_RULES: SessionPolicyRule[] = [
  {
    smartAccount: "CACCOUNT111",
    contextRuleId: 1,
    targetContract: "CTOKEN111",
    allowedFns: ["transfer", "approve"],
    validUntilLedger: 5000,
  },
];

describe("simulateSessionPolicyCall", () => {
  it("allows an allowlisted function on the matching CallContract target before expiry", () => {
    const res = simulateSessionPolicyCall(SAMPLE_RULES, {
      targetContract: "CTOKEN111",
      fnName: "transfer",
      currentLedger: 4500,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, true);
    assert.equal(res.matchedRuleId, 1);
  });

  it("blocks a function not present in allowedFns", () => {
    const res = simulateSessionPolicyCall(SAMPLE_RULES, {
      targetContract: "CTOKEN111",
      fnName: "burn",
      currentLedger: 4500,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? "", /SessionError\(4\)/);
  });

  it("blocks calls when no rule exists for the target contract", () => {
    const res = simulateSessionPolicyCall(SAMPLE_RULES, {
      targetContract: "CUNKNOWN999",
      fnName: "transfer",
      currentLedger: 4500,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? "", /SessionError\(1\)/);
  });

  it("blocks calls when the session rule has expired", () => {
    const res = simulateSessionPolicyCall(SAMPLE_RULES, {
      targetContract: "CTOKEN111",
      fnName: "transfer",
      currentLedger: 5001,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? "", /expired/i);
  });

  it("blocks non-CallContract context types", () => {
    const res = simulateSessionPolicyCall(SAMPLE_RULES, {
      targetContract: "CTOKEN111",
      fnName: "transfer",
      currentLedger: 4500,
      contextRuleType: "Default",
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? "", /SessionError\(2\)/);
  });

  it("blocks calls when the matching session rule has been revoked", () => {
    const revokedRules: SessionPolicyRule[] = [
      { ...SAMPLE_RULES[0], revoked: true },
    ];
    const res = simulateSessionPolicyCall(revokedRules, {
      targetContract: "CTOKEN111",
      fnName: "transfer",
      currentLedger: 4500,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? "", /SessionError\(7\)/);
  });

  it("falls back to a newer active rule when an older rule for the same contract is revoked or expired", () => {
    const rules: SessionPolicyRule[] = [
      { ...SAMPLE_RULES[0], contextRuleId: 1, revoked: true },
      { ...SAMPLE_RULES[0], contextRuleId: 2, validUntilLedger: 4000 },
      { ...SAMPLE_RULES[0], contextRuleId: 3, validUntilLedger: 6000 },
    ];
    const res = simulateSessionPolicyCall(rules, {
      targetContract: "CTOKEN111",
      fnName: "transfer",
      currentLedger: 4500,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, true);
    assert.equal(res.matchedRuleId, 3);
  });

  it("blocks rules whose allowed_fns exceeds MAX_ALLOWED_FNS", () => {
    const overflowRule: SessionPolicyRule[] = [
      {
        ...SAMPLE_RULES[0],
        allowedFns: [
          "fn1",
          "fn2",
          "fn3",
          "fn4",
          "fn5",
          "fn6",
          "fn7",
          "fn8",
          "fn9",
          "fn10",
          "fn11",
        ],
      },
    ];
    const res = simulateSessionPolicyCall(overflowRule, {
      targetContract: "CTOKEN111",
      fnName: "fn1",
      currentLedger: 4500,
      contextRuleType: "CallContract",
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason ?? "", /SessionError\(3\)/);
  });
});

describe("Session Key lifecycle UX helpers", () => {
  it("formats sandbox ALLOWED and BLOCKED (Reason) badges", () => {
    const allowedBadge = formatSandboxSimulationBadge({
      allowed: true,
      matchedRuleId: 4,
    });
    assert.equal(allowedBadge.tone, "allowed");
    assert.equal(allowedBadge.badgeText, "ALLOWED");

    const blockedMethod = formatSandboxSimulationBadge({
      allowed: false,
      reason: "SessionError(4): Method 'burn' is not in allowed_fns",
    });
    assert.equal(blockedMethod.tone, "blocked");
    assert.equal(blockedMethod.badgeText, "BLOCKED (Method not in allowlist)");

    const blockedRevoked = formatSandboxSimulationBadge({
      allowed: false,
      reason: "SessionError(7): Session has been revoked by the smart account owner",
    });
    assert.equal(blockedRevoked.badgeText, "BLOCKED (Session revoked)");
  });

  it("resolves duration preset pills and enforces MAX_SESSION_DURATION", () => {
    assert.deepEqual(
      SESSION_DURATION_PRESETS.map((p) => p.label),
      ["1 Hour", "24 Hours", "7 Days"]
    );
    assert.equal(resolveSessionDurationLedgers("1h"), 720);
    assert.equal(resolveSessionDurationLedgers("24h"), 17_280);
    assert.equal(resolveSessionDurationLedgers("7d"), 120_960);
    assert.equal(resolveSessionDurationLedgers("custom", 4320), 4320);

    const validResult = validateSessionCreationParams({
      contextRuleType: "CallContract",
      targetContract: "CTOKEN111",
      allowedFns: ["transfer", "approve"],
      currentLedger: 10_000,
      validUntilLedger: 10_000 + SESSION_MAX_DURATION_LEDGERS,
    });
    assert.equal(validResult.valid, true);
    assert.equal(validResult.durationLedgers, SESSION_MAX_DURATION_LEDGERS);

    const exceededResult = validateSessionCreationParams({
      contextRuleType: "CallContract",
      targetContract: "CTOKEN111",
      allowedFns: ["transfer"],
      currentLedger: 10_000,
      validUntilLedger: 10_000 + SESSION_MAX_DURATION_LEDGERS + 1,
    });
    assert.equal(exceededResult.valid, false);
    assert.equal(exceededResult.errorCode, 6);

    const emptyFnsResult = validateSessionCreationParams({
      contextRuleType: "CallContract",
      targetContract: "CTOKEN111",
      allowedFns: [],
      currentLedger: 10_000,
      validUntilLedger: 10_720,
    });
    assert.equal(emptyFnsResult.valid, false);
    assert.equal(emptyFnsResult.errorCode, 3);

    const wrongContextResult = validateSessionCreationParams({
      contextRuleType: "Default",
      targetContract: "CTOKEN111",
      allowedFns: ["transfer"],
      currentLedger: 10_000,
      validUntilLedger: 10_720,
    });
    assert.equal(wrongContextResult.valid, false);
    assert.equal(wrongContextResult.errorCode, 2);
  });

  it("computes live countdown progress and expired cleanup banner copy", () => {
    const rule: SessionPolicyRule = {
      smartAccount: "CACCOUNT111",
      contextRuleId: 10,
      targetContract: "CDEX111",
      allowedFns: ["swap_exact_in"],
      createdAtLedger: 1000,
      validUntilLedger: 2000,
    };

    const active = getSessionCountdown(rule, 1200);
    assert.equal(active.status, "active");
    assert.equal(active.remainingLedgers, 800);
    assert.equal(active.progressPercent, 80);

    const expiringSoon = getSessionCountdown(rule, 1500);
    assert.equal(expiringSoon.status, "expiring-soon");

    const expired = getSessionCountdown(rule, 2001);
    assert.equal(expired.status, "expired");
    assert.equal(expired.progressPercent, 0);

    const revoked = getSessionCountdown({ ...rule, revoked: true }, 1200);
    assert.equal(revoked.status, "revoked");

    const fourExpired: SessionPolicyRule[] = [1, 2, 3, 4].map((id) => ({
      smartAccount: "CACCOUNT111",
      contextRuleId: id,
      targetContract: "CDEX111",
      allowedFns: ["swap"],
      validUntilLedger: 900,
    }));
    const banner4 = getExpiredSessionsBanner(fourExpired, 1000);
    assert.equal(banner4.shouldShow, true);
    assert.equal(banner4.expiredCount, 4);
    assert.equal(
      banner4.bannerText,
      "4 expired sessions — Prune to keep storage clean"
    );

    const banner1 = getExpiredSessionsBanner([fourExpired[0]], 1000);
    assert.equal(
      banner1.bannerText,
      "1 expired session — Prune to keep storage clean"
    );

    const banner0 = getExpiredSessionsBanner(fourExpired, 800);
    assert.equal(banner0.shouldShow, false);
    assert.equal(banner0.bannerText, null);
  });

  it("distinguishes permanent root account signers from temporary session signers", () => {
    const rootRule: ContextRule = {
      id: 0,
      contextType: { kind: "Default" },
      name: "default",
      signers: [{ kind: "Delegated", address: Keypair.random().publicKey() }],
      policies: [],
    };
    const sessionRule: ContextRule = {
      id: 5,
      contextType: {
        kind: "CallContract",
        contractAddress: StrKey.encodeContract(Buffer.alloc(32, 9)),
      },
      name: "soroswap-session",
      signers: [{ kind: "Delegated", address: Keypair.random().publicKey() }],
      policies: [StrKey.encodeContract(Buffer.alloc(32, 2))],
      validUntil: 25_000,
    };

    const [rootClassified] = classifyContextRuleSigners(rootRule);
    assert.equal(rootClassified.role, "root-owner");
    assert.equal(rootClassified.isPermanent, true);
    assert.equal(rootClassified.canAdministerAccount, true);
    assert.equal(rootClassified.badgeLabel, "Permanent Root Signer");

    const [sessionClassified] = classifyContextRuleSigners(sessionRule);
    assert.equal(sessionClassified.role, "temporary-session");
    assert.equal(sessionClassified.isPermanent, false);
    assert.equal(sessionClassified.canAdministerAccount, false);
    assert.equal(sessionClassified.badgeLabel, "Temporary Session Key");
    assert.equal(sessionClassified.validUntilLedger, 25_000);
  });

  it("builds revoke, panic-revoke-all, and prune_expired_sessions Soroban operations", () => {
    const policyContract = StrKey.encodeContract(Buffer.alloc(32, 1));
    const smartAccount = StrKey.encodeContract(Buffer.alloc(32, 2));
    const targetDapp = StrKey.encodeContract(Buffer.alloc(32, 3));
    const client = new SessionPolicyClient(
      policyContract,
      "https://soroban-testnet.stellar.org",
      "Test SDF Network ; September 2015"
    );

    const revokeOp = client.buildRevokeSessionOp(7, smartAccount);
    assert.ok(revokeOp);

    const panicOps = client.buildPanicRevokeAllOps([7, 8, 7, 9], smartAccount);
    assert.equal(panicOps.length, 3);

    const expiredRule: ContextRule = {
      id: 12,
      contextType: { kind: "CallContract", contractAddress: targetDapp },
      name: "expired-game-session",
      signers: [{ kind: "Delegated", address: Keypair.random().publicKey() }],
      policies: [policyContract],
      validUntil: 1000,
    };
    assert.ok(encodeContextRule(expiredRule));
    const pruneOp = client.buildPruneExpiredSessionsOp([expiredRule], smartAccount);
    assert.ok(pruneOp);
  });
});
