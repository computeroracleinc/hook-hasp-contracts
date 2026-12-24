import { Address, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { encodeContextRuleType, encodeSigner } from "./smart-account.js";
import type { ContextRule } from "./types.js";

/**
 * Helper to encode `SessionAccountParams` for `session-policy` installation.
 */
export function encodeSessionPolicyParams(allowedFns: string[]): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("allowed_fns", { type: "symbol" }),
      val: xdr.ScVal.scvVec(
        allowedFns.map((fn) => nativeToScVal(fn, { type: "symbol" }))
      ),
    }),
  ]);
}

/**
 * Encodes a `ContextRule` struct with canonically sorted map keys matching
 * `stellar_accounts::smart_account::ContextRule`.
 */
export function encodeContextRule(rule: ContextRule): xdr.ScVal {
  const validUntilVal =
    rule.validUntil === undefined
      ? xdr.ScVal.scvVoid()
      : nativeToScVal(rule.validUntil, { type: "u32" });

  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("context_type", { type: "symbol" }),
      val: encodeContextRuleType(rule.contextType),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("id", { type: "symbol" }),
      val: nativeToScVal(rule.id, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("name", { type: "symbol" }),
      val: nativeToScVal(rule.name, { type: "string" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("policies", { type: "symbol" }),
      val: xdr.ScVal.scvVec(rule.policies.map((addr) => new Address(addr).toScVal())),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("policy_ids", { type: "symbol" }),
      val: xdr.ScVal.scvVec(
        (rule.policyIds ?? []).map((id) => nativeToScVal(id, { type: "u32" }))
      ),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("signer_ids", { type: "symbol" }),
      val: xdr.ScVal.scvVec(
        (rule.signerIds ?? []).map((id) => nativeToScVal(id, { type: "u32" }))
      ),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("signers", { type: "symbol" }),
      val: xdr.ScVal.scvVec(rule.signers.map(encodeSigner)),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("valid_until", { type: "symbol" }),
      val: validUntilVal,
    }),
  ]);
}

/**
 * Helper to encode `RecipientAllowlistParams` for `recipient-allowlist-policy`.
 */
export function encodeRecipientAllowlistParams(allowedRecipients: string[]): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: nativeToScVal("allowed_recipients", { type: "symbol" }),
      val: xdr.ScVal.scvVec(
        allowedRecipients.map((addr) => new Address(addr).toScVal())
      ),
    }),
  ]);
}

/**
 * Typed client for `session-policy`.
 */
export class SessionPolicyClient {
  public readonly contract: Contract;
  public readonly server: rpc.Server;
  public readonly networkPassphrase: string;

  constructor(contractId: string, rpcUrl: string, networkPassphrase: string) {
    this.contract = new Contract(contractId);
    this.server = new rpc.Server(rpcUrl);
    this.networkPassphrase = networkPassphrase;
  }

  /**
   * Builds a `create_session(params, context_rule, smart_account)` operation.
   */
  buildCreateSessionOp(
    allowedFns: string[],
    contextRule: ContextRule,
    smartAccount: string
  ): xdr.Operation {
    return this.contract.call(
      "create_session",
      encodeSessionPolicyParams(allowedFns),
      encodeContextRule(contextRule),
      new Address(smartAccount).toScVal()
    );
  }

  /**
   * Builds an instant `revoke_session(session_id, smart_account)` operation.
   */
  buildRevokeSessionOp(sessionId: number, smartAccount: string): xdr.Operation {
    return this.contract.call(
      "revoke_session",
      nativeToScVal(sessionId, { type: "u32" }),
      new Address(smartAccount).toScVal()
    );
  }

  /**
   * Builds one `revoke_session` operation per unique active session ID for
   * panic-revoke flows. Note: Soroban limits transactions to a single host
   * function invocation; callers should submit each operation sequentially.
   */
  buildPanicRevokeAllOps(
    activeSessionIds: number[],
    smartAccount: string
  ): xdr.Operation[] {
    const uniqueIds = Array.from(new Set(activeSessionIds));
    return uniqueIds.map((sessionId) =>
      this.buildRevokeSessionOp(sessionId, smartAccount)
    );
  }

  /**
   * Builds a `reclaim_storage(context_rule, smart_account)` operation.
   */
  buildReclaimStorageOp(
    contextRule: ContextRule,
    smartAccount: string
  ): xdr.Operation {
    return this.contract.call(
      "reclaim_storage",
      encodeContextRule(contextRule),
      new Address(smartAccount).toScVal()
    );
  }

  /**
   * Builds a `prune_expired_sessions(context_rules, smart_account)` operation.
   */
  buildPruneExpiredSessionsOp(
    expiredRules: ContextRule[],
    smartAccount: string
  ): xdr.Operation {
    return this.contract.call(
      "prune_expired_sessions",
      xdr.ScVal.scvVec(expiredRules.map(encodeContextRule)),
      new Address(smartAccount).toScVal()
    );
  }

  /**
   * Reads `get_allowed_fns(context_rule_id, smart_account)` from `session-policy`.
   */
  async getAllowedFns(
    sourcePublicKey: string,
    contextRuleId: number,
    smartAccount: string
  ): Promise<string[]> {
    const account = await this.server.getAccount(sourcePublicKey);
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        this.contract.call(
          "get_allowed_fns",
          nativeToScVal(contextRuleId, { type: "u32" }),
          new Address(smartAccount).toScVal()
        )
      )
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) {
      throw new Error(`SessionPolicy simulation failed: ${JSON.stringify(sim)}`);
    }
    return scValToNative(sim.result.retval) as string[];
  }

  /**
   * Reads `is_revoked(session_id, smart_account)` from `session-policy`.
   */
  async isRevoked(
    sourcePublicKey: string,
    sessionId: number,
    smartAccount: string
  ): Promise<boolean> {
    const account = await this.server.getAccount(sourcePublicKey);
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        this.contract.call(
          "is_revoked",
          nativeToScVal(sessionId, { type: "u32" }),
          new Address(smartAccount).toScVal()
        )
      )
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) {
      throw new Error(`SessionPolicy is_revoked failed: ${JSON.stringify(sim)}`);
    }
    return Boolean(scValToNative(sim.result.retval));
  }

  /**
   * Calls `check_policy(context_rule_id, smart_account, fn_name)` via Soroban RPC simulation.
   */
  async checkPolicy(
    sourcePublicKey: string,
    contextRuleId: number,
    smartAccount: string,
    fnName: string
  ): Promise<{ wouldPass: boolean; fnAllowed: boolean }> {
    const account = await this.server.getAccount(sourcePublicKey);
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        this.contract.call(
          "check_policy",
          nativeToScVal(contextRuleId, { type: "u32" }),
          new Address(smartAccount).toScVal(),
          nativeToScVal(fnName, { type: "symbol" })
        )
      )
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result) {
      throw new Error(`SessionPolicy check_policy failed: ${JSON.stringify(sim)}`);
    }
    const [wouldPass, fnAllowed] = scValToNative(sim.result.retval) as [boolean, boolean];
    return {
      wouldPass: Boolean(wouldPass),
      fnAllowed: Boolean(fnAllowed),
    };
  }
}
