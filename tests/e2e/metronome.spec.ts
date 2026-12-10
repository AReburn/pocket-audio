import { expect, test, type Page } from '@playwright/test';

/** The part of src/e2e-hook.ts these tests use. */
interface Hook {
  getActiveTabScope(): { id: string; output(): GainNode } | null;
  audioState(): string;
}
type Win = Window & { __pocketAudio: Hook; __probe: AnalyserNode };

const errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
  });
  await page.goto('/#metronome');
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
});

test.afterEach(() => expect(errors).toEqual([]));

/** Listen to the Metronome tab's output bus (what goes to the speakers). */
const attachProbe = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Win;
    const bus = w.__pocketAudio.getActiveTabScope()!.output();
    const analyser = bus.context.createAnalyser();
    analyser.fftSize = 32768; // ~0.7 s: always spans at least one click at ≥ 90 BPM
    bus.connect(analyser);
    w.__probe = analyser;
  });

/** Peak level the probe heard over its window. */
const peak = (page: Page) =>
  page.evaluate(() => {
    const a = (window as unknown as Win).__probe;
    const buf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(buf);
    return buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  });

/** Beats shown by the indicator since Start (0 when stopped). */
const shownBeats = async (page: Page) => Number(await page.locator('.beats').getAttribute('data-tick'));

const beatsDuring = async (page: Page, ms: number) => {
  const before = await shownBeats(page);
  await page.waitForTimeout(ms);
  return (await shownBeats(page)) - before;
};

const tempo = (page: Page) => page.getByRole('spinbutton', { name: 'Tempo' });

test('starts, follows a BPM change live, and stops', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Metronome' })).toBeAttached();
  await expect(tempo(page)).toHaveAttribute('aria-valuenow', '100');
  await expect(page.locator('.beat-dot')).toHaveCount(4);

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as Win).__pocketAudio.audioState())).toBe('running');
  await attachProbe(page);

  // Clicks reach the tab's output bus, and the coarse timer runs in a Worker.
  await expect.poll(() => peak(page), { timeout: 5_000 }).toBeGreaterThan(0.05);
  await expect.poll(() => page.workers().some((w) => /scheduler-worker/.test(w.url()))).toBe(true);
  await expect.poll(() => shownBeats(page)).toBeGreaterThan(2);
  await expect(page.locator('.beat-dot.on')).toHaveCount(1);

  // 100 BPM: about 3 beats in 2 s.
  expect(await beatsDuring(page, 2_000)).toBeLessThanOrEqual(5);

  // Jump to 300 BPM with the slider while playing: about 10 beats in 2 s.
  await page.getByRole('slider', { name: 'Tempo' }).focus();
  await page.keyboard.press('End');
  await expect(tempo(page)).toHaveAttribute('aria-valuenow', '300');
  await expect(tempo(page)).toHaveText('300');
  await page.waitForTimeout(300);
  const fast = await beatsDuring(page, 2_000);
  expect(fast).toBeGreaterThanOrEqual(7);
  expect(fast).toBeLessThanOrEqual(12);

  // The stepper works too.
  await page.getByRole('button', { name: 'Decrease Tempo' }).click();
  await expect(tempo(page)).toHaveAttribute('aria-valuenow', '299');

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect.poll(() => peak(page), { timeout: 5_000 }).toBeLessThan(1e-4);
  await expect.poll(() => page.workers().length).toBe(0);
  expect(await shownBeats(page)).toBe(0);
  await expect(page.locator('.beat-dot.on')).toHaveCount(0);

  // Settings persist across a reload.
  await page.reload();
  await expect(tempo(page)).toHaveAttribute('aria-valuenow', '299');
});

test('tap tempo sets the BPM', async ({ page }) => {
  const tapButton = page.getByRole('button', { name: 'Tap tempo' });
  for (let i = 0; i < 6; i++) {
    await tapButton.click();
    await page.waitForTimeout(300); // ~200 BPM, a little slower with click overhead
  }
  const bpm = Number(await tempo(page).getAttribute('aria-valuenow'));
  expect(bpm).toBeGreaterThanOrEqual(140);
  expect(bpm).toBeLessThanOrEqual(215);
  expect(Number.isInteger(bpm)).toBe(true);
});

test('time signature and accent persist', async ({ page }) => {
  await page.getByRole('radio', { name: '6/8' }).click();
  await expect(page.locator('.beat-dot')).toHaveCount(6);
  const accent = page.getByRole('switch', { name: 'Accent first beat' });
  await expect(accent).toHaveAttribute('aria-checked', 'true');
  await accent.click();
  await expect(accent).toHaveAttribute('aria-checked', 'false');

  await page.reload();
  await expect(page.getByRole('radio', { name: '6/8' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.beat-dot')).toHaveCount(6);
  await expect(page.getByRole('switch', { name: 'Accent first beat' })).toHaveAttribute('aria-checked', 'false');
});

test('leaving the tab stops the metronome', async ({ page }) => {
  await page.getByRole('button', { name: 'Start' }).click();
  await attachProbe(page);
  await expect.poll(() => peak(page), { timeout: 5_000 }).toBeGreaterThan(0.05);

  await page.getByRole('tab', { name: 'Tuner' }).click();
  await expect.poll(() => page.workers().length).toBe(0);
  await expect.poll(() => peak(page), { timeout: 5_000 }).toBeLessThan(1e-4);

  await page.getByRole('tab', { name: 'Metronome' }).click();
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
});
