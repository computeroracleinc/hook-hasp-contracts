/**
 * GuardianRecoveryMode — issue #231
 *
 * Allows guardians to look up any lost smart account address, see elapsed
 * inactivity vs. required delay, coordinate M-of-N signature collection,
 * and rotate in a fresh owner signer once the inactivity delay has elapsed —
 * all without possessing the lost owner key.
 *
 * Flow:
 *   1. Guardian enters the lost smart account address.
 *   2. App loads RecoveryConfig and InactivityState from chain.
 *   3. If eligible, guardians sign the domain-separated recovery digest.
 *   4. Once threshold signatures are collected, submit recover_signers().
 */

import React, { useState } from "react";
import {
  Guardian,
  GuardianSignature,
  InactivityState,
  RecoveryConfig,
  RecoverySession,
  formatLedgersHuman,
  computeInactivityState,
  MAX_RECOVERY_SIGNERS,
  SignerKind,
  validateRecoveryConfig,
} from "./types";

export interface GuardianRecoveryModeProps {
  /**
   * Load RecoveryConfig and inactivity state for a smart account address.
   * Returns null if the account has no recovery config.
   */
  onLookupAccount: (address: string) => Promise<{
    config: RecoveryConfig;
    inactivity: InactivityState;
    recoveryDigestHex: string;
    nonce: number;
  } | null>;
  /** Called with the final session once threshold signatures are collected. */
  onSubmitRecovery: (session: RecoverySession) => Promise<void>;
  isSubmitting?: boolean;
}

const SIGNER_KINDS: SignerKind[] = ["Ed25519", "Passkey", "HardwareWallet", "Delegated"];

// ── Inactivity countdown bar ──────────────────────────────────────────────────

function InactivityProgressBar({ state }: { state: InactivityState }) {
  const pct = Math.min(100, (state.elapsedLedgers / state.requiredDelayLedgers) * 100);
  return (
    <div style={{ marginBottom: "1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.25rem" }}>
        <span style={{ color: "#94a3b8", fontSize: "0.8rem" }}>Inactivity elapsed</span>
        <span
          style={{
            color: state.isEligible ? "#4ade80" : "#fbbf24",
            fontSize: "0.8rem",
            fontWeight: 600,
          }}
        >
          {formatLedgersHuman(state.elapsedLedgers)} /{" "}
          {formatLedgersHuman(state.requiredDelayLedgers)}
        </span>
      </div>
      <div
        style={{
          height: "8px",
          borderRadius: "4px",
          background: "#1e293b",
          overflow: "hidden",
          border: "1px solid #334155",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${pct}%`,
            background: state.isEligible ? "#16a34a" : "#f59e0b",
            transition: "width 0.3s",
          }}
        />
      </div>
      {!state.isEligible && (
        <p style={{ margin: "0.3rem 0 0", color: "#94a3b8", fontSize: "0.8rem" }}>
          {formatLedgersHuman(state.remainingLedgers)} remaining before recovery is eligible.
        </p>
      )}
      {state.isEligible && (
        <p style={{ margin: "0.3rem 0 0", color: "#4ade80", fontSize: "0.8rem", fontWeight: 600 }}>
          ✅ Account is eligible for guardian recovery.
        </p>
      )}
    </div>
  );
}

// ── Guardian signature collector ──────────────────────────────────────────────

function SignatureCollector({
  config,
  signatures,
  onAddSignature,
}: {
  config: RecoveryConfig;
  signatures: GuardianSignature[];
  onAddSignature: (sig: GuardianSignature) => void;
}) {
  const [selectedGuardian, setSelectedGuardian] = useState<Guardian | null>(null);
  const [signatureBase64, setSignatureBase64] = useState("");
  const [addError, setAddError] = useState("");

  const alreadySigned = new Set(signatures.map((s) => s.guardian.address));

  function handleAdd() {
    setAddError("");
    if (!selectedGuardian) {
      setAddError("Select a guardian.");
      return;
    }
    if (!signatureBase64.trim()) {
      setAddError("Paste the base64 signature.");
      return;
    }
    if (alreadySigned.has(selectedGuardian.address)) {
      setAddError("This guardian has already signed.");
      return;
    }
    onAddSignature({
      guardian: selectedGuardian,
      signatureBase64: signatureBase64.trim(),
      signedAt: new Date(),
    });
    setSignatureBase64("");
    setSelectedGuardian(null);
  }

  const remaining = config.threshold - signatures.length;

  return (
    <div
      style={{
        border: "1px solid #334155",
        borderRadius: "0.375rem",
        padding: "1rem",
        background: "#0f172a",
        marginBottom: "1rem",
      }}
    >
      <p style={{ margin: "0 0 0.75rem", color: "#94a3b8", fontSize: "0.875rem" }}>
        Signatures ({signatures.length} / {config.threshold} required
        {remaining > 0 ? `, ${remaining} more needed` : " — threshold met ✅"})
      </p>

      {signatures.map((sig) => (
        <div
          key={sig.guardian.address}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            marginBottom: "0.4rem",
            color: "#4ade80",
            fontSize: "0.8rem",
          }}
        >
          <span>✔</span>
          <span style={{ fontFamily: "monospace" }}>
            {sig.guardian.label ?? sig.guardian.address.slice(0, 10) + "…"}
          </span>
          <span style={{ color: "#64748b" }}>
            signed {sig.signedAt.toLocaleTimeString()}
          </span>
        </div>
      ))}

      <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.75rem" }}>
        <select
          value={selectedGuardian?.address ?? ""}
          onChange={(e) => {
            const g = config.recovery_signers.find((g) => g.address === e.target.value) ?? null;
            setSelectedGuardian(g);
          }}
          style={{
            padding: "0.4rem 0.5rem",
            borderRadius: "0.25rem",
            border: "1px solid #334155",
            background: "#1e293b",
            color: "#e2e8f0",
            fontSize: "0.875rem",
          }}
        >
          <option value="">— Select guardian —</option>
          {config.recovery_signers
            .filter((g) => !alreadySigned.has(g.address))
            .map((g) => (
              <option key={g.address} value={g.address}>
                {g.label ?? `${g.address.slice(0, 8)}…`} ({g.kind})
              </option>
            ))}
        </select>
        <textarea
          placeholder="Base64-encoded signature of the recovery digest"
          value={signatureBase64}
          onChange={(e) => setSignatureBase64(e.target.value)}
          rows={2}
          style={{
            padding: "0.4rem 0.75rem",
            borderRadius: "0.25rem",
            border: "1px solid #334155",
            background: "#1e293b",
            color: "#e2e8f0",
            fontFamily: "monospace",
            fontSize: "0.75rem",
            resize: "vertical",
          }}
          aria-label="Guardian signature (base64)"
        />
        {addError && (
          <p style={{ margin: 0, color: "#ef4444", fontSize: "0.8rem" }}>{addError}</p>
        )}
        <button
          onClick={handleAdd}
          disabled={signatures.length >= config.threshold}
          style={{
            alignSelf: "flex-start",
            padding: "0.4rem 1rem",
            borderRadius: "0.25rem",
            border: "none",
            cursor: signatures.length >= config.threshold ? "default" : "pointer",
            background: signatures.length >= config.threshold ? "#334155" : "#2563eb",
            color: "#fff",
            fontWeight: 600,
            fontSize: "0.875rem",
          }}
        >
          Add Signature
        </button>
      </div>
    </div>
  );
}

// ── Main GuardianRecoveryMode component ───────────────────────────────────────

export function GuardianRecoveryMode({
  onLookupAccount,
  onSubmitRecovery,
  isSubmitting = false,
}: GuardianRecoveryModeProps) {
  const [accountAddress, setAccountAddress] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [isLooking, setIsLooking] = useState(false);

  const [config, setConfig] = useState<RecoveryConfig | null>(null);
  const [inactivity, setInactivity] = useState<InactivityState | null>(null);
  const [digestHex, setDigestHex] = useState("");
  const [nonce, setNonce] = useState(0);
  const [contextRuleId, setContextRuleId] = useState(0);

  const [newSigners, setNewSigners] = useState<Guardian[]>([]);
  const [newSignerAddress, setNewSignerAddress] = useState("");
  const [newSignerKind, setNewSignerKind] = useState<SignerKind>("Ed25519");
  const [newSignerLabel, setNewSignerLabel] = useState("");
  const [newSignerError, setNewSignerError] = useState("");

  const [signatures, setSignatures] = useState<GuardianSignature[]>([]);
  const [submitError, setSubmitError] = useState("");

  async function handleLookup() {
    setLookupError("");
    setConfig(null);
    setInactivity(null);
    const address = accountAddress.trim();
    if (!address) {
      setLookupError("Enter a smart account address.");
      return;
    }
    setIsLooking(true);
    try {
      const result = await onLookupAccount(address);
      if (result === null) {
        setLookupError("No recovery configuration found for this account.");
        return;
      }
      setConfig(result.config);
      setInactivity(result.inactivity);
      setDigestHex(result.recoveryDigestHex);
      setNonce(result.nonce);
      setSignatures([]);
      setNewSigners([]);
    } catch (err) {
      setLookupError(String(err));
    } finally {
      setIsLooking(false);
    }
  }

  function handleAddNewSigner() {
    setNewSignerError("");
    const address = newSignerAddress.trim();
    if (!address) {
      setNewSignerError("Address is required.");
      return;
    }
    if (newSigners.some((s) => s.address === address)) {
      setNewSignerError("Duplicate signer address.");
      return;
    }
    if (newSigners.length >= MAX_RECOVERY_SIGNERS) {
      setNewSignerError(`Max ${MAX_RECOVERY_SIGNERS} signers.`);
      return;
    }
    setNewSigners([
      ...newSigners,
      { address, kind: newSignerKind, label: newSignerLabel.trim() || undefined },
    ]);
    setNewSignerAddress("");
    setNewSignerLabel("");
  }

  async function handleSubmit() {
    setSubmitError("");
    if (!config || !inactivity) return;
    if (newSigners.length === 0) {
      setSubmitError("Add at least one replacement signer.");
      return;
    }
    if (signatures.length < config.threshold) {
      setSubmitError(`Need ${config.threshold - signatures.length} more signature(s).`);
      return;
    }
    if (!inactivity.isEligible) {
      setSubmitError("Account is not yet eligible for recovery.");
      return;
    }
    const session: RecoverySession = {
      smartAccountAddress: accountAddress.trim(),
      contextRuleId,
      recoveryDigestHex: digestHex,
      nonce,
      newSigners,
      collectedSignatures: signatures,
      inactivityState: inactivity,
    };
    await onSubmitRecovery(session);
  }

  return (
    <div
      style={{
        border: "1px solid #334155",
        borderRadius: "0.5rem",
        padding: "1.5rem",
        background: "#1e293b",
      }}
    >
      <h2 style={{ margin: "0 0 1rem", color: "#f1f5f9", fontSize: "1.125rem" }}>
        🛡️ Guardian Recovery Mode
      </h2>
      <p style={{ margin: "0 0 1.25rem", color: "#94a3b8", fontSize: "0.875rem" }}>
        Look up a lost smart account and complete the M-of-N guardian recovery flow. You do not
        need the original owner key.
      </p>

      {/* Account lookup */}
      <div style={{ display: "flex", gap: "0.75rem", marginBottom: "1.25rem", flexWrap: "wrap" }}>
        <input
          type="text"
          placeholder="Lost smart account address (C…)"
          value={accountAddress}
          onChange={(e) => setAccountAddress(e.target.value)}
          style={{
            flex: 1,
            minWidth: "260px",
            padding: "0.5rem 0.75rem",
            borderRadius: "0.375rem",
            border: "1px solid #334155",
            background: "#0f172a",
            color: "#e2e8f0",
            fontFamily: "monospace",
            fontSize: "0.875rem",
          }}
          aria-label="Lost smart account address"
        />
        <button
          onClick={handleLookup}
          disabled={isLooking}
          style={{
            padding: "0.5rem 1.25rem",
            borderRadius: "0.375rem",
            border: "none",
            cursor: isLooking ? "wait" : "pointer",
            background: "#2563eb",
            color: "#fff",
            fontWeight: 600,
            fontSize: "0.875rem",
          }}
        >
          {isLooking ? "Looking up…" : "Look Up Account"}
        </button>
      </div>
      {lookupError && (
        <p style={{ color: "#ef4444", fontSize: "0.875rem", marginBottom: "1rem" }}>
          {lookupError}
        </p>
      )}

      {/* Recovery details */}
      {config && inactivity && (
        <>
          {/* Inactivity progress */}
          <InactivityProgressBar state={inactivity} />

          {/* Recovery digest */}
          <div style={{ marginBottom: "1rem" }}>
            <p style={{ margin: "0 0 0.3rem", color: "#94a3b8", fontSize: "0.8rem" }}>
              Recovery digest (guardians must sign this exact value):
            </p>
            <code
              style={{
                display: "block",
                padding: "0.4rem 0.75rem",
                borderRadius: "0.25rem",
                background: "#0f172a",
                color: "#a5f3fc",
                fontFamily: "monospace",
                fontSize: "0.75rem",
                wordBreak: "break-all",
              }}
            >
              {digestHex}
            </code>
          </div>

          {/* Context rule */}
          <div style={{ marginBottom: "1rem" }}>
            <label
              htmlFor="context-rule-id"
              style={{ display: "block", color: "#94a3b8", fontSize: "0.8rem", marginBottom: "0.3rem" }}
            >
              Context rule ID to recover
            </label>
            <input
              id="context-rule-id"
              type="number"
              min={0}
              value={contextRuleId}
              onChange={(e) => setContextRuleId(Number(e.target.value))}
              style={{
                width: "100px",
                padding: "0.4rem",
                borderRadius: "0.25rem",
                border: "1px solid #334155",
                background: "#0f172a",
                color: "#e2e8f0",
                fontSize: "0.875rem",
              }}
            />
          </div>

          {/* New signers */}
          <div style={{ marginBottom: "1rem" }}>
            <p style={{ margin: "0 0 0.5rem", color: "#94a3b8", fontSize: "0.875rem" }}>
              Replacement signer(s)
            </p>
            {newSigners.map((s, i) => (
              <div
                key={s.address}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  marginBottom: "0.3rem",
                  color: "#4ade80",
                  fontSize: "0.8rem",
                }}
              >
                <span>✔</span>
                <span style={{ fontFamily: "monospace" }}>
                  {s.label ?? s.address.slice(0, 10) + "…"} ({s.kind})
                </span>
                <button
                  onClick={() => setNewSigners(newSigners.filter((_, idx) => idx !== i))}
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "#ef4444",
                    cursor: "pointer",
                    fontSize: "0.8rem",
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
              <select
                value={newSignerKind}
                onChange={(e) => setNewSignerKind(e.target.value as SignerKind)}
                style={{
                  padding: "0.4rem",
                  borderRadius: "0.25rem",
                  border: "1px solid #334155",
                  background: "#0f172a",
                  color: "#e2e8f0",
                  fontSize: "0.8rem",
                }}
              >
                {SIGNER_KINDS.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
              <input
                type="text"
                placeholder="New signer address"
                value={newSignerAddress}
                onChange={(e) => setNewSignerAddress(e.target.value)}
                style={{
                  flex: 1,
                  minWidth: "200px",
                  padding: "0.4rem 0.75rem",
                  borderRadius: "0.25rem",
                  border: "1px solid #334155",
                  background: "#0f172a",
                  color: "#e2e8f0",
                  fontFamily: "monospace",
                  fontSize: "0.8rem",
                }}
              />
              <input
                type="text"
                placeholder="Label (optional)"
                value={newSignerLabel}
                onChange={(e) => setNewSignerLabel(e.target.value)}
                style={{
                  width: "120px",
                  padding: "0.4rem",
                  borderRadius: "0.25rem",
                  border: "1px solid #334155",
                  background: "#0f172a",
                  color: "#e2e8f0",
                  fontSize: "0.8rem",
                }}
              />
              <button
                onClick={handleAddNewSigner}
                style={{
                  padding: "0.4rem 0.75rem",
                  borderRadius: "0.25rem",
                  border: "none",
                  cursor: "pointer",
                  background: "#0f766e",
                  color: "#fff",
                  fontWeight: 600,
                  fontSize: "0.8rem",
                }}
              >
                + Add
              </button>
            </div>
            {newSignerError && (
              <p style={{ margin: "0.3rem 0 0", color: "#ef4444", fontSize: "0.8rem" }}>
                {newSignerError}
              </p>
            )}
          </div>

          {/* Signature collection */}
          <SignatureCollector
            config={config}
            signatures={signatures}
            onAddSignature={(sig) => setSignatures([...signatures, sig])}
          />

          {submitError && (
            <p style={{ color: "#ef4444", fontSize: "0.875rem", marginBottom: "0.75rem" }}>
              {submitError}
            </p>
          )}

          <button
            onClick={handleSubmit}
            disabled={
              isSubmitting ||
              signatures.length < config.threshold ||
              newSigners.length === 0 ||
              !inactivity.isEligible
            }
            style={{
              padding: "0.625rem 1.5rem",
              borderRadius: "0.375rem",
              border: "none",
              cursor: isSubmitting ? "wait" : "pointer",
              fontWeight: 700,
              background:
                signatures.length >= config.threshold &&
                newSigners.length > 0 &&
                inactivity.isEligible
                  ? "#16a34a"
                  : "#334155",
              color: "#fff",
              fontSize: "0.9rem",
            }}
          >
            {isSubmitting ? "Submitting recovery…" : "Submit Guardian Recovery"}
          </button>
        </>
      )}
    </div>
  );
}

export default GuardianRecoveryMode;
