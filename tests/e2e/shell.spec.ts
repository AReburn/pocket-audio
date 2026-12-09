import { expect, test } from '@playwright/test';

const TABS = ['Metronome', 'Tuner', 'Tone', 'Analyzer'];

test('shows the four tabs and switches between them', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  for (const name of TABS) await expect(page.getByRole('tab', { name })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Metronome' })).toHaveAttribute('aria-selected', 'true');

  for (const name of TABS) {
    await page.getByRole('tab', { name }).click();
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel').getByRole('heading', { name })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#${name.toLowerCase()}$`));
  }

  expect(errors).toEqual([]);
});

test('deep link opens the right tab', async ({ page }) => {
  await page.goto('/#tuner');
  await expect(page.getByRole('tab', { name: 'Tuner' })).toHaveAttribute('aria-selected', 'true');
});

test('serves a web app manifest', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const res = await request.get(href!);
  expect(res.ok()).toBe(true);
  expect((await res.json()).display).toBe('standalone');
});
