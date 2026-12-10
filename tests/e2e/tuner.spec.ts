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
  await expect(page.getByTestId('tuner-note')).toHaveText('–');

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

test('Stop releases the mic and clears the reading', async ({ page }) => {
  await steadyMic(page, 440);
  await boot(page);
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText('A4');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText('–');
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

test('A4 calibration: 415–466 Hz in 1 Hz steps, applied to the reading and persisted', async ({ page }) => {
  await steadyMic(page, 440);
  await boot(page);
  const a4 = page.getByRole('spinbutton', { name: 'A4 reference' });
  await expect(a4).toHaveAttribute('aria-valuenow', '440');
  await expect(a4).toHaveAttribute('aria-valuemin', '415');
  await expect(a4).toHaveAttribute('aria-valuemax', '466');

  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]1) ¢$/);
  await page.getByRole('button', { name: 'Increase A4 reference' }).click();
  await page.getByRole('button', { name: 'Increase A4 reference' }).click();
  await expect(a4).toHaveText('442 Hz');
  await expect(page.locator('.tuner-ref')).toHaveText('A4 = 442 Hz');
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
  await expect(page.getByRole('spinbutton', { name: 'A4 reference' })).toHaveText('425 Hz');
  await page.getByRole('button', { name: 'Reset A4 to 440 Hz' }).click();
  await expect(page.getByRole('spinbutton', { name: 'A4 reference' })).toHaveText('440 Hz');
});

test('banjo preset highlights the nearest string with its offset and is remembered', async ({ page }) => {
  await steadyMic(page, 196 * 2 ** (-20 / 1200)); // G3, 20 cents flat
  await boot(page);
  const instrument = page.getByRole('combobox', { name: 'Instrument' });
  await expect(instrument).toHaveValue('chromatic');
  await instrument.selectOption({ label: 'Banjo · Open G (gDGBD)' });
  const strings = page.getByRole('list', { name: 'Banjo strings, Open G' });
  await expect(strings.getByRole('listitem')).toHaveText(['G45', 'D34', 'G33', 'B32', 'D41']) // note, octave, string number;

  await page.getByRole('button', { name: 'Start tuner' }).click();
  const third = strings.getByRole('listitem', { name: 'String 3, G3' });
  await expect(third).toHaveAttribute('aria-current', 'true');
  await expect(third).toContainText('−20 ¢');
  await expect(page.locator('.tuner-caption')).toHaveText('String 3');
  await expect(page.getByTestId('tuner-note')).toHaveText('G3');

  // The short 5th string, an octave above the 3rd.
  await page.evaluate(() => ((window as unknown as Win).__osc!.frequency.value = 392));
  await expect(strings.getByRole('listitem', { name: 'String 5, G4' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('tuner-note')).toHaveText('G4');

  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Instrument' })).toHaveValue('banjo-open-g');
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

test.describe('strobe view (#22)', () => {
  const strobe = (page: Page) => page.getByTestId('strobe');

  test('toggles between needle and strobe, persists, and describes the error in text', async ({ page }) => {
    await steadyMic(page, 440 * 2 ** (12 / 1200));
    await boot(page);
    await expect(page.getByRole('radio', { name: 'Needle' })).toBeChecked();
    await expect(page.locator('.needle-gauge')).toBeVisible();
    await expect(strobe(page)).toHaveCount(0);

    await page.getByRole('radio', { name: 'Strobe' }).click();
    await expect(strobe(page)).toBeVisible();
    await expect(page.locator('.needle-gauge')).toHaveCount(0);
    await expect(strobe(page)).toHaveAttribute('aria-label', 'Strobe display, no note detected');

    await page.getByRole('button', { name: 'Start tuner' }).click();
    await expect(page.getByTestId('tuner-note')).toHaveText('A4');
    await expect(strobe(page)).toHaveAttribute('aria-label', /^Strobe display, \+(11|12|13) cents, sharp$/);

    // The whole screen still fits 390×664 with no scrolling.
    const fits = await page.evaluate(() => {
      const last = document.querySelector('.tuner-a4')!.getBoundingClientRect().bottom;
      const tabs = document.querySelector('[role="tablist"]')!.getBoundingClientRect().top;
      return last <= tabs;
    });
    expect(fits).toBe(true);

    await page.reload();
    await expect(page.getByRole('radio', { name: 'Strobe' })).toBeChecked();
    await expect(strobe(page)).toBeVisible();

    await page.getByRole('radio', { name: 'Needle' }).click();
    await page.reload();
    await expect(page.getByRole('radio', { name: 'Needle' })).toBeChecked();
    await expect(page.locator('.needle-gauge')).toBeVisible();
  });

  test('the bands move when off pitch and are still when in tune', async ({ page }) => {
    await steadyMic(page, 440 * 2 ** (25 / 1200));
    await boot(page);
    await page.getByRole('radio', { name: 'Strobe' }).click();
    await page.getByRole('button', { name: 'Start tuner' }).click();
    await expect(page.getByTestId('tuner-cents')).toHaveText(/^\+2[3-7] ¢$/);

    const snap = async () => (await strobe(page).screenshot()).toString('base64');
    await page.waitForTimeout(400);
    const a = await snap();
    await page.waitForTimeout(250);
    expect(await snap()).not.toBe(a);

    await page.evaluate(() => ((window as unknown as Win).__osc!.frequency.value = 440));
    await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]1) ¢$/);
    await page.waitForTimeout(1500); // let the bands ease to a stop
    const b = await snap();
    await page.waitForTimeout(500);
    expect(await snap()).toBe(b);
  });

  test('reduced motion: no animation, bands sit at an offset that follows the error', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await steadyMic(page, 440 * 2 ** (25 / 1200));
    await boot(page);
    await page.getByRole('radio', { name: 'Strobe' }).click();
    await page.getByRole('button', { name: 'Start tuner' }).click();
    await expect(page.getByTestId('tuner-cents')).toHaveText(/^\+2[3-7] ¢$/);
    await page.waitForTimeout(300);
    const a = (await strobe(page).screenshot()).toString('base64');
    await page.waitForTimeout(500);
    expect((await strobe(page).screenshot()).toString('base64')).toBe(a); // steady, not drifting

    await page.evaluate(() => ((window as unknown as Win).__osc!.frequency.value = 440));
    await expect(page.getByTestId('tuner-cents')).toHaveText(/^(0|[+−]1) ¢$/);
    await expect.poll(async () => (await strobe(page).screenshot()).toString('base64')).not.toBe(a); // moved to centre
  });

  test('releases the mic when the tab is left in strobe mode', async ({ page }) => {
    await boot(page);
    await page.getByRole('radio', { name: 'Strobe' }).click();
    await page.getByRole('button', { name: 'Start tuner' }).click();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
    await expect.poll(() => micState(page)).toEqual({ tab: 'tuner', micUsers: 1, tracks: ['live'] });
    await page.getByRole('tab', { name: 'Tone' }).click();
    await expect.poll(() => micState(page)).toEqual({ tab: 'tone', micUsers: 0, tracks: ['ended'] });
  });
});
