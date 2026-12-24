/**
 * GuardianConfigPanel — issue #231
 *
 * Allows the account owner to add/remove up to MAX_RECOVERY_SIGNERS (20)
 * guardians (Ed25519, Passkey, hardware wallets), set the recovery threshold,
 * and configure inactivity_delay_ledgers with human-readable day/hour inputs.
 *
 * Client-side enforces:
 *   - 1 ≤ guardians ≤ MAX_RECOVERY_SIGNERS
 *   - 1 ≤ threshold ≤ guardians.length
 *   - No duplicate guardian addresses
 *
 * On submit it calls onSave(config) which the parent wires to
 * set_recovery_config() on the smart account.
 */

import React, { useState } from "react";
import {
  Guardian,
  RecoveryConfig,
  SignerKind,
  MAX_RECOVERY_SIGNERS,
  DEFAULT_INACTIVITY_DELAY_LEDGERS,
  LEDGERS_PER_DAY,
  LEDGERS_PER_HOUR,
  formatLedgersHuman,
  humanToLedgers,
  validateRecoveryConfig,
} from "./types";

export interface GuardianConfigPanelProps {
  /** Current recovery configuration, if any. */
  initial?: RecoveryConfig;
  /** Called with the validated config when the owner clicks Save. */
  onSave: (config: RecoveryConfig) => Promise<void>;
  isSaving?: boolean;
}

const SIGNER_KINDS: SignerKind[] = ["Ed25519", "Passkey", "HardwareWallet", "Delegated"];

function GuardianRow({
  guardian,
  onRemove,
}: {
  guardian: Guardian;
  onRemove: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.375rem",
        background: "#0f172a",
        border: "1px solid #334155",
      }}
    >
      <span
        style={{
          padding: "0.2rem 0.5rem",
          borderRadius: "0.25rem",
          background: "#1e3a5f",
          color: "#93c5fd",
          fontSize: "0.75rem",
          fontWeight: 600,
          whiteSpace: "nowrap",
        }}
      >
        {guardian.kind}
      </span>
      <span
        style={{
          flex: 1,
          fontFamily: "monospace",
          fontSize: "0.8rem",
          color: "#94a3b8",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={guardian.address}
      >
        {guardian.label ? (
          <>
            <strong style={{ color: "#e2e8f0" }}>{guardian.label}</strong>{" "}
            <span>({guardian.address.slice(0, 8)}…{guardian.address.slice(-6)})</span>
          </>
        ) : (
          `${guardian.address.slice(0, 10)}…${guardian.address.slice(-8)}`
        )}
      </span>
      <button
        onClick={onRemove}
        title="Remove guardian"
        style={{
          border: "none",
          background: "transparent",
          color: "#ef4444",
          cursor: "pointer",
          fontWeight: 700,
          fontSize: "1rem",
          lineHeight: 1,
        }}
        aria-label="Remove guardian"
      >
        ✕
      </button>
    </div>
  );
}

export function GuardianConfigPanel({
  initial,
  onSave,
  isSaving = false,
}: GuardianConfigPanelProps) {
  const defaultDelay = initial?.inactivity_delay_ledgers ?? DEFAULT_INACTIVITY_DELAY_LEDGERS;
  const defaultDays = Math.floor(defaultDelay / LEDGERS_PER_DAY);
  const defaultHours = Math.floor((defaultDelay % LEDGERS_PER_DAY) / LEDGERS_PER_HOUR);

  const [guardians, setGuardians] = useState<Guardian[]>(initial?.recovery_signers ?? []);
  const [threshold, setThreshold] = useState(initial?.threshold ?? 1);
  const [delayDays, setDelayDays] = useState(defaultDays);
  const [delayHours, setDelayHours] = useState(defaultHours);

  // Add guardian form state
  const [newAddress, setNewAddress] = useState("");
  const [newKind, setNewKind] = useState<SignerKind>("Ed25519");
  const [newLabel, setNewLabel] = useState("");
  const [addError, setAddError] = useState("");

  const [saveErrors, setSaveErrors] = useState<string[]>([]);

  const computedDelayLedgers = humanToLedgers(delayDays, delayHours);

  function handleAddGuardian() {
    setAddError("");
    const address = newAddress.trim();
    if (!address) {
      setAddError("Address is required.");
      return;
    }
    if (guardians.length >= MAX_RECOVERY_SIGNERS) {
      setAddError(`Maximum ${MAX_RECOVERY_SIGNERS} guardians allowed.`);
      return;
    }
    if (guardians.some((g) => g.address === address)) {
      setAddError("This address is already a guardian.");
      return;
    }
    setGuardians([...guardians, { address, kind: newKind, label: newLabel.trim() || undefined }]);
    setNewAddress("");
    setNewLabel("");
  }

  function handleRemoveGuardian(idx: number) {
    const updated = guardians.filter((_, i) => i !== idx);
    setGuardians(updated);
    // Keep threshold in valid range
    if (threshold > updated.length && updated.length > 0) {
      setThreshold(updated.length);
    }
  }

  async function handleSave() {
    setSaveErrors([]);
    const config: RecoveryConfig = {
      recovery_signers: guardians,
      threshold,
      inactivity_delay_ledgers: computedDelayLedgers,
    };
    const { valid, errors } = validateRecoveryConfig(config);
    if (!valid) {
      setSaveErrors(errors);
      return;
    }
    await onSave(config);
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
        Guardian Configuration
      </h2>

      {/* Guardians list */}
      <div style={{ marginBottom: "1rem" }}>
        <p style={{ margin: "0 0 0.5rem", color: "#94a3b8", fontSize: "0.875rem" }}>
          Guardians ({guardians.length} / {MAX_RECOVERY_SIGNERS})
        </p>
        {guardians.length === 0 && (
          <p style={{ color: "#64748b", fontStyle: "italic", fontSize: "0.875rem" }}>
            No guardians configured.
          </p>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {guardians.map((g, idx) => (
            <GuardianRow key={g.address} guardian={g} onRemove={() => handleRemoveGuardian(idx)} />
          ))}
        </div>
      </div>

      {/* Add guardian form */}
      {guardians.length < MAX_RECOVERY_SIGNERS && (
        <div
          style={{
            border: "1px solid #334155",
            borderRadius: "0.375rem",
            padding: "1rem",
            marginBottom: "1.25rem",
            background: "#0f172a",
          }}
        >
          <p style={{ margin: "0 0 0.75rem", color: "#94a3b8", fontSize: "0.875rem" }}>
            Add guardian
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as SignerKind)}
                style={{
                  padding: "0.4rem 0.5rem",
                  borderRadius: "0.25rem",
                  border: "1px solid #334155",
                  background: "#1e293b",
                  color: "#e2e8f0",
                  fontSize: "0.875rem",
                }}
              >
                {SIGNER_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Guardian address (G… or contract)"
                value={newAddress}
                onChange={(e) => setNewAddress(e.target.value)}
                style={{
                  flex: 1,
                  padding: "0.4rem 0.75rem",
                  borderRadius: "0.25rem",
                  border: "1px solid #334155",
                  background: "#1e293b",
                  color: "#e2e8f0",
                  fontFamily: "monospace",
                  fontSize: "0.875rem",
                }}
                aria-label="Guardian address"
              />
            </div>
            <input
              type="text"
              placeholder="Label (optional)"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              style={{
                padding: "0.4rem 0.75rem",
                borderRadius: "0.25rem",
                border: "1px solid #334155",
                background: "#1e293b",
                color: "#e2e8f0",
                fontSize: "0.875rem",
              }}
              aria-label="Guardian label"
            />
            {addError && (
              <p style={{ margin: 0, color: "#ef4444", fontSize: "0.8rem" }}>{addError}</p>
            )}
            <button
              onClick={handleAddGuardian}
              style={{
                alignSelf: "flex-start",
                padding: "0.4rem 1rem",
                borderRadius: "0.25rem",
                border: "none",
                cursor: "pointer",
                background: "#2563eb",
                color: "#fff",
                fontWeight: 600,
                fontSize: "0.875rem",
              }}
            >
              + Add Guardian
            </button>
          </div>
        </div>
      )}

      {/* Threshold */}
      <div style={{ marginBottom: "1.25rem" }}>
        <label
          htmlFor="threshold"
          style={{ display: "block", color: "#94a3b8", fontSize: "0.875rem", marginBottom: "0.4rem" }}
        >
          Recovery threshold (M-of-{guardians.length || "N"})
        </label>
        <input
          id="threshold"
          type="number"
          min={1}
          max={Math.max(1, guardians.length)}
          value={threshold}
          onChange={(e) => setThreshold(Math.max(1, Math.min(guardians.length || 1, Number(e.target.value))))}
          style={{
            width: "80px",
            padding: "0.4rem 0.75rem",
            borderRadius: "0.25rem",
            border: "1px solid #334155",
            background: "#0f172a",
            color: "#e2e8f0",
            fontSize: "0.875rem",
          }}
        />
      </div>

      {/* Inactivity delay */}
      <div style={{ marginBottom: "1.5rem" }}>
        <p style={{ margin: "0 0 0.4rem", color: "#94a3b8", fontSize: "0.875rem" }}>
          Inactivity delay before guardians can recover
        </p>
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ color: "#cbd5e1", fontSize: "0.875rem" }}>
            <input
              type="number"
              min={0}
              value={delayDays}
              onChange={(e) => setDelayDays(Math.max(0, Number(e.target.value)))}
              style={{
                width: "60px",
                padding: "0.4rem",
                marginRight: "0.3rem",
                borderRadius: "0.25rem",
                border: "1px solid #334155",
                background: "#0f172a",
                color: "#e2e8f0",
                fontSize: "0.875rem",
              }}
            />
            days
          </label>
          <label style={{ color: "#cbd5e1", fontSize: "0.875rem" }}>
            <input
              type="number"
              min={0}
              max={23}
              value={delayHours}
              onChange={(e) => setDelayHours(Math.max(0, Math.min(23, Number(e.target.value))))}
              style={{
                width: "60px",
                padding: "0.4rem",
                marginRight: "0.3rem",
                borderRadius: "0.25rem",
                border: "1px solid #334155",
                background: "#0f172a",
                color: "#e2e8f0",
                fontSize: "0.875rem",
              }}
            />
            hours
          </label>
          <span style={{ color: "#64748b", fontSize: "0.8rem" }}>
            = {computedDelayLedgers.toLocaleString()} ledgers
            ({formatLedgersHuman(computedDelayLedgers)})
          </span>
        </div>
      </div>

      {saveErrors.length > 0 && (
        <div
          style={{
            marginBottom: "1rem",
            padding: "0.75rem",
            borderRadius: "0.375rem",
            background: "rgba(220,38,38,0.1)",
            border: "1px solid #dc2626",
          }}
        >
          {saveErrors.map((err, i) => (
            <p key={i} style={{ margin: i > 0 ? "0.25rem 0 0" : 0, color: "#fca5a5", fontSize: "0.875rem" }}>
              {err}
            </p>
          ))}
        </div>
      )}

      <button
        onClick={handleSave}
        disabled={isSaving}
        style={{
          padding: "0.625rem 1.5rem",
          borderRadius: "0.375rem",
          border: "none",
          cursor: isSaving ? "wait" : "pointer",
          fontWeight: 700,
          background: "#16a34a",
          color: "#fff",
          fontSize: "0.9rem",
        }}
      >
        {isSaving ? "Saving…" : "Save Recovery Config"}
      </button>
    </div>
  );
}

export default GuardianConfigPanel;
