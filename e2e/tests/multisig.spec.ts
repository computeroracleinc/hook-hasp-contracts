import { test, expect } from './fixtures';

test('2-of-3 multisig: propose, co-sign, execute', async ({ page }) => {
  await page.goto('/');
  const run = (p: string, b: object) => page.evaluate(([p, b]) => (window as any).hh.post(p, b), [p, b] as const);
  await run('/multisig/propose', { id: 'p1', signer: 'GA' });
  expect((await run('/multisig/execute', { id: 'p1' })).status).toBe(409); // 1 of 2: not enough
  await run('/multisig/sign', { id: 'p1', signer: 'GB' });
  const done = await run('/multisig/execute', { id: 'p1' });
  expect(done.status).toBe(200);
  expect(done.body).toEqual({ executed: true });
});
