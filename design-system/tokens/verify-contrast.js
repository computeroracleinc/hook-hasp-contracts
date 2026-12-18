#!/usr/bin/env node
/**
 * Hook-Hasp Design System — WCAG 2.1 AA Contrast Verifier
 *
 * Checks every foreground/background token pair documented in tokens.json
 * against WCAG 2.1 AA thresholds:
 *   • Normal text   ≥ 4.5:1
 *   • Large text    ≥ 3.0:1  (not auto-detected here; threshold set per pair)
 *   • UI controls   ≥ 3.0:1
 *
 * Run:  node design-system/tokens/verify-contrast.js
 *
 * Exit code 0 = all pass, 1 = one or more failures.
 */

'use strict';

/** Convert hex to linear RGB component (0–1). */
function linearize(channel) {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Relative luminance per WCAG 2.x definition. Accepts '#rrggbb'. */
function luminance(hex) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * WCAG contrast ratio between two hex colors.
 * Returns e.g. 4.54 (not "4.54:1").
 */
function contrast(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const lighter = Math.max(l1, l2);
  const darker  = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Pairs to verify: { label, fg, bg, min }
 * min: 4.5 for body text, 3.0 for UI controls / large text.
 *
 * rgba() backgrounds are not directly computable; they are listed as comments
 * only — the opaque hex equivalents composited on each theme's canvas are used.
 *
 * Dark-theme canvas: #020617
 * Light-theme canvas: #f8fafc
 */
const PAIRS = [
  // ── Dark theme ──────────────────────────────────────────────────────────

  // Text on canvas
  { label: '[dark] text-primary on canvas',         fg: '#f1f5f9', bg: '#020617', min: 4.5 },
  { label: '[dark] text-secondary on canvas',       fg: '#94a3b8', bg: '#020617', min: 4.5 },
  { label: '[dark] text-tertiary on canvas',        fg: '#6b7a9b', bg: '#020617', min: 4.5 },
  { label: '[dark] text-link on canvas',            fg: '#38bdf8', bg: '#020617', min: 4.5 },
  { label: '[dark] text-link-hover on canvas',      fg: '#7dd3fc', bg: '#020617', min: 4.5 },

  // Brand
  { label: '[dark] brand on canvas',                fg: '#8b5cf6', bg: '#020617', min: 4.5 },
  { label: '[dark] brand-hover on canvas',          fg: '#a78bfa', bg: '#020617', min: 4.5 },
  { label: '[dark] on-brand on brand-fill',         fg: '#f0eaff', bg: '#7c3aed', min: 4.5 },

  // Status — safe
  { label: '[dark] safe-fg on canvas',              fg: '#34d399', bg: '#020617', min: 4.5 },
  { label: '[dark] safe-fg-on-fill on emerald-500', fg: '#022c22', bg: '#10b981', min: 4.5 },

  // Status — warning
  { label: '[dark] warning-fg on canvas',           fg: '#fbbf24', bg: '#020617', min: 4.5 },
  { label: '[dark] warning-fg-on-fill on amber-500',fg: '#451a03', bg: '#f59e0b', min: 4.5 },

  // Status — danger
  { label: '[dark] danger-fg on canvas',            fg: '#fb7185', bg: '#020617', min: 4.5 },
  { label: '[dark] danger-fg-on-fill on rose-500',  fg: '#2d0a1a', bg: '#f43f5e', min: 4.5 },

  // Status — info
  { label: '[dark] info-fg on canvas',              fg: '#38bdf8', bg: '#020617', min: 4.5 },
  { label: '[dark] info-fg-on-fill on sky-500',     fg: '#082f49', bg: '#0ea5e9', min: 4.5 },

  // Network
  { label: '[dark] mainnet-fg on canvas',           fg: '#fb7185', bg: '#020617', min: 4.5 },
  { label: '[dark] testnet-fg on canvas',           fg: '#a78bfa', bg: '#020617', min: 4.5 },
  { label: '[dark] local-fg on canvas',             fg: '#94a3b8', bg: '#020617', min: 4.5 },

  // Status fg on surface cards
  { label: '[dark] safe-fg on bg-base',             fg: '#34d399', bg: '#0a1120', min: 4.5 },
  { label: '[dark] warning-fg on bg-base',          fg: '#fbbf24', bg: '#0a1120', min: 4.5 },
  { label: '[dark] danger-fg on bg-base',           fg: '#fb7185', bg: '#0a1120', min: 4.5 },
  { label: '[dark] info-fg on bg-base',             fg: '#38bdf8', bg: '#0a1120', min: 4.5 },

  // ── Light theme ─────────────────────────────────────────────────────────

  // Text on canvas
  { label: '[light] text-primary on canvas',        fg: '#0f172a', bg: '#f8fafc', min: 4.5 },
  { label: '[light] text-secondary on canvas',      fg: '#334155', bg: '#f8fafc', min: 4.5 },
  { label: '[light] text-tertiary on canvas',       fg: '#475569', bg: '#f8fafc', min: 4.5 },
  { label: '[light] text-link on canvas',           fg: '#0369a1', bg: '#f8fafc', min: 4.5 },
  { label: '[light] text-link-hover on canvas',     fg: '#026ba3', bg: '#f8fafc', min: 4.5 },

  // Brand
  { label: '[light] brand on canvas',               fg: '#7c3aed', bg: '#f8fafc', min: 4.5 },
  { label: '[light] brand-hover on canvas',         fg: '#6d28d9', bg: '#f8fafc', min: 4.5 },
  { label: '[light] on-brand on brand-fill',        fg: '#ffffff', bg: '#7c3aed', min: 4.5 },

  // Status — safe
  { label: '[light] safe-fg on canvas',             fg: '#047857', bg: '#f8fafc', min: 4.5 },
  { label: '[light] safe-fg-on-fill on emerald-700',fg: '#ffffff', bg: '#047857', min: 4.5 },

  // Status — warning
  { label: '[light] warning-fg on canvas',          fg: '#b45309', bg: '#f8fafc', min: 4.5 },
  { label: '[light] warning-fg-on-fill on amber-700',fg:'#ffffff', bg: '#b45309', min: 4.5 },

  // Status — danger
  { label: '[light] danger-fg on canvas',           fg: '#be123c', bg: '#f8fafc', min: 4.5 },
  { label: '[light] danger-fg-on-fill on rose-700', fg: '#ffffff', bg: '#be123c', min: 4.5 },

  // Status — info
  { label: '[light] info-fg on canvas',             fg: '#0369a1', bg: '#f8fafc', min: 4.5 },
  { label: '[light] info-fg-on-fill on sky-700',    fg: '#ffffff', bg: '#0369a1', min: 4.5 },

  // Network
  { label: '[light] mainnet-fg on canvas',          fg: '#be123c', bg: '#f8fafc', min: 4.5 },
  { label: '[light] testnet-fg on canvas',          fg: '#6d28d9', bg: '#f8fafc', min: 4.5 },
  { label: '[light] local-fg on canvas',            fg: '#475569', bg: '#f8fafc', min: 4.5 },

  // Status fg on card surface
  { label: '[light] safe-fg on bg-base',            fg: '#047857', bg: '#ffffff', min: 4.5 },
  { label: '[light] warning-fg on bg-base',         fg: '#b45309', bg: '#ffffff', min: 4.5 },
  { label: '[light] danger-fg on bg-base',          fg: '#be123c', bg: '#ffffff', min: 4.5 },
  { label: '[light] info-fg on bg-base',            fg: '#0369a1', bg: '#ffffff', min: 4.5 },
];

// ── Run checks ───────────────────────────────────────────────────────────────

let pass = 0;
let fail = 0;
const failures = [];

const colW = 50;

console.log('\nHook-Hasp Design System — WCAG 2.1 AA Contrast Verification');
console.log('='.repeat(70));
console.log(
  `${'Pair'.padEnd(colW)} ${'Ratio'.padStart(7)}  ${'Min'.padStart(5)}  Result`,
);
console.log('-'.repeat(70));

for (const { label, fg, bg, min } of PAIRS) {
  const ratio = contrast(fg, bg);
  const ok    = ratio >= min;
  if (ok) {
    pass++;
  } else {
    fail++;
    failures.push({ label, fg, bg, ratio, min });
  }

  const ratio_s = `${ratio.toFixed(2)}:1`;
  const min_s   = `${min.toFixed(1)}:1`;
  const result  = ok ? '✓ PASS' : '✗ FAIL';
  console.log(`${label.padEnd(colW)} ${ratio_s.padStart(7)}  ${min_s.padStart(5)}  ${result}`);
}

console.log('='.repeat(70));
console.log(`\nResults: ${pass} passed, ${fail} failed out of ${PAIRS.length} pairs.\n`);

if (fail > 0) {
  console.error('FAILURES:');
  for (const { label, fg, bg, ratio, min } of failures) {
    console.error(
      `  ${label}\n    fg=${fg} bg=${bg}  ratio=${ratio.toFixed(2)}:1  required=${min}:1`,
    );
  }
  process.exit(1);
}

process.exit(0);
