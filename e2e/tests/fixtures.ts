import { test as base, expect, CDPSession } from '@playwright/test';

type Fx = { authenticator: CDPSession };
/** Adds a CDP virtual CTAP2 internal authenticator with user verification, so real navigator.credentials.* code paths run. */
export const test = base.extend<Fx>({
  authenticator: async ({ page, context }, use) => {
    await page.request.get('/__reset');
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await use(cdp);
    await cdp.send('WebAuthn.disable');
  },
});
export { expect };
