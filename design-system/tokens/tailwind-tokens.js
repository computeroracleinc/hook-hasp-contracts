/**
 * Hook-Hasp Studio — Tailwind CSS v3/v4 token extension
 *
 * Usage in tailwind.config.js / tailwind.config.ts:
 *
 *   const { hookHaspTokens } = require('./design-system/tokens/tailwind-tokens');
 *
 *   module.exports = {
 *     theme: {
 *       extend: hookHaspTokens,
 *     },
 *   };
 *
 * All semantic colors reference the CSS custom properties defined in tokens.css.
 * This means they respond automatically to [data-theme="light"] / [data-theme="dark"]
 * switches without rebuilding Tailwind.
 */

/** @type {import('tailwindcss').Config['theme']} */
const hookHaspTokens = {
  fontFamily: {
    sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
    mono: [
      'JetBrains Mono',
      'Fira Code',
      'Cascadia Code',
      'Consolas',
      'ui-monospace',
      'SFMono-Regular',
      'monospace',
    ],
  },

  fontSize: {
    xs:   ['0.75rem',  { lineHeight: '1rem' }],
    sm:   ['0.875rem', { lineHeight: '1.25rem' }],
    base: ['1rem',     { lineHeight: '1.5rem' }],
    lg:   ['1.125rem', { lineHeight: '1.75rem' }],
    xl:   ['1.25rem',  { lineHeight: '1.75rem' }],
    '2xl':['1.5rem',   { lineHeight: '2rem' }],
    '3xl':['1.875rem', { lineHeight: '2.25rem' }],
    '4xl':['2.25rem',  { lineHeight: '2.5rem' }],
  },

  borderRadius: {
    none:  '0px',
    sm:    '2px',
    DEFAULT:'4px',
    md:    '6px',
    lg:    '8px',
    xl:    '12px',
    '2xl': '16px',
    full:  '9999px',
  },

  colors: {
    // Surface hierarchy — theme-aware via CSS vars
    canvas:   'var(--color-bg-canvas)',
    surface:  'var(--color-bg-base)',
    raised:   'var(--color-bg-raised)',
    elevated: 'var(--color-bg-elevated)',

    // Borders
    'border-subtle':  'var(--color-border-subtle)',
    'border-default': 'var(--color-border-default)',
    'border-strong':  'var(--color-border-strong)',

    // Text
    primary:   'var(--color-text-primary)',
    secondary: 'var(--color-text-secondary)',
    tertiary:  'var(--color-text-tertiary)',
    inverse:   'var(--color-text-inverse)',
    link:      'var(--color-text-link)',

    // Brand
    brand: {
      DEFAULT: 'var(--color-brand)',
      hover:   'var(--color-brand-hover)',
      subtle:  'var(--color-brand-subtle)',
      on:      'var(--color-on-brand)',
    },

    // Semantic security statuses
    safe: {
      fg:         'var(--color-status-safe-fg)',
      bg:         'var(--color-status-safe-bg)',
      border:     'var(--color-status-safe-border)',
      'fg-fill':  'var(--color-status-safe-fg-on-fill)',
    },
    warning: {
      fg:         'var(--color-status-warning-fg)',
      bg:         'var(--color-status-warning-bg)',
      border:     'var(--color-status-warning-border)',
      'fg-fill':  'var(--color-status-warning-fg-on-fill)',
    },
    danger: {
      fg:         'var(--color-status-danger-fg)',
      bg:         'var(--color-status-danger-bg)',
      border:     'var(--color-status-danger-border)',
      'fg-fill':  'var(--color-status-danger-fg-on-fill)',
    },
    info: {
      fg:         'var(--color-status-info-fg)',
      bg:         'var(--color-status-info-bg)',
      border:     'var(--color-status-info-border)',
      'fg-fill':  'var(--color-status-info-fg-on-fill)',
    },

    // Network indicators
    mainnet: {
      fg:     'var(--color-network-mainnet-fg)',
      bg:     'var(--color-network-mainnet-bg)',
      border: 'var(--color-network-mainnet-border)',
    },
    testnet: {
      fg:     'var(--color-network-testnet-fg)',
      bg:     'var(--color-network-testnet-bg)',
      border: 'var(--color-network-testnet-border)',
    },
    local: {
      fg:     'var(--color-network-local-fg)',
      bg:     'var(--color-network-local-bg)',
      border: 'var(--color-network-local-border)',
    },
  },
};

module.exports = { hookHaspTokens };
