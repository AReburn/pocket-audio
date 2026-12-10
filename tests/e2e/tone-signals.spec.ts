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

/** Seed part of the `tone` settings before the app loads (only on the first load, so reload tests keep their own changes). */
async function seedTone(page: Page, tone: Record<string, unknown>) {
  await page.addInitScript((t) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('pocket-audio:settings', JSON.stringify({ version: 1, settings: { tone: t } }));
  }, tone);
}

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

/**
 * Mean spectrum level (dB, power average) of each [lo, hi) band in Hz, averaged over many analyser
 * frames: one noise frame is far too random to compare.
 */
const bandsDb = (page: Page, bands: [number, number][]) =>
  page.evaluate(async (ranges) => {
    const analyser = (window as unknown as Win).__probe;
    analyser.smoothingTimeConstant = 0;
    const bins = new Float32Array(analyser.frequencyBinCount);
    const power = new Float64Array(bins.length);
    const frames = 60;
    for (let f = 0; f < frames; f++) {
      analyser.getFloatFrequencyData(bins);
      for (let i = 0; i < bins.length; i++) power[i]! += 10 ** (bins[i]! / 10);
      await new Promise((r) => setTimeout(r, 40));
    }
    const hz = (i: number) => (i * analyser.context.sampleRate) / analyser.fftSize;
    return ranges.map(([lo, hi]) => {
      let sum = 0;
      let n = 0;
      for (let i = 1; i < bins.length; i++) {
        if (hz(i) >= lo && hz(i) < hi) {
          sum += power[i]!;
          n++;
        }
      }
      return 10 * Math.log10(sum / n / frames);
    });
  }, bands);

const readout = (page: Page) => page.getByTestId('tone-hz');
const readoutHz = async (page: Page) => parseFloat((await readout(page).textContent()) ?? 'NaN');

test('sweep: plays a one-shot log sweep, the readout advances, then it stops itself', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seedTone(page, { signal: 'sweep', sweep: { from: 20, to: 20_000, seconds: 4, loop: false } });
  await boot(page);
  await expect(page.getByRole('radio', { name: 'Sweep' })).toHaveAttribute('aria-checked', 'true');
  await expect(readout(page)).toHaveText('20.00 Hz');
  await expect(page.getByTestId('tone-note')).toHaveText('20 Hz → 20 kHz · 4 s');
  // Sweep and Noise sit in the same picker as Hz | Note | Drone.
  await expect(page.getByRole('radiogroup', { name: 'Signal' }).getByRole('radio')).toHaveText(['Hz', 'Note', 'Drone', 'Sweep', 'Noise']);

  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);
  // A sine, capped at a safe level.
  expect((await level(page)).peak).toBeLessThan(0.15);

  const first = await expect.poll(() => readoutHz(page)).toBeGreaterThan(21).then(() => readoutHz(page));
  await page.waitForTimeout(600);
  const second = await readoutHz(page);
  expect(second).toBeGreaterThan(first);
  await expect(page.getByTestId('tone-note')).toHaveText(/ · \d\.\d \/ 4 s$/);

  // After the pass the sweep ends by itself and the tab is silent and stopped.
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible({ timeout: 8000 });
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);
  await expect(readout(page)).toHaveText('20.00 Hz');
  expect(errors).toEqual([]);
});

test('sweep: loop keeps going, Stop silences it, and the range and duration are editable', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seedTone(page, { signal: 'sweep', sweep: { from: 20, to: 20_000, seconds: 2, loop: false } });
  await boot(page);

  const from = page.getByRole('textbox', { name: 'From (Hz)' });
  await from.fill('100');
  await from.press('Enter');
  const to = page.getByRole('textbox', { name: 'To (Hz)' });
  await to.fill('99999'); // clamped to 20 kHz
  await to.press('Enter');
  await expect(to).toHaveValue('20000.00');
  await page.getByRole('button', { name: 'Increase Duration' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Duration' })).toHaveAttribute('aria-valuenow', '3');
  await expect(page.getByTestId('tone-note')).toHaveText('100 Hz → 20 kHz · 3 s');
  await expect(readout(page)).toHaveText('100.00 Hz');

  const loop = page.getByRole('button', { name: 'Loop' });
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await loop.click();
  await expect(loop).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Play' }).click();
  // Watch the readout run up and wrap around at least once: it is still playing after more than one pass.
  let wrapped = false;
  let last = 0;
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const hz = await readoutHz(page);
    if (hz < last * 0.5) wrapped = true;
    last = hz;
    await page.waitForTimeout(60);
  }
  expect(wrapped).toBe(true);
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);
  await expect(readout(page)).toHaveText('100.00 Hz');

  // Choices persist.
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Sweep' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Loop' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('tone-note')).toHaveText('100 Hz → 20 kHz · 3 s');
  expect(errors).toEqual([]);
});

test('noise: white is flat and pink falls off, both at a safe level', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await page.getByRole('radio', { name: 'Noise' }).click();
  await expect(readout(page)).toHaveText('Pink noise');
  await expect(page.getByTestId('tone-note')).toHaveText('−3 dB per octave');

  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.02);
  // Pink: equal power per octave means 3 dB less per octave, so a decade up is about 10 dB lower.
  const [pinkLow, pinkHigh] = await bandsDb(page, [[200, 400], [2000, 4000]]);
  expect(pinkLow! - pinkHigh!).toBeGreaterThan(8);
  expect(pinkLow! - pinkHigh!).toBeLessThan(12);

  await page.getByRole('radio', { name: 'White' }).click();
  await expect(readout(page)).toHaveText('White noise');
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.02);
  await page.waitForTimeout(600); // the analyser window still holds the pink noise just after the crossfade
  const [whiteLow, whiteHigh] = await bandsDb(page, [[200, 400], [2000, 4000]]);
  expect(Math.abs(whiteLow! - whiteHigh!)).toBeLessThan(2.5);

  // White has the buffer's RMS (pink is normalised to match), and 100% volume stays capped.
  const rms = (await level(page)).rms;
  expect(rms).toBeGreaterThan(0.025); // 50% volume is gain 0.1, noise RMS 0.3
  expect(rms).toBeLessThan(0.035);
  await page.getByRole('slider', { name: 'Volume' }).press('End');
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.1);
  expect((await level(page)).peak).toBeLessThan(0.5);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);

  await page.reload();
  await expect(page.getByRole('radio', { name: 'Noise' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'White' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('signal picker switches sources while playing and keeps the tone settings', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);

  await page.getByRole('radio', { name: 'Noise' }).click();
  await expect(page.getByRole('radio', { name: 'Noise' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: 'Sweep' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);
  await page.getByRole('radio', { name: 'Hz', exact: true }).click();
  await expect(readout(page)).toHaveText('440.00 Hz');
  await expect(page.getByRole('radio', { name: 'Sine', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);
});

test('leaving the tab silences a sweep and noise', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seedTone(page, { signal: 'sweep', sweep: { from: 200, to: 2000, seconds: 30, loop: true } });
  await boot(page);
  for (const signal of ['Sweep', 'Noise']) {
    await page.getByRole('radio', { name: signal }).click();
    await page.getByRole('button', { name: 'Play' }).click();
    await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.02);
    await page.getByRole('tab', { name: 'Tuner' }).click();
    await expect(page.getByRole('tab', { name: 'Tuner' })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);
    await page.getByRole('tab', { name: 'Analyzer' }).click();
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Tone generator' }).click();
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    // The new Tone mount has a fresh bus, so tap it again.
    await page.evaluate(() => {
      const w = window as unknown as Win;
      const bus = w.__pocketAudio.getActiveTabScope()!.output();
      const analyser = bus.context.createAnalyser();
      analyser.fftSize = 16384;
      bus.connect(analyser);
      w.__probe = analyser;
    });
  }
  expect(errors).toEqual([]);
});
