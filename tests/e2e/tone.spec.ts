import { expect, test, type Page } from '@playwright/test';

/** The parts of src/e2e-hook.ts used here (kept separate so this file doesn't compile app sources). */
interface Hook {
  getActiveTabScope(): { id: string; output(): GainNode } | null;
}
type Win = Window & { __pocketAudio: Hook; __probe: AnalyserNode };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
  });
});

/** Open the Tone tab and tap its output bus with an AnalyserNode (no debug UI involved). */
async function boot(page: Page) {
  await page.goto('/#tone');
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const bus = w.__pocketAudio.getActiveTabScope()!.output();
    const analyser = bus.context.createAnalyser();
    analyser.fftSize = 16384;
    bus.connect(analyser);
    w.__probe = analyser;
  });
}

/** RMS and peak of what the tab is sending to the speakers right now. */
const level = (page: Page) =>
  page.evaluate(() => {
    const analyser = (window as unknown as Win).__probe;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    let peak = 0;
    for (const v of buf) {
      sum += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    return { rms: Math.sqrt(sum / buf.length), peak };
  });

/** Frequency of the strongest FFT bin, refined by parabolic interpolation. */
const dominantHz = (page: Page) =>
  page.evaluate(() => {
    const analyser = (window as unknown as Win).__probe;
    const bins = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(bins);
    let best = 1;
    for (let i = 2; i < bins.length - 1; i++) if (bins[i]! > bins[best]!) best = i;
    const [a, b, c] = [bins[best - 1]!, bins[best]!, bins[best + 1]!];
    const offset = (a - c) / (2 * (a - 2 * b + c)) || 0;
    return ((best + offset) * analyser.context.sampleRate) / analyser.fftSize;
  });

const readout = (page: Page) => page.getByTestId('tone-hz');

test('plays and stops a tone at a safe level, and follows frequency changes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await expect(readout(page)).toHaveText('440.00 Hz');
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);

  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(437);
  expect(await dominantHz(page)).toBeLessThan(443);
  // Default volume starts low: a sine at about -20 dBFS, far below full scale.
  expect((await level(page)).peak).toBeLessThan(0.15);

  const field = page.getByRole('textbox', { name: 'Frequency (Hz)' });
  await field.fill('1000');
  await field.press('Enter');
  await expect(readout(page)).toHaveText('1000.0 Hz');
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(995);
  expect(await dominantHz(page)).toBeLessThan(1005);

  // Out-of-range entry is clamped; junk is ignored.
  await field.fill('99999');
  await field.press('Enter');
  await expect(readout(page)).toHaveText('20000.0 Hz');
  await field.fill('abc');
  await field.press('Enter');
  await expect(readout(page)).toHaveText('20000.0 Hz');
  await expect(field).toHaveValue('20000.00');

  // The log slider moves the frequency too.
  const slider = page.getByRole('slider', { name: 'Frequency' });
  await slider.press('Home');
  await expect(readout(page)).toHaveText('20.00 Hz');
  await slider.press('PageUp');
  await expect(readout(page)).toHaveText(/^39\.\d\d Hz$/);

  await page.getByRole('radio', { name: 'Square' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);
  expect(errors).toEqual([]);
});

test('volume changes the level and settings persist across a reload', async ({ page }) => {
  await boot(page);
  await page.getByRole('radio', { name: 'Triangle' }).click();
  const field = page.getByRole('textbox', { name: 'Frequency (Hz)' });
  await field.fill('523.25');
  await field.press('Enter');
  const volume = page.getByRole('slider', { name: 'Volume' });
  await volume.press('Home');
  await expect(volume).toHaveAttribute('aria-valuetext', '0%');

  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForTimeout(100);
  expect((await level(page)).rms).toBeLessThan(1e-4);
  await volume.press('End');
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.1);
  // Even at 100% the output is capped well below full scale.
  expect((await level(page)).peak).toBeLessThan(0.5);

  await page.reload();
  await expect(readout(page)).toHaveText('523.25 Hz');
  await expect(page.getByRole('radio', { name: 'Triangle' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-valuetext', '100%');
  // Playback itself never resumes on its own after a reload.
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});
