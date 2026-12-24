# Hook-Hasp E2E (Playwright, #242)

Run: `cd e2e && npm install && npx playwright install chromium && npm run test:e2e`.

The repository has no runnable Studio web app (only `demo/webauthn-passkey/`, a MV3 extension), so these specs run against `harness/index.html` (a minimal stand-in that calls the real `navigator.credentials.create/get`) and a deterministic mock Soroban RPC + relayer in `harness/mock-server.mjs`. Contract/relayer logic is mocked, not exercised. Swap `baseURL` (`E2E_BASE_URL`, `E2E_PROFILE=live`) and the `window.hh` helpers for real app selectors once the Studio exists.

Journeys: counterfactual derivation/reordering, WebAuthn (CDP virtual ctap2/internal/UV authenticator), 2-of-3 multisig, gasless quote->sign->relay + circuit breaker, session key create/simulate/revoke. Traces/videos retained on failure; HTML report in `playwright-report/`. CI workflow is `.github/workflows/e2e.yml`. Nothing here has been run, so the "3 consecutive green runs" criterion is unverified. `@playwright/test` is a new devDependency in `e2e/package.json` only (no lockfile committed; CI uses `npm install`).
