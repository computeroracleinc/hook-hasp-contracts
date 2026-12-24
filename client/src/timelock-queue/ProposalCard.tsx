/**
 * ProposalCard — issue #229
 *
 * Renders a single SignerProposal with:
 *   - Action badge (Add Signer / Remove Signer)
 *   - Live countdown to eta (or "Ready" when mature)
 *   - Proposer address
 *   - Context rule ID
 *   - "Cancel Proposal" button (always enabled while Pending)
 *   - "Execute Rotation" button (enabled only when eta has passed)
 *   - Executed / Cancelled terminal state badges
 */

import React, { useEffect, useState } from "react";
import {
  SignerProposal,
  formatCountdown,
  isProposalReady,
  proposalLifecycle,
  secondsUntilReady,
} from "./types";

export interface ProposalCardProps {
  proposal: SignerProposal;
  onCancel: (proposalId: number) => Promise<void>;
  onExecute: (proposalId: number) => Promise<void>;
}

function ActionBadge({ action }: { action: SignerProposal["action"] }) {
  const isAdd = action.kind === "Add";
  return (
    <span
      style={{
        padding: "0.2rem 0.6rem",
        borderRadius: "0.25rem",
        fontWeight: 700,
        fontSize: "0.75rem",
        background: isAdd ? "rgba(22,163,74,0.15)" : "rgba(220,38,38,0.15)",
        color: isAdd ? "#4ade80" : "#f87171",
        border: `1px solid ${isAdd ? "#16a34a" : "#dc2626"}`,
        whiteSpace: "nowrap",
      }}
    >
      {isAdd ? "➕ Add Signer" : "➖ Remove Signer"}
    </span>
  );
}

function StatusBadge({ status }: { status: SignerProposal["status"] }) {
  const styles: Record<string, { bg: string; color: string; border: string }> = {
    Pending: { bg: "rgba(251,191,36,0.1)", color: "#fbbf24", border: "#f59e0b" },
    Executed: { bg: "rgba(22,163,74,0.1)", color: "#4ade80", border: "#16a34a" },
    Cancelled: { bg: "rgba(100,116,139,0.15)", color: "#94a3b8", border: "#475569" },
  };
  const s = styles[status] ?? styles.Pending;
  return (
    <span
      style={{
        padding: "0.2rem 0.6rem",
        borderRadius: "0.25rem",
        fontWeight: 700,
        fontSize: "0.75rem",
        background: s.bg,
        color: s.color,
        border: `1px solid ${s.border}`,
        whiteSpace: "nowrap",
      }}
    >
      {status}
    </span>
  );
}

export function ProposalCard({ proposal, onCancel, onExecute }: ProposalCardProps) {
  const [nowSeconds, setNowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const [isCancelling, setIsCancelling] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);

  // Tick every second while the proposal is Pending.
  useEffect(() => {
    if (proposal.status !== "Pending") return;
    const id = setInterval(() => setNowSeconds(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, [proposal.status]);

  const lifecycle = proposalLifecycle(proposal, nowSeconds);
  const remaining = secondsUntilReady(proposal, nowSeconds);
  const ready = lifecycle === "pending-ready";

  async function handleCancel() {
    setIsCancelling(true);
    try { await onCancel(proposal.id); } finally { setIsCancelling(false); }
  }

  async function handleExecute() {
    setIsExecuting(true);
    try { await onExecute(proposal.id); } finally { setIsExecuting(false); }
  }

  return (
    <div
      style={{
        border: `1px solid ${ready ? "#2563eb" : lifecycle === "terminal" ? "#334155" : "#475569"}`,
        borderRadius: "0.375rem",
        padding: "1rem",
        background: ready ? "rgba(37,99,235,0.05)" : "#0f172a",
        marginBottom: "0.75rem",
      }}
    >
      {/* Top row */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.5rem" }}>
        <span style={{ color: "#64748b", fontSize: "0.75rem" }}>#{proposal.id}</span>
        <ActionBadge action={proposal.action} />
        <StatusBadge status={proposal.status} />
        {lifecycle === "pending-ready" && (
          <span
            style={{
              padding: "0.2rem 0.6rem",
              borderRadius: "0.25rem",
              background: "rgba(37,99,235,0.15)",
              color: "#60a5fa",
              border: "1px solid #2563eb",
              fontWeight: 700,
              fontSize: "0.75rem",
            }}
          >
            🟢 Ready to Execute
          </span>
        )}
      </div>

      {/* Details */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", marginBottom: "0.75rem" }}>
        <div>
          <span style={{ color: "#64748b", fontSize: "0.75rem" }}>Context Rule</span>
          <p style={{ margin: "0.1rem 0 0", color: "#e2e8f0", fontSize: "0.8rem", fontFamily: "monospace" }}>
            {proposal.contextRuleId}
          </p>
        </div>
        <div>
          <span style={{ color: "#64748b", fontSize: "0.75rem" }}>Proposer</span>
          <p
            style={{ margin: "0.1rem 0 0", color: "#94a3b8", fontSize: "0.8rem", fontFamily: "monospace" }}
            title={proposal.proposer}
          >
            {proposal.proposer.slice(0, 8)}…{proposal.proposer.slice(-6)}
          </p>
        </div>
        {proposal.action.kind === "Add" && (
          <div>
            <span style={{ color: "#64748b", fontSize: "0.75rem" }}>New Signer</span>
            <p
              style={{ margin: "0.1rem 0 0", color: "#a5f3fc", fontSize: "0.8rem", fontFamily: "monospace" }}
              title={proposal.action.signerAddress}
            >
              {proposal.action.signerAddress.slice(0, 8)}…{proposal.action.signerAddress.slice(-6)}{" "}
              <span style={{ color: "#64748b" }}>({proposal.action.signerKind})</span>
            </p>
          </div>
        )}
        {proposal.action.kind === "Remove" && (
          <div>
            <span style={{ color: "#64748b", fontSize: "0.75rem" }}>Signer ID</span>
            <p style={{ margin: "0.1rem 0 0", color: "#fca5a5", fontSize: "0.8rem", fontFamily: "monospace" }}>
              {proposal.action.signerId}
            </p>
          </div>
        )}
        <div>
          <span style={{ color: "#64748b", fontSize: "0.75rem" }}>ETA</span>
          <p style={{ margin: "0.1rem 0 0", color: "#e2e8f0", fontSize: "0.8rem" }}>
            {new Date(proposal.eta * 1000).toLocaleString()}
          </p>
        </div>
        {lifecycle === "pending-waiting" && (
          <div>
            <span style={{ color: "#64748b", fontSize: "0.75rem" }}>Countdown</span>
            <p
              style={{ margin: "0.1rem 0 0", color: "#fbbf24", fontSize: "0.8rem", fontFamily: "monospace" }}
              aria-live="polite"
            >
              {formatCountdown(remaining)}
            </p>
          </div>
        )}
      </div>

      {/* Action buttons */}
      {lifecycle !== "terminal" && (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button
            onClick={handleCancel}
            disabled={isCancelling}
            style={{
              padding: "0.4rem 0.9rem",
              borderRadius: "0.25rem",
              border: "1px solid #dc2626",
              background: "transparent",
              color: "#f87171",
              cursor: isCancelling ? "wait" : "pointer",
              fontWeight: 600,
              fontSize: "0.8rem",
            }}
          >
            {isCancelling ? "Cancelling…" : "Cancel Proposal"}
          </button>
          <button
            onClick={handleExecute}
            disabled={!ready || isExecuting}
            title={ready ? undefined : "ETA has not passed yet"}
            style={{
              padding: "0.4rem 0.9rem",
              borderRadius: "0.25rem",
              border: "none",
              background: ready ? "#2563eb" : "#334155",
              color: ready ? "#fff" : "#64748b",
              cursor: !ready || isExecuting ? "not-allowed" : "pointer",
              fontWeight: 700,
              fontSize: "0.8rem",
            }}
          >
            {isExecuting ? "Executing…" : "Execute Rotation"}
          </button>
        </div>
      )}
    </div>
  );
}

export default ProposalCard;
