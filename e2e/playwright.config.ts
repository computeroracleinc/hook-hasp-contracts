import { defineConfig, devices } from '@playwright/test';

/**
 * Profiles: `mock` (default) serves the harness page + deterministic mock Soroban RPC / relayer
 * from harness/mock-server.mjs. `live` points E2E_BASE_URL at a real Studio deployment + Testnet
 * (the specs that need route mocks are skipped there).
 */
const live = process.env.E2E_PROFILE === 'live';
const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [['html', { open: 'never' }], ['list']],
  use: { baseURL, trace: 'retain-on-failure', video: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], headless: true } }],
  webServer: live ? undefined : { command: 'node harness/mock-server.mjs', url: baseURL, reuseExistingServer: !process.env.CI },
});
