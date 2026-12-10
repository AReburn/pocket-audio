import { expect, test } from '@playwright/test';

const TABS = ['Metronome', 'Tuner', 'Analyzer'];

test('shows the three tabs and switches between them', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  for (const name of TABS) await expect(page.getByRole('tab', { name })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Metronome' })).toHaveAttribute('aria-selected', 'true');

  for (const name of TABS) {
    await page.getByRole('tab', { name }).click();
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel').getByRole('heading', { name })).toBeAttached();
    await expect(page).toHaveURL(new RegExp(`#${name.toLowerCase()}$`));
  }

  expect(errors).toEqual([]);
});

test('the tone generator is a page under the Analyzer', async ({ page }) => {
  await page.goto('/#analyzer');
  await expect(page.getByRole('tab')).toHaveCount(3);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Tone generator' }).click();
  await expect(page).toHaveURL(/#tone$/);
  await expect(page.getByRole('heading', { name: 'Tone generator' })).toBeAttached();
  // The Analyzer tab stays selected while the page is open.
  await expect(page.getByRole('tab', { name: 'Analyzer' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Back to Analyzer' }).click();
  await expect(page).toHaveURL(/#analyzer$/);
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();

  // Deep links to the page still work.
  await page.goto('/#tone');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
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
