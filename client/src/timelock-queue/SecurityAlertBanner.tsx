/**
 * SecurityAlertBanner — issue #229
 *
 * High-contrast alert banner rendered at the top of the app whenever there is
 * at least one unacknowledged Pending signer rotation proposal or a Pending
 * timelock delay reduction. The banner links to the Signer Rotation Queue page
 * so the account owner can review and cancel if needed.
 */

import React, { useState } from "react";
import type { PendingTimelockDelay, SignerProposal } from "./types";

export interface SecurityAlertBannerProps {
  pendingProposals: SignerProposal[];
  pendingTimelockDelay: PendingTimelockDelay | null;
  onGoToQueue?: () => void;
}

export function SecurityAlertBanner({
  pendingProposals,
  pendingTimelockDelay,
  onGoToQueue,
}: SecurityAlertBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  const hasAlert = pendingProposals.length > 0 || pendingTimelockDelay !== null;
  if (!hasAlert || dismissed) return null;

  const parts: string[] = [];
  if (pendingProposals.length === 1) {
    parts.push("1 pending signer rotation proposal");
  } else if (pendingProposals.length > 1) {
    parts.push(`${pendingProposals.length} pending signer rotation proposals`);
  }
  if (pendingTimelockDelay !== null) {
    parts.push("a pending timelock delay reduction");
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      style={{
        position: "sticky",
        top: 0,
        zIndex: 900,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "1rem",
        padding: "0.6rem 1.5rem",
        background: "#92400e",
        borderBottom: "1px solid #f59e0b",
        color: "#fef3c7",
        fontWeight: 700,
        fontSize: "0.875rem",
        flexWrap: "wrap",
      }}
    >
      <span>
        ⚠️ Security Alert: {parts.join(" and ")} detected on this account.
        Review and cancel any unauthorized changes.
      </span>
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
        {onGoToQueue && (
          <button
            onClick={onGoToQueue}
            style={{
              padding: "0.3rem 0.9rem",
              borderRadius: "0.25rem",
              border: "2px solid #fef3c7",
              background: "transparent",
              color: "#fef3c7",
              cursor: "pointer",
              fontWeight: 700,
              fontSize: "0.8rem",
              whiteSpace: "nowrap",
            }}
          >
            Review Queue →
          </button>
        )}
        <button
          onClick={() => setDismissed(true)}
          aria-label="Dismiss security alert"
          style={{
            border: "none",
            background: "transparent",
            color: "#fde68a",
            cursor: "pointer",
            fontSize: "1.1rem",
            lineHeight: 1,
          }}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

export default SecurityAlertBanner;
