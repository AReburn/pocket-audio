import { expect, test, type Page } from '@playwright/test';

/** The parts of src/e2e-hook.ts used here (kept separate so this file doesn't compile app sources). */
interface Hook {
  getActiveTabScope(): { id: string } | null;
  micUsers(): number;
}
type Win = Window & { __pocketAudio: Hook; __streams: MediaStream[]; __osc?: OscillatorNode };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
    // Record every mic stream the app opens so the test can inspect its tracks.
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

/** Replace the fake mic (a short beep) with a steady sine at `hz`, adjustable via `window.__osc`. */
async function steadyMic(page: Page, hz: number) {
  await page.addInitScript((frequency) => {
    const w = window as unknown as Win;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = new OscillatorNode(ctx, { frequency });
      const dest = ctx.createMediaStreamDestination();
      osc.connect(new GainNode(ctx, { gain: 0.3 })).connect(dest);
      osc.start();
      w.__osc = osc;
      w.__streams.push(dest.stream);
      return dest.stream;
    };
  }, hz);
}

async function boot(page: Page) {
  await page.goto('/#tuner');
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
}

const micState = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Win;
    return {
      tab: w.__pocketAudio.getActiveTabScope()?.id,
      micUsers: w.__pocketAudio.micUsers(),
      tracks: w.__streams.flatMap((s) => s.getAudioTracks()).map((t) => t.readyState),
    };
  });

test('listens to the mic, shows a note, and releases the mic when the tab is left', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await expect(page.getByTestId('tuner-note')).toHaveText('No reading');

  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  // Chromium's fake mic beeps at ~400 Hz (G4, +36 cents) twice a second.
  await expect(page.getByTestId('tuner-note')).toHaveText(/^[A-G]♯?\d$/, { timeout: 10_000 });
  await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]\d{1,2}) ¢/);
  expect(await micState(page)).toEqual({ tab: 'tuner', micUsers: 1, tracks: ['live'] });

  await page.getByRole('tab', { name: 'Metronome' }).click();
  await expect(page.getByRole('tab', { name: 'Metronome' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => micState(page)).toEqual({ tab: 'metronome', micUsers: 0, tracks: ['ended'] });
  expect(errors).toEqual([]);
});

test('nothing on the dial is green unless a live note is in tune', async ({ page }) => {
  await steadyMic(page, 440);
  await boot(page);
  const stroke = (sel: string) => page.locator(sel).evaluate((el) => getComputedStyle(el).stroke);
  const accent = await page.evaluate(() => {
    const d = document.createElement('i');
    d.style.color = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    document.body.append(d);
    return getComputedStyle(d).color;
  });
  // Stopped: muted zone and needle, no green border.
  expect(await stroke('.needle-zone')).not.toBe(accent);
  expect(await stroke('.needle-hand line')).not.toBe(accent);
  await expect(page.locator('.tuner-display')).not.toHaveClass(/in-tune/);
  await expect(page.locator('.needle-gauge')).toHaveClass(/idle/);

  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.locator('.tuner-display')).toHaveClass(/in-tune/);
  expect(await stroke('.needle-zone')).toBe(accent);
  expect(await stroke('.needle-hand line')).toBe(accent);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.tuner-display')).not.toHaveClass(/in-tune/);
  expect(await stroke('.needle-zone')).not.toBe(accent);
});

test('Start is the only button-styled control and the dial fills the free height', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.primary-button')).toHaveCount(1);
  const [display, start] = await Promise.all([
    page.locator('.tuner-display').boundingBox(),
    page.getByRole('button', { name: 'Start tuner' }).boundingBox(),
  ]);
  expect(display!.y + display!.height).toBeLessThanOrEqual(start!.y);
  expect(start!.y - (display!.y + display!.height)).toBeLessThan(24);
});

test('Stop releases the mic and clears the reading', async ({ page }) => {
  await steadyMic(page, 440);
  await boot(page);
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText('A4');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText('No reading');
  // The mic is released in an effect cleanup, just after the re-render.
  await expect.poll(() => micState(page)).toEqual({ tab: 'tuner', micUsers: 0, tracks: ['ended'] });
});

test('reads a 440 Hz reference as A4 within 1 cent', async ({ page }) => {
  await steadyMic(page, 440);
  await boot(page);
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText('A4');
  await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]1) ¢$/);
  await expect(page.locator('.tuner-freq')).toHaveText(/^(439\.9|440\.0|440\.1) Hz$/);
  await expect(page.locator('.tuner-display')).toHaveClass(/in-tune/);

  // 10 cents sharp: no longer green, needle to the right.
  await page.evaluate(() => ((window as unknown as Win).__osc!.frequency.value = 440 * 2 ** (10 / 1200)));
  await expect(page.getByTestId('tuner-cents')).toHaveText(/^\+(9|10|11) ¢$/);
  await expect(page.locator('.tuner-display')).not.toHaveClass(/in-tune/);
});

test('A4 is a quiet text control that opens a 415–466 Hz stepper, applied to the reading and persisted', async ({ page }) => {
  await steadyMic(page, 440);
  await boot(page);
  const pill = page.locator('.tuner-ref');
  const a4 = page.getByRole('spinbutton', { name: 'A4 reference' });
  await expect(pill).toHaveText(/A4 440 Hz/);
  await expect(pill).toHaveAttribute('aria-expanded', 'false');
  await expect(a4).toHaveCount(0);

  await pill.click();
  await expect(pill).toHaveAttribute('aria-expanded', 'true');
  await expect(a4).toHaveAttribute('aria-valuenow', '440');
  await expect(a4).toHaveAttribute('aria-valuemin', '415');
  await expect(a4).toHaveAttribute('aria-valuemax', '466');

  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]1) ¢$/);
  await page.getByRole('button', { name: 'Increase A4 reference' }).click();
  await page.getByRole('button', { name: 'Increase A4 reference' }).click();
  await expect(a4).toHaveText('442 Hz');
  await expect(pill).toHaveText(/A4 442 Hz/);
  // 440 Hz against A4 = 442 is 7.85 cents flat.
  await expect(page.getByTestId('tuner-note')).toHaveText('A4');
  await expect(page.getByTestId('tuner-cents')).toHaveText('−8 ¢');

  await a4.press('End');
  await expect(a4).toHaveText('466 Hz');
  await a4.press('Home');
  await expect(a4).toHaveText('415 Hz');
  await a4.press('PageUp');
  await expect(a4).toHaveText('425 Hz');

  await page.reload();
  await expect(page.locator('.tuner-ref')).toHaveText(/A4 425 Hz/);
  await page.locator('.tuner-ref').click();
  await page.getByRole('button', { name: 'Reset A4 to 440 Hz' }).click();
  await expect(page.getByRole('spinbutton', { name: 'A4 reference' })).toHaveText('440 Hz');
  await page.locator('.tuner-ref').click();
  await expect(page.getByRole('spinbutton', { name: 'A4 reference' })).toHaveCount(0);
});

test('falls back to the main thread when AudioWorklet is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { AudioWorkletNode?: unknown }).AudioWorkletNode;
  });
  await steadyMic(page, 440);
  await boot(page);
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByText(/compatibility mode/)).toBeVisible();
  await expect(page.getByTestId('tuner-note')).toHaveText('A4');
  await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]1) ¢$/);
});
