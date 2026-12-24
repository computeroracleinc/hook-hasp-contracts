import { test, expect } from './fixtures';

test('session key: create, dry-run, instant revoke', async ({ page }) => {
  await page.goto('/');
  const run = (p: string, b: object) => page.evaluate(([p, b]) => (window as any).hh.post(p, b), [p, b] as const);
  await run('/session/create', { key: 'k1' });
  expect((await run('/session/simulate', { key: 'k1' })).body).toEqual({ ok: true });
  await run('/session/revoke', { key: 'k1' });
  expect((await run('/session/simulate', { key: 'k1' })).body).toEqual({ ok: false });
});
