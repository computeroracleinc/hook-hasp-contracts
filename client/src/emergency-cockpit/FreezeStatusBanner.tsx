/**
 * FreezeStatusBanner — issue #231
 *
 * Global app-header banner that surfaces the live pause state whenever the
 * connected smart account is FROZEN. Mount this near the top of the app shell
 * so every page shows the alert without requiring the user to visit the cockpit.
 */

import React from "react";
import type { AccountFreezeState } from "./types";

export interface FreezeStatusBannerProps {
  freezeState: AccountFreezeState | null;
  /** Navigate to the emergency cockpit page when the user clicks the banner. */
  onGoToCockpit?: () => void;
}

export function FreezeStatusBanner({ freezeState, onGoToCockpit }: FreezeStatusBannerProps) {
  if (!freezeState || freezeState.status !== "FROZEN") return null;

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
        justifyContent: "center",
        gap: "1rem",
        padding: "0.6rem 1.5rem",
        background: "#dc2626",
        color: "#fff",
        fontWeight: 700,
        fontSize: "0.9rem",
        letterSpacing: "0.03em",
        boxShadow: "0 2px 8px rgba(220,38,38,0.5)",
      }}
    >
      <span>🔒 ACCOUNT FROZEN — All transactions are halted.</span>
      {onGoToCockpit && (
        <button
          onClick={onGoToCockpit}
          style={{
            padding: "0.3rem 0.9rem",
            borderRadius: "0.25rem",
            border: "2px solid #fff",
            background: "transparent",
            color: "#fff",
            cursor: "pointer",
            fontWeight: 700,
            fontSize: "0.8rem",
            whiteSpace: "nowrap",
          }}
        >
          Go to Security Cockpit →
        </button>
      )}
    </div>
  );
}

export default FreezeStatusBanner;
