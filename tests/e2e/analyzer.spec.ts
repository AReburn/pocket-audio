import { readFileSync } from 'node:fs';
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

/** Resolution, peak hold and the dB(A) calibration live in the collapsible "More" section. */
const openMore = (page: Page) => page.getByRole('button', { name: /^More/ }).click();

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

test('idle shows only the graph, the view picker and Start; readouts appear with values', async ({ page }) => {
  await page.goto('/#analyzer');
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Spectrum' })).toBeVisible();
  // Freeze and Save are not offered until they do something.
  await expect(page.getByRole('button', { name: 'Freeze' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save image' })).toHaveCount(0);
  await expect(page.locator('.an-level')).toBeHidden();
  await expect(page.locator('.an-a4')).toBeHidden(); // visibility: the A4 caption belongs to a note reading

  await start(page);
  await expect(page.locator('.an-level')).toBeVisible();
  await expect(page.getByTestId('dominant-note')).toHaveText(/^[A-G]♯?-?\d$/, { timeout: 10_000 });
  await expect(page.locator('.an-a4')).toBeVisible();
  await expect(page.locator('.an-a4')).toHaveText('A4 = 440 Hz');
  await expect(page.getByRole('button', { name: 'Freeze' })).toBeVisible();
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
  await openMore(page);
  await page.getByRole('radio', { name: '1/3 octave' }).click();
  await page.getByRole('button', { name: 'Peak hold' }).click();
  await page.getByRole('tab', { name: 'Metronome' }).click();
  await page.getByRole('tab', { name: 'Analyzer' }).click();
  await openMore(page);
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
  await openMore(page);
  await expect(page.getByRole('radiogroup', { name: 'Resolution (octave)' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Peak hold' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Tuner' }).click();
  await page.getByRole('tab', { name: 'Analyzer' }).click();
  await expect(page.getByRole('radio', { name: 'Scope' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Spectrum' }).click();
  await openMore(page);
  await expect(page.getByRole('button', { name: 'Peak hold' })).toBeVisible();
  expect(errors).toEqual([]);
});

const graphPixels = (page: Page) => page.locator('canvas.an-graph').evaluate((c: HTMLCanvasElement) => c.toDataURL());

test('Freeze holds the display while the mic keeps running; Save image downloads a PNG', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await start(page);
  const freeze = page.getByRole('button', { name: 'Freeze' });
  const save = page.getByRole('button', { name: 'Save image' });
  await expect(page.getByTestId('dominant-hz')).toHaveText(/^\d+\.\d Hz$/, { timeout: 10_000 });
  await expect(save).toHaveCount(0); // Save only exists while frozen

  await freeze.click();
  await expect(freeze).toHaveAttribute('aria-pressed', 'true');
  await expect(save).toBeVisible();
  const levels = page.locator('.an-level-values');
  const before = { pixels: await graphPixels(page), levels: await levels.innerText(), hz: await page.getByTestId('dominant-hz').innerText() };
  await page.waitForTimeout(1500); // the fake mic beeps about once a second: a live display would change
  expect(await graphPixels(page)).toBe(before.pixels);
  await expect(levels).toHaveText(before.levels);
  await expect(page.getByTestId('dominant-hz')).toHaveText(before.hz);
  expect(await micUsers(page)).toBe(1); // the mic stays open, so unfreezing is instant
  await openMore(page);
  await expect(page.getByRole('radio', { name: '1/12 octave' })).toBeDisabled(); // changing the bands would clear the frame

  // No Web Share API here: the PNG downloads.
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(download.suggestedFilename()).toMatch(/^pocket-audio-spectrum-\d{8}-\d{6}\.png$/);
  const png = readFileSync((await download.path())!);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  expect(w).toBeGreaterThanOrEqual(700);
  expect(h).toBeGreaterThan(w / 2);
  await expect(page.getByRole('status').filter({ hasText: 'Image downloaded' })).toBeVisible();

  await freeze.click();
  await expect(freeze).toHaveAttribute('aria-pressed', 'false');
  await expect(save).toHaveCount(0);
  await expect.poll(() => graphPixels(page), { intervals: [200], timeout: 10_000 }).not.toBe(before.pixels);

  // Stopping ends a freeze.
  await freeze.click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(freeze).toBeHidden();
  expect(errors).toEqual([]);
});

test('Save image opens the share sheet with the PNG where the Web Share API can send files', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: { name: string; type: string; size: number }[] };
    w.__shared = [];
    Object.assign(navigator, {
      canShare: (d: ShareData) => !!d.files?.length,
      share: async (d: ShareData) => {
        w.__shared.push(...d.files!.map((f) => ({ name: f.name, type: f.type, size: f.size })));
      },
    });
  });
  await start(page);
  await page.getByRole('radio', { name: 'Scope' }).click();
  await page.getByRole('button', { name: 'Freeze' }).click();
  await expect(page.getByRole('button', { name: 'Save image' })).toBeVisible();
  let downloaded = false;
  page.on('download', () => (downloaded = true));
  await page.getByRole('button', { name: 'Save image' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared))
    .toEqual([{ name: expect.stringMatching(/^pocket-audio-scope-\d{8}-\d{6}\.png$/), type: 'image/png', size: expect.any(Number) }]);
  expect(downloaded).toBe(false);
});

test('the A-weighted level is an uncalibrated estimate until an offset is set; the offset persists', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await start(page);
  const value = page.getByTestId('dba-value');
  const caption = page.getByTestId('dba-caption');
  await expect(value).toHaveText(/^(−?\d+\.\d|< −100) dBFS\(A\)$/, { timeout: 10_000 });
  await expect(caption).toHaveText('dBFS · uncalibrated');
  // The existing dBFS meter is still there.
  await expect(page.getByRole('meter', { name: 'Input level, dBFS' })).toBeVisible();

  await page.getByRole('button', { name: /^More/ }).click();
  const offset = page.getByRole('spinbutton', { name: 'Calibration offset' });
  await expect(offset).toHaveAttribute('aria-valuetext', 'Off, uncalibrated');
  await offset.focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('PageUp'); // +10 dB each
  await expect(offset).toHaveAttribute('aria-valuetext', 'plus 90 decibels');
  await expect(value).toHaveText(/^(\d+\.\d|< \d+) dB\(A\)$/);
  await expect(caption).toHaveText('dB(A) · +90 dB offset');

  // Calibrate from a reference reading while the beep is sounding.
  await page.getByPlaceholder('e.g. 62').fill('62');
  await expect
    .poll(
      async () => {
        await page.getByRole('button', { name: 'Set offset' }).click();
        return page.getByTestId('calibration-note').innerText();
      },
      { intervals: [60], timeout: 15_000 },
    )
    .toMatch(/^Offset set to \+\d+ dB\.$/);
  const set = Number((await page.getByTestId('calibration-note').innerText()).match(/\+(\d+)/)![1]);
  expect(set).toBeGreaterThan(30); // a full-scale beep reads a few dB below 0 dBFS(A): 62 dB(A) needs about +65

  // It persists across tab switches and can be turned off again.
  await page.getByRole('tab', { name: 'Tuner' }).click();
  await page.getByRole('tab', { name: 'Analyzer' }).click();
  await page.getByRole('button', { name: /^More/ }).click();
  await expect(page.getByRole('spinbutton', { name: 'Calibration offset' })).toHaveAttribute('aria-valuetext', `plus ${set} decibels`);
  await page.getByRole('spinbutton', { name: 'Calibration offset' }).focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('spinbutton', { name: 'Calibration offset' })).toHaveAttribute('aria-valuetext', 'Off, uncalibrated');
  await expect(page.getByTestId('dba-caption')).toHaveText('dBFS · uncalibrated');
  expect(errors).toEqual([]);
});

test('the level readouts keep updating while the graph is scrolled out of view', async ({ page }) => {
  await start(page);
  await expect(page.getByTestId('dba-value')).toHaveText(/dBFS\(A\)$/, { timeout: 10_000 });
  await page.getByRole('button', { name: /^More/ }).click(); // opening it makes the screen long enough to scroll the graph away
  await page.locator('.screen-body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(page.locator('canvas.an-graph')).not.toBeInViewport();
  const seen = new Set<string>();
  await expect
    .poll(async () => seen.add(await page.getByTestId('dba-value').innerText()).size, { intervals: [60], timeout: 15_000 })
    .toBeGreaterThan(1); // the beep comes and goes
});

test('the analyzer fits on an iPhone 14 screen idle, running and frozen', async ({ page }) => {
  const overflow = () =>
    page.evaluate(() => {
      const els = [document.querySelector('.panel')!, document.querySelector('.screen-body')!];
      return {
        x: Math.max(...els.map((e) => e.scrollWidth - e.clientWidth)),
        y: Math.max(...els.map((e) => e.scrollHeight - e.clientHeight)),
      };
    });
  await page.goto('/#analyzer');
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
  await page.waitForSelector('.screen-body');
  expect(await overflow()).toEqual({ x: 0, y: 0 });
  await start(page);
  await expect(page.getByTestId('dominant-note')).toHaveText(/^[A-G]/, { timeout: 10_000 });
  expect(await overflow()).toEqual({ x: 0, y: 0 });
  await page.getByRole('button', { name: 'Freeze' }).click();
  await expect(page.getByRole('button', { name: 'Save image' })).toBeVisible();
  expect(await overflow()).toEqual({ x: 0, y: 0 });
});
