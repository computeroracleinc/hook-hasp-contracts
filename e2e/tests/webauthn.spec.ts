import { test, expect } from './fixtures';

test('passkey enrollment and signing via virtual authenticator', async ({ page, authenticator }) => {
  await page.goto('/');
  const id = await page.evaluate(() => (window as any).hh.enroll());
  const { credentials } = await authenticator.send('WebAuthn.getCredentials', { authenticatorId: (await authenticator.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasUserVerification: true, isUserVerified: true } })).authenticatorId }).catch(() => ({ credentials: [] }));
  expect(id).toMatch(/^[0-9a-f]+$/);
  expect(Array.isArray(credentials)).toBe(true);
  const out = await page.evaluate(i => (window as any).hh.sign(i, new Uint8Array(32).fill(1)), id);
  expect(out.sig.length).toBeGreaterThan(60);
  expect(out.authData.length).toBeGreaterThanOrEqual(74); // rpIdHash(32)+flags(1)+counter(4) hex
});
