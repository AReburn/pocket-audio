import { expect, test, type Page } from '@playwright/test';

/** Subset of src/e2e-hook.ts used here (kept separate so this file doesn't compile app sources). */
interface Hook {
  micUsers(): number;
  audioState(): string;
}
type Win = Window & { __pocketAudio: Hook; __streams: MediaStream[] };

// Chromium runs with a fake microphone (playwright.config.ts) that plays a periodic beep.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
    const streams: MediaStream[] = [];
    (window as unknown as { __streams: MediaStream[] }).__streams = streams;
    const md = navigator.mediaDevices;
    const gum = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      const s = await gum(c);
      streams.push(s);
      return s;
    };
  });
});

const micUsers = (page: Page) => page.evaluate(() => (window as unknown as Win).__pocketAudio.micUsers());
const trackStates = (page: Page) =>
  page.evaluate(() => (window as unknown as Win).__streams.flatMap((s) => s.getTracks()).map((t) => t.readyState));

async function start(page: Page) {
  await page.goto('/#analyzer');
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
}

test('starting the analyzer shows the dominant frequency, note and level', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const readout = page.getByTestId('dominant-hz');

  await page.goto('/#analyzer');
  await expect(readout).toHaveText('—');
  await start(page);

  await expect(readout).toHaveText(/^\d+\.\d Hz$/, { timeout: 10_000 });
  await expect(page.getByTestId('dominant-note')).toHaveText(/^[A-G]♯?-?\d$/);
  await expect(page.getByRole('meter', { name: 'Input level, dBFS' })).toHaveAttribute('aria-valuetext', /^RMS .*dBFS, peak .*dBFS$/);
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__pocketAudio.audioState())).toBe('running');
  expect(await micUsers(page)).toBe(1);

  // The mic only feeds an analyser: nothing is connected to the speakers.
  expect(errors).toEqual([]);
});

test('tapping the graph reads the frequency there; tapping the cursor again clears it', async ({ page }) => {
  await start(page);
  const graph = page.getByRole('img', { name: /Spectrum/ });
  const cursor = page.getByTestId('cursor-readout');
  await expect(cursor).toHaveText(/Tap the graph/);

  const box = (await graph.boundingBox())!;
  // The x axis is log 20 Hz–20 kHz across the plot, so the middle is ~630 Hz.
  await graph.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await expect(cursor).toHaveText(/^6[0-5]\d Hz · (−?\d+\.\d dB|< −120 dB)$/);

  await graph.click({ position: { x: box.width / 2, y: box.height / 3 } });
  await expect(cursor).toHaveText(/Tap the graph/);

  // Keyboard: arrows move the cursor.
  await graph.focus();
  await page.keyboard.press('ArrowRight');
  await expect(cursor).toHaveText(/^1\.03 kHz/);
});

test('Stop releases the microphone and clears the readout', async ({ page }) => {
  await start(page);
  await expect.poll(() => micUsers(page)).toBe(1);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => micUsers(page)).toBe(0);
  expect(await trackStates(page)).toEqual(['ended']);
  await expect(page.getByTestId('dominant-hz')).toHaveText('—');
});

test('leaving the tab releases the microphone', async ({ page }) => {
  await start(page);
  await expect.poll(() => micUsers(page)).toBe(1);
  expect(await trackStates(page)).toEqual(['live']);

  await page.getByRole('tab', { name: 'Tuner' }).click();
  await expect(page.getByRole('tab', { name: 'Tuner' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => micUsers(page)).toBe(0);
  expect(await trackStates(page)).toEqual(['ended']);
});

test('resolution and peak hold persist across tab switches', async ({ page }) => {
  await page.goto('/#analyzer');
  await page.getByRole('radio', { name: '1/3 octave' }).click();
  await page.getByRole('button', { name: 'Peak hold' }).click();
  await page.getByRole('tab', { name: 'Metronome' }).click();
  await page.getByRole('tab', { name: 'Analyzer' }).click();
  await expect(page.getByRole('radio', { name: '1/3 octave' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Peak hold' })).toHaveAttribute('aria-pressed', 'false');
});

test('the scope view shows a triggered waveform; the view choice persists', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await start(page);
  await expect(page.getByRole('radiogroup', { name: 'View' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Spectrum' })).toHaveAttribute('aria-checked', 'true');

  await page.getByRole('radio', { name: 'Scope' }).click();
  await expect(page.getByRole('img', { name: /Oscilloscope/ })).toBeVisible();
  // The fake mic's beep triggers the scope; it reports its auto scale. The beep repeats about once a
  // second, so poll faster than that or the sampling can stay out of phase with it.
  await expect
    .poll(() => page.getByTestId('cursor-readout').innerText(), { intervals: [60], timeout: 15_000 })
    .toMatch(/^\d+(\.\d+)? ms across · ±[\d.]+ full scale · triggered$/);
  // Spectrum-only controls are hidden.
  await expect(page.getByRole('button', { name: 'Peak hold' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Tuner' }).click();
  await page.getByRole('tab', { name: 'Analyzer' }).click();
  await expect(page.getByRole('radio', { name: 'Scope' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Spectrum' }).click();
  await expect(page.getByRole('button', { name: 'Peak hold' })).toBeVisible();
  expect(errors).toEqual([]);
});
