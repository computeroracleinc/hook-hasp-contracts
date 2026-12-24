/**
 * TimelockQueuePanel — issue #229
 *
 * Displays all SignerProposals (Pending, Executed, Cancelled) and any
 * PendingTimelockDelay, with live ETA countdowns and Execute / Cancel controls.
 */

import React, { useEffect, useState } from "react";
import {
  PendingTimelockDelay,
  SignerProposal,
  delaySecondsUntilReady,
  formatCountdown,
} from "./types";
import { ProposalCard } from "./ProposalCard";
import { ProposeSignerDrawer } from "./ProposeSignerDrawer";
import type { ProposalFormState } from "./types";

export interface TimelockQueuePanelProps {
  proposals: SignerProposal[];
  pendingTimelockDelay: PendingTimelockDelay | null;
  onCancelProposal: (proposalId: number) => Promise<void>;
  onExecuteProposal: (proposalId: number) => Promise<void>;
  onProposeSigner: (form: ProposalFormState) => Promise<void>;
  isProposing?: boolean;
}

type FilterTab = "all" | "pending" | "executed" | "cancelled";

function TimelockDelayCard({ delay }: { delay: PendingTimelockDelay }) {
  const [nowSeconds, setNowSeconds] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNowSeconds(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const remaining = delaySecondsUntilReady(delay, nowSeconds);
  const isReady = remaining === 0;

  return (
    <div
      style={{
        border: "1px solid #f59e0b",
        borderRadius: "0.375rem",
        padding: "1rem",
        background: "rgba(245,158,11,0.05)",
        marginBottom: "1rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.5rem" }}>
        <span
          style={{
            padding: "0.2rem 0.6rem",
            borderRadius: "0.25rem",
            background: "rgba(245,158,11,0.15)",
            color: "#fbbf24",
            border: "1px solid #f59e0b",
            fontWeight: 700,
            fontSize: "0.75rem",
          }}
        >
          ⏱ Pending Timelock Delay Reduction
        </span>
      </div>
      <p style={{ margin: "0 0 0.25rem", color: "#fde68a", fontSize: "0.8rem" }}>
        New delay: <strong>{delay.newDelay}s</strong>
      </p>
      <p style={{ margin: "0 0 0.25rem", color: "#fde68a", fontSize: "0.8rem" }}>
        ETA: {new Date(delay.eta * 1000).toLocaleString()}
      </p>
      <p style={{ margin: 0, color: isReady ? "#4ade80" : "#fbbf24", fontSize: "0.8rem", fontFamily: "monospace" }}>
        {isReady ? "✅ Ready to apply" : `Countdown: ${formatCountdown(remaining)}`}
      </p>
    </div>
  );
}

export function TimelockQueuePanel({
  proposals,
  pendingTimelockDelay,
  onCancelProposal,
  onExecuteProposal,
  onProposeSigner,
  isProposing = false,
}: TimelockQueuePanelProps) {
  const [filter, setFilter] = useState<FilterTab>("all");
  const [drawerOpen, setDrawerOpen] = useState(false);

  const filtered = proposals.filter((p) => {
    if (filter === "all") return true;
    if (filter === "pending") return p.status === "Pending";
    if (filter === "executed") return p.status === "Executed";
    if (filter === "cancelled") return p.status === "Cancelled";
    return true;
  });

  const pendingCount = proposals.filter((p) => p.status === "Pending").length;

  const tabs: { id: FilterTab; label: string }[] = [
    { id: "all", label: `All (${proposals.length})` },
    { id: "pending", label: `Pending (${pendingCount})` },
    { id: "executed", label: "Executed" },
    { id: "cancelled", label: "Cancelled" },
  ];

  return (
    <div
      style={{
        border: "1px solid #334155",
        borderRadius: "0.5rem",
        padding: "1.5rem",
        background: "#1e293b",
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.25rem", flexWrap: "wrap", gap: "0.75rem" }}>
        <h2 style={{ margin: 0, color: "#f1f5f9", fontSize: "1.125rem" }}>
          Signer Rotation & Timelock Queue
        </h2>
        <button
          onClick={() => setDrawerOpen(true)}
          style={{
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
          + Propose Signer Change
        </button>
      </div>

      {/* Pending timelock delay */}
      {pendingTimelockDelay && (
        <TimelockDelayCard delay={pendingTimelockDelay} />
      )}

      {/* Filter tabs */}
      <div style={{ display: "flex", gap: "0.4rem", marginBottom: "1rem", flexWrap: "wrap" }}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setFilter(tab.id)}
            style={{
              padding: "0.3rem 0.75rem",
              borderRadius: "0.25rem",
              border: `1px solid ${filter === tab.id ? "#2563eb" : "#334155"}`,
              background: filter === tab.id ? "rgba(37,99,235,0.15)" : "transparent",
              color: filter === tab.id ? "#93c5fd" : "#64748b",
              cursor: "pointer",
              fontWeight: filter === tab.id ? 700 : 400,
              fontSize: "0.8rem",
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Proposal list */}
      {filtered.length === 0 ? (
        <p style={{ color: "#64748b", fontStyle: "italic", fontSize: "0.875rem" }}>
          No {filter !== "all" ? filter : ""} proposals found.
        </p>
      ) : (
        filtered.map((p) => (
          <ProposalCard
            key={p.id}
            proposal={p}
            onCancel={onCancelProposal}
            onExecute={onExecuteProposal}
          />
        ))
      )}

      {/* Propose drawer */}
      <ProposeSignerDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onPropose={onProposeSigner}
        isSubmitting={isProposing}
      />
    </div>
  );
}

export default TimelockQueuePanel;
