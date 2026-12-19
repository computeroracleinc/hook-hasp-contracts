import { test, expect } from './fixtures';

test('counterfactual address is deterministic and signer-order invariant', async ({ page }) => {
  await page.goto('/');
  const [a, b, c] = await page.evaluate(async () => {
    const h = (window as any).hh;
    return [await h.deriveAddress(['GA', 'GB', 'GC'], 's1'), await h.deriveAddress(['GC', 'GA', 'GB'], 's1'), await h.deriveAddress(['GA', 'GB', 'GC'], 's2')];
  });
  expect(a).toBe(b);
  expect(a).not.toBe(c);
  expect(a).toMatch(/^C[0-9A-F]{55}$/);
});
