/**
 * UpgradeBanner — issue #230
 *
 * Non-intrusive dismissible app-header banner that appears when the connected
 * smart account's deployed WASM hash is behind the latest vetted release in the
 * manifest. Clicking "Review Changes" opens the 3-step upgrade wizard.
 */

import React, { useState } from "react";
import type { ReleaseEntry } from "./types";

export interface UpgradeBannerProps {
  latestRelease: ReleaseEntry;
  currentVersion: string;
  /** Called when the user clicks "Review Changes". */
  onOpenWizard: () => void;
}

export function UpgradeBanner({ latestRelease, currentVersion, onOpenWizard }: UpgradeBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "1rem",
        padding: "0.5rem 1.25rem",
        background: "#1e3a5f",
        borderBottom: "1px solid #2563eb",
        fontSize: "0.875rem",
        color: "#bfdbfe",
        flexWrap: "wrap",
      }}
    >
      <span>
        🆕 <strong style={{ color: "#93c5fd" }}>
          Smart Account v{latestRelease.version} available
        </strong>
        {" "}(you are on v{currentVersion}) — Review Changes before upgrading.
      </span>
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
        <button
          onClick={onOpenWizard}
          style={{
            padding: "0.3rem 0.9rem",
            borderRadius: "0.25rem",
            border: "none",
            background: "#2563eb",
            color: "#fff",
            fontWeight: 600,
            cursor: "pointer",
            fontSize: "0.8rem",
          }}
        >
          Review Changes →
        </button>
        <button
          onClick={() => setDismissed(true)}
          aria-label="Dismiss upgrade banner"
          style={{
            border: "none",
            background: "transparent",
            color: "#64748b",
            cursor: "pointer",
            fontSize: "1.1rem",
            lineHeight: 1,
            padding: "0.1rem",
          }}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

export default UpgradeBanner;
