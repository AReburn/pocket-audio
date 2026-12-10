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

test('note entry: note, octave and cents keep the frequency and note readouts in sync', async ({ page }) => {
  await boot(page);
  const note = page.getByTestId('tone-note');
  await expect(note).toHaveText('A4 +0¢');

  await page.getByRole('radio', { name: 'Note', exact: true }).click();
  await expect(readout(page)).toHaveText('440.00 Hz');
  await expect(note).toHaveText('A4 +0¢');
  await expect(page.getByRole('radio', { name: 'A', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('spinbutton', { name: 'Octave' })).toHaveAttribute('aria-valuenow', '4');
  await expect(page.getByRole('textbox', { name: 'Frequency (Hz)' })).toBeHidden();

  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(437);

  await page.getByRole('radio', { name: 'C', exact: true }).click();
  await expect(readout(page)).toHaveText('261.63 Hz');
  await expect(note).toHaveText('C4 +0¢');
  await expect.poll(() => dominantHz(page)).toBeLessThan(264);
  expect(await dominantHz(page)).toBeGreaterThan(259);

  await page.getByRole('button', { name: 'Increase Octave' }).click();
  await expect(readout(page)).toHaveText('523.25 Hz');
  await expect(note).toHaveText('C5 +0¢');

  await page.getByRole('spinbutton', { name: 'Fine tune' }).press('PageUp');
  await expect(note).toHaveText('C5 +10¢');
  await expect(readout(page)).toHaveText('526.28 Hz');

  // Back to Hz entry: the same frequency, now editable as a number.
  await page.getByRole('radio', { name: 'Hz', exact: true }).click();
  await expect(readout(page)).toHaveText('526.28 Hz');
  await expect(note).toHaveText('C5 +10¢');
  await expect(page.getByRole('textbox', { name: 'Frequency (Hz)' })).toHaveValue('526.28');
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(523);
  expect(await dominantHz(page)).toBeLessThan(530);
});

test('note entry uses the shared A4 reference', async ({ page }) => {
  await page.addInitScript(() => {
    const settings = { a4: 442, tone: { entry: 'note', note: 69, cents: 0 } };
    localStorage.setItem('pocket-audio:settings', JSON.stringify({ version: 1, settings }));
  });
  await boot(page);
  await expect(readout(page)).toHaveText('442.00 Hz');
  await expect(page.getByTestId('tone-note')).toHaveText('A4 +0¢');
  await expect(page.getByText('A4 = 442 Hz')).toBeVisible();
});

test('drone: G3 root with optional fifth and octave, retunes while playing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  const note = page.getByTestId('tone-note');
  const fifth = page.getByRole('button', { name: '+ Fifth' });
  const octave = page.getByRole('button', { name: '+ Octave' });

  await page.getByRole('radio', { name: 'Drone' }).click();
  await expect(readout(page)).toHaveText('196.00 Hz');
  await expect(note).toHaveText('G3 + D4');
  await expect(fifth).toHaveAttribute('aria-pressed', 'true');
  await expect(octave).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('radio', { name: 'Warm' })).toHaveAttribute('aria-checked', 'true');

  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(193);
  expect(await dominantHz(page)).toBeLessThan(199);

  await fifth.click();
  await octave.click();
  await expect(fifth).toHaveAttribute('aria-pressed', 'false');
  await expect(octave).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toHaveText('G3 + G4');

  // Retune the root while it plays: same graph, new pitch.
  await page.getByRole('radio', { name: 'A', exact: true }).click();
  await expect(readout(page)).toHaveText('220.00 Hz');
  await expect(note).toHaveText('A3 + A4');
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(217);
  expect(await dominantHz(page)).toBeLessThan(223);
  await page.getByRole('button', { name: 'Decrease Octave' }).click();
  await expect(note).toHaveText('A2 + A3');
  await expect(readout(page)).toHaveText('110.00 Hz');

  await page.getByRole('radio', { name: 'Sine', exact: true }).click();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);

  // Drone off: back to the single tone (set by Hz), still playing.
  await page.getByRole('radio', { name: 'Hz', exact: true }).click();
  await expect(readout(page)).toHaveText('440.00 Hz');
  await expect.poll(() => dominantHz(page)).toBeGreaterThan(437);
  expect(await dominantHz(page)).toBeLessThan(443);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);

  // Drone settings persist.
  await page.reload();
  await page.getByRole('radio', { name: 'Drone' }).click();
  await expect(note).toHaveText('A2 + A3');
  await expect(page.getByRole('radio', { name: 'Sine', exact: true })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('leaving the tab while playing silences it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await page.getByRole('radio', { name: 'Drone' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(async () => (await level(page)).rms).toBeGreaterThan(0.03);

  await page.getByRole('tab', { name: 'Tuner' }).click();
  await expect(page.getByRole('tab', { name: 'Tuner' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await level(page)).rms).toBeLessThan(1e-4);

  // Coming back starts stopped.
  await page.getByRole('tab', { name: 'Analyzer' }).click();
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Tone generator' }).click();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(errors).toEqual([]);
});
