/**
 * EmergencyFreezeCard — issue #231
 *
 * Displays the live pause/freeze status of a Latch smart account and provides
 * 1-click "Emergency Freeze Account" and "Unpause Account" workflows with
 * confirmation modals.
 *
 * Smart-contract calls it triggers:
 *   - pause()   → freezes the account (requires self-auth)
 *   - unpause() → lifts the freeze (requires self-auth)
 *
 * Both are gated behind a confirmation modal to prevent accidental invocation
 * under stress.
 */

import React, { useState } from "react";
import type { AccountFreezeState } from "./types";

export interface EmergencyFreezeCardProps {
  freezeState: AccountFreezeState;
  /** Called when the user confirms "Emergency Freeze Account". */
  onFreeze: () => Promise<void>;
  /** Called when the user confirms "Unpause Account". */
  onUnpause: () => Promise<void>;
  /** True while a pause/unpause transaction is in-flight. */
  isLoading?: boolean;
}

type ModalKind = "freeze" | "unpause" | null;

/**
 * Prominent status banner shown at the top of the cockpit.
 * Renders "FROZEN" in a high-contrast red banner or "Active" in green.
 */
function FreezeStatusBadge({ status }: { status: AccountFreezeState["status"] }) {
  const isFrozen = status === "FROZEN";
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.4rem 1rem",
        borderRadius: "0.375rem",
        fontWeight: 700,
        fontSize: "1rem",
        background: isFrozen ? "#dc2626" : "#16a34a",
        color: "#fff",
        letterSpacing: "0.05em",
      }}
    >
      <span aria-hidden="true">{isFrozen ? "🔒" : "✅"}</span>
      {isFrozen ? "FROZEN" : "Active"}
    </div>
  );
}

/**
 * Confirmation modal for freeze/unpause actions.
 */
function ConfirmModal({
  kind,
  isLoading,
  onConfirm,
  onCancel,
}: {
  kind: ModalKind;
  isLoading: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (kind === null) return null;

  const isFreeze = kind === "freeze";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
    >
      <div
        style={{
          background: "#1e1e2e",
          border: isFreeze ? "2px solid #dc2626" : "2px solid #2563eb",
          borderRadius: "0.5rem",
          padding: "2rem",
          maxWidth: "400px",
          width: "100%",
        }}
      >
        <h2 id="modal-title" style={{ marginTop: 0, color: isFreeze ? "#dc2626" : "#60a5fa" }}>
          {isFreeze ? "⚠️ Emergency Freeze Account?" : "Unpause Account?"}
        </h2>
        <p style={{ color: "#cbd5e1" }}>
          {isFreeze
            ? "This will immediately halt all transactions on this smart account. Only the account owner can unpause it. Use only during a key compromise or active attack."
            : "This will restore normal account operation. Confirm you have resolved the security event before unpausing."}
        </p>
        <div style={{ display: "flex", gap: "1rem", marginTop: "1.5rem" }}>
          <button
            onClick={onConfirm}
            disabled={isLoading}
            style={{
              flex: 1,
              padding: "0.75rem",
              borderRadius: "0.375rem",
              border: "none",
              cursor: isLoading ? "wait" : "pointer",
              fontWeight: 700,
              background: isFreeze ? "#dc2626" : "#2563eb",
              color: "#fff",
            }}
          >
            {isLoading ? "Submitting…" : isFreeze ? "Freeze Now" : "Unpause"}
          </button>
          <button
            onClick={onCancel}
            disabled={isLoading}
            style={{
              flex: 1,
              padding: "0.75rem",
              borderRadius: "0.375rem",
              border: "1px solid #475569",
              cursor: "pointer",
              background: "transparent",
              color: "#cbd5e1",
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Main Emergency Freeze Card component.
 */
export function EmergencyFreezeCard({
  freezeState,
  onFreeze,
  onUnpause,
  isLoading = false,
}: EmergencyFreezeCardProps) {
  const [modal, setModal] = useState<ModalKind>(null);
  const isFrozen = freezeState.status === "FROZEN";

  const handleConfirm = async () => {
    if (modal === "freeze") await onFreeze();
    else if (modal === "unpause") await onUnpause();
    setModal(null);
  };

  return (
    <>
      <div
        style={{
          border: isFrozen ? "2px solid #dc2626" : "1px solid #334155",
          borderRadius: "0.5rem",
          padding: "1.5rem",
          background: isFrozen ? "rgba(220,38,38,0.08)" : "#1e293b",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0, color: "#f1f5f9", fontSize: "1.125rem" }}>
              Account Freeze Status
            </h2>
            {freezeState.frozenAtLedger !== undefined && (
              <p style={{ margin: "0.25rem 0 0", color: "#94a3b8", fontSize: "0.875rem" }}>
                Frozen at ledger #{freezeState.frozenAtLedger}
              </p>
            )}
          </div>
          <FreezeStatusBadge status={freezeState.status} />
        </div>

        <div style={{ marginTop: "1.25rem", display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          {!isFrozen && (
            <button
              onClick={() => setModal("freeze")}
              disabled={isLoading}
              style={{
                padding: "0.625rem 1.25rem",
                borderRadius: "0.375rem",
                border: "none",
                cursor: isLoading ? "wait" : "pointer",
                fontWeight: 700,
                background: "#dc2626",
                color: "#fff",
                fontSize: "0.9rem",
              }}
            >
              🔒 Emergency Freeze Account
            </button>
          )}
          {isFrozen && (
            <button
              onClick={() => setModal("unpause")}
              disabled={isLoading}
              style={{
                padding: "0.625rem 1.25rem",
                borderRadius: "0.375rem",
                border: "none",
                cursor: isLoading ? "wait" : "pointer",
                fontWeight: 700,
                background: "#2563eb",
                color: "#fff",
                fontSize: "0.9rem",
              }}
            >
              🔓 Unpause Account
            </button>
          )}
        </div>
      </div>

      <ConfirmModal
        kind={modal}
        isLoading={isLoading}
        onConfirm={handleConfirm}
        onCancel={() => setModal(null)}
      />
    </>
  );
}

export default EmergencyFreezeCard;
