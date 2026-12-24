/**
 * UpgradeWizard — issue #230
 *
 * 3-step self-upgrade authorization wizard:
 *
 *   Step 1 – Diff & Verification
 *     Shows current vs target 32-byte WASM hash, changelog summary, audit
 *     badge link, and reproducible build verification link.
 *
 *   Step 2 – Pre-flight Simulation
 *     Runs a dry-run simulation of upgrade(new_wasm_hash), verifies auth
 *     requirements and post-upgrade validation hook success.
 *
 *   Step 3 – Sign & Verify
 *     Collects signer authorization, submits the transaction, and re-queries
 *     the account's live WASM hash to confirm upgrade completion.
 *
 * Arbitrary unvetted custom WASM hashes are gated behind an explicit
 * "Advanced Developer Mode" confirmation to prevent accidental unverified
 * upgrades.
 */

import React, { useState } from "react";
import {
  ReleaseEntry,
  SimulationResult,
  WasmHashHex,
  WizardStep,
  truncateHash,
  validateWasmHash,
} from "./types";

export interface UpgradeWizardProps {
  /** Currently deployed WASM hash (hex). */
  deployedHashHex: WasmHashHex;
  /** Target release from the vetted manifest. */
  targetRelease: ReleaseEntry;
  /**
   * Run a dry-run simulation of upgrade(targetHash).
   * Resolves with the simulation result.
   */
  onSimulate: (targetHashHex: WasmHashHex) => Promise<SimulationResult>;
  /**
   * Submit the upgrade transaction after simulation passes.
   * Resolves with the new live WASM hash after the transaction confirms.
   */
  onUpgrade: (targetHashHex: WasmHashHex) => Promise<{ confirmedHashHex: WasmHashHex }>;
  onClose: () => void;
}

// ── Step indicators ───────────────────────────────────────────────────────────

function StepIndicator({ step, current }: { step: WizardStep; current: WizardStep }) {
  const steps: WizardStep[] = ["diff", "simulation", "sign"];
  const labels: Record<WizardStep, string> = {
    diff: "1. Diff & Verify",
    simulation: "2. Pre-flight",
    sign: "3. Sign & Confirm",
  };
  const idx = steps.indexOf(step);
  const curIdx = steps.indexOf(current);
  const done = idx < curIdx;
  const active = idx === curIdx;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.4rem",
        padding: "0.4rem 0.75rem",
        borderRadius: "0.25rem",
        background: done ? "#14532d" : active ? "#1e3a5f" : "transparent",
        border: `1px solid ${done ? "#16a34a" : active ? "#2563eb" : "#334155"}`,
        color: done ? "#4ade80" : active ? "#93c5fd" : "#64748b",
        fontWeight: active ? 700 : 400,
        fontSize: "0.8rem",
        whiteSpace: "nowrap",
      }}
    >
      {done ? "✔" : null} {labels[step]}
    </div>
  );
}

// ── Step 1: Diff & Verification ───────────────────────────────────────────────

function DiffStep({
  deployedHashHex,
  targetRelease,
  advancedMode,
  customHash,
  onCustomHashChange,
  onToggleAdvanced,
  onNext,
}: {
  deployedHashHex: WasmHashHex;
  targetRelease: ReleaseEntry;
  advancedMode: boolean;
  customHash: string;
  onCustomHashChange: (v: string) => void;
  onToggleAdvanced: () => void;
  onNext: (hash: WasmHashHex) => void;
}) {
  const [advancedConfirmed, setAdvancedConfirmed] = useState(false);
  const [customHashError, setCustomHashError] = useState("");

  const effectiveHash = advancedMode && advancedConfirmed && customHash.trim()
    ? customHash.trim().toLowerCase()
    : targetRelease.wasmHashHex;

  function handleNext() {
    if (advancedMode && advancedConfirmed) {
      const { valid, error } = validateWasmHash(customHash);
      if (!valid) {
        setCustomHashError(error ?? "Invalid hash.");
        return;
      }
      setCustomHashError("");
    }
    onNext(effectiveHash);
  }

  return (
    <div>
      <h3 style={{ margin: "0 0 1rem", color: "#f1f5f9" }}>Diff & Verification</h3>

      {/* Hash comparison table */}
      <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: "1.25rem" }}>
        <thead>
          <tr>
            {["", "WASM Hash (32 bytes)"].map((h) => (
              <th
                key={h}
                style={{
                  textAlign: "left",
                  padding: "0.4rem 0.5rem",
                  color: "#64748b",
                  fontSize: "0.75rem",
                  borderBottom: "1px solid #334155",
                }}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style={{ padding: "0.5rem", color: "#94a3b8", fontSize: "0.8rem", whiteSpace: "nowrap" }}>
              Current (deployed)
            </td>
            <td style={{ padding: "0.5rem" }}>
              <code
                style={{ fontFamily: "monospace", fontSize: "0.75rem", color: "#fbbf24", wordBreak: "break-all" }}
                title={deployedHashHex}
              >
                {deployedHashHex}
              </code>
            </td>
          </tr>
          <tr>
            <td style={{ padding: "0.5rem", color: "#94a3b8", fontSize: "0.8rem", whiteSpace: "nowrap" }}>
              Target v{targetRelease.version}
            </td>
            <td style={{ padding: "0.5rem" }}>
              <code
                style={{ fontFamily: "monospace", fontSize: "0.75rem", color: "#4ade80", wordBreak: "break-all" }}
                title={targetRelease.wasmHashHex}
              >
                {targetRelease.wasmHashHex}
              </code>
            </td>
          </tr>
        </tbody>
      </table>

      {/* Changelog */}
      <div style={{ marginBottom: "1rem" }}>
        <p style={{ margin: "0 0 0.3rem", color: "#94a3b8", fontSize: "0.8rem" }}>Changelog</p>
        <p style={{ margin: 0, color: "#e2e8f0", fontSize: "0.875rem", lineHeight: 1.5 }}>
          {targetRelease.changelogSummary}
        </p>
      </div>

      {/* Audit badge + reproducible build */}
      <div style={{ display: "flex", gap: "1rem", marginBottom: "1.25rem", flexWrap: "wrap" }}>
        {targetRelease.auditBadgeUrl && (
          <a
            href={targetRelease.auditBadgeUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#60a5fa", fontSize: "0.875rem" }}
          >
            🛡️ Audit Report ↗
          </a>
        )}
        {targetRelease.reproducibleBuildUrl && (
          <a
            href={targetRelease.reproducibleBuildUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#60a5fa", fontSize: "0.875rem" }}
          >
            🔁 Reproducible Build Verification ↗
          </a>
        )}
      </div>

      {/* Advanced Developer Mode gate */}
      <div
        style={{
          borderTop: "1px solid #334155",
          paddingTop: "1rem",
          marginBottom: "1.25rem",
        }}
      >
        <button
          onClick={onToggleAdvanced}
          style={{
            border: "none",
            background: "transparent",
            color: "#64748b",
            cursor: "pointer",
            fontSize: "0.8rem",
            padding: 0,
          }}
        >
          {advancedMode ? "▾" : "▸"} Advanced Developer Mode
        </button>

        {advancedMode && (
          <div
            style={{
              marginTop: "0.75rem",
              padding: "0.75rem",
              borderRadius: "0.375rem",
              background: "rgba(220,38,38,0.08)",
              border: "1px solid #dc2626",
            }}
          >
            <p style={{ margin: "0 0 0.5rem", color: "#fca5a5", fontSize: "0.8rem", fontWeight: 600 }}>
              ⚠️ DANGER: Custom unvetted WASM hashes can brick your account or introduce malicious
              code. Only use if you have independently verified the hash matches a known-good build.
            </p>
            <input
              type="text"
              placeholder="Custom 64-char hex WASM hash"
              value={customHash}
              onChange={(e) => { onCustomHashChange(e.target.value); setCustomHashError(""); }}
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "0.4rem 0.75rem",
                borderRadius: "0.25rem",
                border: "1px solid #dc2626",
                background: "#0f172a",
                color: "#fca5a5",
                fontFamily: "monospace",
                fontSize: "0.75rem",
                marginBottom: "0.5rem",
              }}
              aria-label="Custom WASM hash"
            />
            {customHashError && (
              <p style={{ margin: "0 0 0.5rem", color: "#ef4444", fontSize: "0.75rem" }}>
                {customHashError}
              </p>
            )}
            <label
              style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}
            >
              <input
                type="checkbox"
                checked={advancedConfirmed}
                onChange={(e) => setAdvancedConfirmed(e.target.checked)}
              />
              <span style={{ color: "#fca5a5", fontSize: "0.8rem" }}>
                I understand I am using an unvetted hash and accept all risks.
              </span>
            </label>
          </div>
        )}
      </div>

      <button
        onClick={handleNext}
        disabled={advancedMode && !advancedConfirmed}
        style={{
          padding: "0.625rem 1.5rem",
          borderRadius: "0.375rem",
          border: "none",
          cursor: advancedMode && !advancedConfirmed ? "not-allowed" : "pointer",
          fontWeight: 700,
          background: advancedMode && !advancedConfirmed ? "#334155" : "#2563eb",
          color: "#fff",
          fontSize: "0.9rem",
        }}
      >
        Continue to Pre-flight Simulation →
      </button>
    </div>
  );
}

// ── Step 2: Pre-flight Simulation ─────────────────────────────────────────────

function SimulationStep({
  targetHashHex,
  simulation,
  onRunSimulation,
  onNext,
  onBack,
}: {
  targetHashHex: WasmHashHex;
  simulation: SimulationResult;
  onRunSimulation: () => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const canProceed = simulation.status === "success" && simulation.validationHookPassed;

  return (
    <div>
      <h3 style={{ margin: "0 0 1rem", color: "#f1f5f9" }}>Pre-flight Simulation</h3>
      <p style={{ margin: "0 0 0.75rem", color: "#94a3b8", fontSize: "0.875rem" }}>
        A dry-run of{" "}
        <code style={{ fontFamily: "monospace", color: "#a5f3fc" }}>
          upgrade({truncateHash(targetHashHex)})
        </code>{" "}
        is submitted to verify auth requirements and the post-upgrade validation hook before
        signing.
      </p>

      {simulation.status === "idle" && (
        <button
          onClick={onRunSimulation}
          style={{
            padding: "0.6rem 1.25rem",
            borderRadius: "0.375rem",
            border: "none",
            cursor: "pointer",
            fontWeight: 700,
            background: "#0f766e",
            color: "#fff",
            fontSize: "0.9rem",
            marginBottom: "1rem",
          }}
        >
          ▶ Run Dry-Run Simulation
        </button>
      )}

      {simulation.status === "running" && (
        <p style={{ color: "#fbbf24", fontSize: "0.875rem", marginBottom: "1rem" }}>
          ⏳ Simulation running…
        </p>
      )}

      {simulation.status === "failed" && (
        <div
          style={{
            padding: "0.75rem",
            borderRadius: "0.375rem",
            background: "rgba(220,38,38,0.1)",
            border: "1px solid #dc2626",
            marginBottom: "1rem",
          }}
        >
          <p style={{ margin: "0 0 0.3rem", color: "#fca5a5", fontWeight: 600, fontSize: "0.875rem" }}>
            ✗ Simulation failed
          </p>
          {simulation.errorMessage && (
            <code
              style={{
                display: "block",
                fontFamily: "monospace",
                fontSize: "0.75rem",
                color: "#fca5a5",
                marginTop: "0.3rem",
              }}
            >
              {simulation.errorMessage}
            </code>
          )}
          <button
            onClick={onRunSimulation}
            style={{
              marginTop: "0.5rem",
              padding: "0.3rem 0.75rem",
              borderRadius: "0.25rem",
              border: "1px solid #dc2626",
              background: "transparent",
              color: "#fca5a5",
              cursor: "pointer",
              fontSize: "0.8rem",
            }}
          >
            Retry
          </button>
        </div>
      )}

      {simulation.status === "success" && (
        <div
          style={{
            padding: "0.75rem",
            borderRadius: "0.375rem",
            background: "rgba(22,163,74,0.1)",
            border: "1px solid #16a34a",
            marginBottom: "1rem",
          }}
        >
          <p style={{ margin: "0 0 0.4rem", color: "#4ade80", fontWeight: 600, fontSize: "0.875rem" }}>
            ✔ Simulation passed
          </p>
          {simulation.authRequirements && (
            <p style={{ margin: "0 0 0.3rem", color: "#86efac", fontSize: "0.8rem" }}>
              Auth: {simulation.authRequirements}
            </p>
          )}
          <p style={{ margin: 0, color: "#86efac", fontSize: "0.8rem" }}>
            Post-upgrade validation hook:{" "}
            {simulation.validationHookPassed
              ? "✔ passed"
              : "✗ failed — upgrade blocked"}
          </p>
        </div>
      )}

      <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.5rem" }}>
        <button
          onClick={onBack}
          style={{
            padding: "0.5rem 1rem",
            borderRadius: "0.375rem",
            border: "1px solid #334155",
            background: "transparent",
            color: "#94a3b8",
            cursor: "pointer",
            fontSize: "0.875rem",
          }}
        >
          ← Back
        </button>
        <button
          onClick={onNext}
          disabled={!canProceed}
          style={{
            padding: "0.5rem 1.25rem",
            borderRadius: "0.375rem",
            border: "none",
            cursor: canProceed ? "pointer" : "not-allowed",
            fontWeight: 700,
            background: canProceed ? "#2563eb" : "#334155",
            color: "#fff",
            fontSize: "0.875rem",
          }}
        >
          Continue to Sign & Confirm →
        </button>
      </div>
    </div>
  );
}

// ── Step 3: Sign & Verify ─────────────────────────────────────────────────────

function SignStep({
  targetHashHex,
  onUpgrade,
  onBack,
  onDone,
}: {
  targetHashHex: WasmHashHex;
  onUpgrade: () => Promise<{ confirmedHashHex: WasmHashHex }>;
  onBack: () => void;
  onDone: () => void;
}) {
  const [status, setStatus] = useState<"idle" | "signing" | "confirmed" | "failed">("idle");
  const [confirmedHash, setConfirmedHash] = useState<WasmHashHex>("");
  const [error, setError] = useState("");

  async function handleSign() {
    setStatus("signing");
    setError("");
    try {
      const { confirmedHashHex } = await onUpgrade();
      setConfirmedHash(confirmedHashHex);
      setStatus("confirmed");
    } catch (err) {
      setError(String(err));
      setStatus("failed");
    }
  }

  const upgradeSucceeded =
    status === "confirmed" &&
    confirmedHash.toLowerCase() === targetHashHex.toLowerCase();

  return (
    <div>
      <h3 style={{ margin: "0 0 1rem", color: "#f1f5f9" }}>Sign & Confirm Upgrade</h3>

      {status === "idle" && (
        <>
          <p style={{ margin: "0 0 1rem", color: "#94a3b8", fontSize: "0.875rem" }}>
            Signing the upgrade transaction will replace the smart account WASM with:
          </p>
          <code
            style={{
              display: "block",
              fontFamily: "monospace",
              fontSize: "0.75rem",
              color: "#4ade80",
              padding: "0.5rem",
              borderRadius: "0.25rem",
              background: "#0f172a",
              marginBottom: "1.25rem",
              wordBreak: "break-all",
            }}
          >
            {targetHashHex}
          </code>
          <div style={{ display: "flex", gap: "0.75rem" }}>
            <button
              onClick={onBack}
              style={{
                padding: "0.5rem 1rem",
                borderRadius: "0.375rem",
                border: "1px solid #334155",
                background: "transparent",
                color: "#94a3b8",
                cursor: "pointer",
                fontSize: "0.875rem",
              }}
            >
              ← Back
            </button>
            <button
              onClick={handleSign}
              style={{
                padding: "0.5rem 1.5rem",
                borderRadius: "0.375rem",
                border: "none",
                cursor: "pointer",
                fontWeight: 700,
                background: "#16a34a",
                color: "#fff",
                fontSize: "0.9rem",
              }}
            >
              Sign & Submit Upgrade
            </button>
          </div>
        </>
      )}

      {status === "signing" && (
        <p style={{ color: "#fbbf24", fontSize: "0.875rem" }}>⏳ Waiting for signature and confirmation…</p>
      )}

      {status === "confirmed" && (
        <div
          style={{
            padding: "1rem",
            borderRadius: "0.375rem",
            background: upgradeSucceeded ? "rgba(22,163,74,0.1)" : "rgba(220,38,38,0.1)",
            border: `1px solid ${upgradeSucceeded ? "#16a34a" : "#dc2626"}`,
          }}
        >
          {upgradeSucceeded ? (
            <>
              <p style={{ margin: "0 0 0.5rem", color: "#4ade80", fontWeight: 600, fontSize: "0.875rem" }}>
                ✔ Upgrade confirmed on-chain
              </p>
              <p style={{ margin: "0 0 0.3rem", color: "#86efac", fontSize: "0.8rem" }}>
                Live hash matches target:
              </p>
              <code style={{ fontFamily: "monospace", fontSize: "0.75rem", color: "#4ade80", wordBreak: "break-all" }}>
                {confirmedHash}
              </code>
            </>
          ) : (
            <>
              <p style={{ margin: "0 0 0.5rem", color: "#fca5a5", fontWeight: 600, fontSize: "0.875rem" }}>
                ⚠️ Transaction confirmed but hash mismatch
              </p>
              <p style={{ margin: "0 0 0.3rem", color: "#fca5a5", fontSize: "0.8rem" }}>
                Expected: <code style={{ fontFamily: "monospace" }}>{truncateHash(targetHashHex)}</code>
              </p>
              <p style={{ margin: 0, color: "#fca5a5", fontSize: "0.8rem" }}>
                Got: <code style={{ fontFamily: "monospace" }}>{truncateHash(confirmedHash)}</code>
              </p>
            </>
          )}
          <button
            onClick={onDone}
            style={{
              marginTop: "1rem",
              padding: "0.4rem 1rem",
              borderRadius: "0.25rem",
              border: "none",
              cursor: "pointer",
              background: "#334155",
              color: "#e2e8f0",
              fontSize: "0.875rem",
            }}
          >
            Close
          </button>
        </div>
      )}

      {status === "failed" && (
        <div
          style={{
            padding: "0.75rem",
            borderRadius: "0.375rem",
            background: "rgba(220,38,38,0.1)",
            border: "1px solid #dc2626",
          }}
        >
          <p style={{ margin: "0 0 0.3rem", color: "#fca5a5", fontWeight: 600, fontSize: "0.875rem" }}>
            ✗ Upgrade failed
          </p>
          <code style={{ fontFamily: "monospace", fontSize: "0.75rem", color: "#fca5a5" }}>
            {error}
          </code>
          <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.75rem" }}>
            <button
              onClick={() => setStatus("idle")}
              style={{
                padding: "0.3rem 0.75rem",
                borderRadius: "0.25rem",
                border: "1px solid #dc2626",
                background: "transparent",
                color: "#fca5a5",
                cursor: "pointer",
                fontSize: "0.8rem",
              }}
            >
              Retry
            </button>
            <button
              onClick={onBack}
              style={{
                padding: "0.3rem 0.75rem",
                borderRadius: "0.25rem",
                border: "1px solid #334155",
                background: "transparent",
                color: "#94a3b8",
                cursor: "pointer",
                fontSize: "0.8rem",
              }}
            >
              ← Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main UpgradeWizard ────────────────────────────────────────────────────────

export function UpgradeWizard({
  deployedHashHex,
  targetRelease,
  onSimulate,
  onUpgrade,
  onClose,
}: UpgradeWizardProps) {
  const [step, setStep] = useState<WizardStep>("diff");
  const [effectiveTargetHash, setEffectiveTargetHash] = useState(targetRelease.wasmHashHex);
  const [simulation, setSimulation] = useState<SimulationResult>({ status: "idle" });
  const [advancedMode, setAdvancedMode] = useState(false);
  const [customHash, setCustomHash] = useState("");

  async function runSimulation() {
    setSimulation({ status: "running" });
    try {
      const result = await onSimulate(effectiveTargetHash);
      setSimulation(result);
    } catch (err) {
      setSimulation({ status: "failed", errorMessage: String(err) });
    }
  }

  const steps: WizardStep[] = ["diff", "simulation", "sign"];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wizard-title"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.65)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: "1rem",
      }}
    >
      <div
        style={{
          background: "#1e293b",
          border: "1px solid #334155",
          borderRadius: "0.5rem",
          padding: "2rem",
          maxWidth: "680px",
          width: "100%",
          maxHeight: "90vh",
          overflowY: "auto",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
          <h2 id="wizard-title" style={{ margin: 0, color: "#f1f5f9", fontSize: "1.125rem" }}>
            Smart Account Upgrade Wizard
          </h2>
          <button
            onClick={onClose}
            aria-label="Close wizard"
            style={{
              border: "none",
              background: "transparent",
              color: "#64748b",
              cursor: "pointer",
              fontSize: "1.25rem",
              lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>

        {/* Step indicators */}
        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1.75rem", flexWrap: "wrap" }}>
          {steps.map((s) => (
            <StepIndicator key={s} step={s} current={step} />
          ))}
        </div>

        {/* Step content */}
        {step === "diff" && (
          <DiffStep
            deployedHashHex={deployedHashHex}
            targetRelease={targetRelease}
            advancedMode={advancedMode}
            customHash={customHash}
            onCustomHashChange={setCustomHash}
            onToggleAdvanced={() => setAdvancedMode((v) => !v)}
            onNext={(hash) => {
              setEffectiveTargetHash(hash);
              setSimulation({ status: "idle" });
              setStep("simulation");
            }}
          />
        )}

        {step === "simulation" && (
          <SimulationStep
            targetHashHex={effectiveTargetHash}
            simulation={simulation}
            onRunSimulation={runSimulation}
            onNext={() => setStep("sign")}
            onBack={() => setStep("diff")}
          />
        )}

        {step === "sign" && (
          <SignStep
            targetHashHex={effectiveTargetHash}
            onUpgrade={() => onUpgrade(effectiveTargetHash)}
            onBack={() => setStep("simulation")}
            onDone={onClose}
          />
        )}
      </div>
    </div>
  );
}

export default UpgradeWizard;
