import { expect, test } from '@playwright/test';

test('viewport disables zoom and the page cannot scroll', async ({ page }) => {
  await page.goto('/');
  const content = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(content).toContain('user-scalable=no');
  expect(content).toContain('maximum-scale=1');

  const shell = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    return { position: cs.position, overflow: cs.overflow, scrollable: document.documentElement.scrollHeight > innerHeight };
  });
  expect(shell.position).toBe('fixed');
  expect(shell.overflow).toBe('hidden');
  expect(shell.scrollable).toBe(false);
});

test('pinch gesture events are cancelled', async ({ page }) => {
  await page.goto('/');
  const prevented = await page.evaluate(() =>
    ['gesturestart', 'gesturechange', 'gestureend'].map((type) => {
      const e = new Event(type, { cancelable: true, bubbles: true });
      document.body.dispatchEvent(e);
      return e.defaultPrevented;
    }),
  );
  expect(prevented).toEqual([true, true, true]);
});

test('controls still work with the page locked', async ({ page }) => {
  await page.goto('/#metronome');
  const before = await page.getByRole('spinbutton').first().getAttribute('aria-valuenow');
  await page.getByRole('button', { name: /increase|\+/i }).first().click();
  expect(await page.getByRole('spinbutton').first().getAttribute('aria-valuenow')).not.toBe(before);
});
