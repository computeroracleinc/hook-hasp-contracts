/**
 * ProposeSignerDrawer — issue #229
 *
 * Slide-in drawer for proposing a new signer Add or Remove rotation with
 * human-readable key-type badges.  On submit it calls onPropose() which the
 * parent wires to propose_signer_change() on the smart account.
 */

import React, { useState } from "react";
import {
  ProposalFormState,
  SignerActionKind,
  validateProposalForm,
} from "./types";

export interface ProposeSignerDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onPropose: (form: ProposalFormState) => Promise<void>;
  isSubmitting?: boolean;
}

const SIGNER_KINDS = ["Ed25519", "Passkey", "HardwareWallet", "Secp256k1", "Delegated"];

export function ProposeSignerDrawer({
  isOpen,
  onClose,
  onPropose,
  isSubmitting = false,
}: ProposeSignerDrawerProps) {
  const [action, setAction] = useState<SignerActionKind>("Add");
  const [contextRuleId, setContextRuleId] = useState(0);
  const [signerAddress, setSignerAddress] = useState("");
  const [signerKind, setSignerKind] = useState("Ed25519");
  const [signerId, setSignerId] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);

  if (!isOpen) return null;

  async function handleSubmit() {
    const form: ProposalFormState = {
      contextRuleId,
      action,
      signerAddress,
      signerKind,
      signerId,
    };
    const { valid, errors: errs } = validateProposalForm(form);
    if (!valid) { setErrors(errs); return; }
    setErrors([]);
    await onPropose(form);
    onClose();
  }

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.5)",
          zIndex: 800,
        }}
      />
      {/* Drawer */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: "360px",
          maxWidth: "100vw",
          background: "#1e293b",
          borderLeft: "1px solid #334155",
          zIndex: 900,
          padding: "1.5rem",
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="drawer-title" style={{ margin: 0, color: "#f1f5f9", fontSize: "1rem" }}>
            Propose Signer Change
          </h2>
          <button
            onClick={onClose}
            aria-label="Close drawer"
            style={{ border: "none", background: "transparent", color: "#64748b", cursor: "pointer", fontSize: "1.25rem" }}
          >
            ✕
          </button>
        </div>

        {/* Action type */}
        <div>
          <p style={{ margin: "0 0 0.5rem", color: "#94a3b8", fontSize: "0.8rem" }}>Action</p>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            {(["Add", "Remove"] as SignerActionKind[]).map((a) => (
              <button
                key={a}
                onClick={() => setAction(a)}
                style={{
                  flex: 1,
                  padding: "0.5rem",
                  borderRadius: "0.25rem",
                  border: `1px solid ${action === a ? (a === "Add" ? "#16a34a" : "#dc2626") : "#334155"}`,
                  background: action === a
                    ? a === "Add" ? "rgba(22,163,74,0.15)" : "rgba(220,38,38,0.15)"
                    : "transparent",
                  color: action === a ? (a === "Add" ? "#4ade80" : "#f87171") : "#64748b",
                  cursor: "pointer",
                  fontWeight: action === a ? 700 : 400,
                  fontSize: "0.875rem",
                }}
              >
                {a === "Add" ? "➕ Add Signer" : "➖ Remove Signer"}
              </button>
            ))}
          </div>
        </div>

        {/* Context rule */}
        <div>
          <label
            htmlFor="ctx-rule"
            style={{ display: "block", color: "#94a3b8", fontSize: "0.8rem", marginBottom: "0.3rem" }}
          >
            Context Rule ID
          </label>
          <input
            id="ctx-rule"
            type="number"
            min={0}
            value={contextRuleId}
            onChange={(e) => setContextRuleId(Math.max(0, Number(e.target.value)))}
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

        {/* Add-specific fields */}
        {action === "Add" && (
          <>
            <div>
              <label
                htmlFor="signer-kind"
                style={{ display: "block", color: "#94a3b8", fontSize: "0.8rem", marginBottom: "0.3rem" }}
              >
                Signer type
              </label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                {SIGNER_KINDS.map((k) => (
                  <button
                    key={k}
                    onClick={() => setSignerKind(k)}
                    style={{
                      padding: "0.3rem 0.6rem",
                      borderRadius: "0.25rem",
                      border: `1px solid ${signerKind === k ? "#2563eb" : "#334155"}`,
                      background: signerKind === k ? "rgba(37,99,235,0.15)" : "transparent",
                      color: signerKind === k ? "#93c5fd" : "#64748b",
                      cursor: "pointer",
                      fontWeight: signerKind === k ? 700 : 400,
                      fontSize: "0.75rem",
                    }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label
                htmlFor="signer-addr"
                style={{ display: "block", color: "#94a3b8", fontSize: "0.8rem", marginBottom: "0.3rem" }}
              >
                Signer address / public key
              </label>
              <input
                id="signer-addr"
                type="text"
                placeholder="G… or contract address"
                value={signerAddress}
                onChange={(e) => setSignerAddress(e.target.value)}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "0.4rem 0.75rem",
                  borderRadius: "0.25rem",
                  border: "1px solid #334155",
                  background: "#0f172a",
                  color: "#e2e8f0",
                  fontFamily: "monospace",
                  fontSize: "0.8rem",
                }}
                aria-label="Signer address"
              />
            </div>
          </>
        )}

        {/* Remove-specific fields */}
        {action === "Remove" && (
          <div>
            <label
              htmlFor="signer-id"
              style={{ display: "block", color: "#94a3b8", fontSize: "0.8rem", marginBottom: "0.3rem" }}
            >
              Signer ID to remove
            </label>
            <input
              id="signer-id"
              type="number"
              min={0}
              value={signerId}
              onChange={(e) => setSignerId(Math.max(0, Number(e.target.value)))}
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
        )}

        {errors.length > 0 && (
          <div
            style={{
              padding: "0.75rem",
              borderRadius: "0.375rem",
              background: "rgba(220,38,38,0.1)",
              border: "1px solid #dc2626",
            }}
          >
            {errors.map((err, i) => (
              <p key={i} style={{ margin: i > 0 ? "0.25rem 0 0" : 0, color: "#fca5a5", fontSize: "0.8rem" }}>
                {err}
              </p>
            ))}
          </div>
        )}

        <button
          onClick={handleSubmit}
          disabled={isSubmitting}
          style={{
            padding: "0.625rem",
            borderRadius: "0.375rem",
            border: "none",
            cursor: isSubmitting ? "wait" : "pointer",
            fontWeight: 700,
            background: "#2563eb",
            color: "#fff",
            fontSize: "0.9rem",
          }}
        >
          {isSubmitting ? "Proposing…" : "Submit Proposal"}
        </button>
      </div>
    </>
  );
}

export default ProposeSignerDrawer;
