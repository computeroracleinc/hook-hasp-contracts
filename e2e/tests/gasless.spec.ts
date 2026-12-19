import { test, expect } from './fixtures';

const post = (page: any, p: string, b: object) => page.evaluate(([p, b]: any) => (window as any).hh.post(p, b), [p, b]);

test('gasless: quote -> sign -> relay -> confirmed', async ({ page, authenticator }) => {
  await page.goto('/');
  const q = await post(page, '/v1/relay/quote', { feeToken: 'USDC' });
  expect(q.status).toBe(200);
  const id = await page.evaluate(() => (window as any).hh.enroll());
  await page.evaluate(i => (window as any).hh.sign(i, new Uint8Array(32)), id);
  const s = await post(page, '/v1/relay/submit', { quote: q.body });
  expect(s.status).toBe(202);
  const st = await page.evaluate(() => fetch('/v1/relay/status/relay-1').then(r => r.json()));
  expect(st.state).toBe('CONFIRMED');
});

test('gasless: circuit-breaker fallback surfaces 503', async ({ page, request }) => {
  await request.get('/__pause');
  await page.goto('/');
  expect((await post(page, '/v1/relay/quote', { feeToken: 'USDC' })).status).toBe(503);
  await request.get('/__reset');
});
