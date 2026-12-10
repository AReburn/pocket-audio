import { expect, test, type Page } from '@playwright/test';

// Metronome stretch features: subdivisions (#14), practice trainers (#15) and presets (#16).

const errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
  });
  await page.goto('/#metronome');
  await page.waitForFunction(() => !!(window as unknown as { __pocketAudio?: unknown }).__pocketAudio);
});

test.afterEach(() => expect(errors).toEqual([]));

interface Click {
  /** Oscillator pitch: accent 1760, beat 1175, subdivision 880 Hz. */
  f: number;
  /** AudioContext time the click was scheduled for. */
  t: number;
}
type ClickWin = Window & { __clicks: Click[] };

/** Record the pitch and start time of every click oscillator the page creates from now on. */
const recordClicks = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as ClickWin;
    w.__clicks = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, when?: number) {
      w.__clicks.push({ f: this.frequency.value, t: when ?? 0 });
      return start.call(this, when);
    };
  });

const clicks = (page: Page) => page.evaluate(() => (window as unknown as ClickWin).__clicks);

test('subdivisions play quieter clicks between the beats, and persist', async ({ page }) => {
  const group = page.getByRole('radiogroup', { name: 'Subdivisions' });
  await expect(group.getByRole('radio')).toHaveCount(4);
  await expect(page.getByRole('radio', { name: '1 per beat' })).toHaveAttribute('aria-checked', 'true');

  await recordClicks(page);
  await page.getByRole('radio', { name: '3 per beat, triplets' }).click();
  await expect(page.getByRole('radio', { name: '3 per beat, triplets' })).toHaveAttribute('aria-checked', 'true');
  // 4/4 at 100 BPM, 3 per beat: 5 ticks per second.
  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(async () => (await clicks(page)).length, { timeout: 8_000 }).toBeGreaterThanOrEqual(10);
  await page.getByRole('button', { name: 'Stop' }).click();

  const c = await clicks(page);
  const subs = c.filter((x) => x.f === 880).length;
  const accents = c.filter((x) => x.f === 1760).length;
  const beats = c.filter((x) => x.f === 1175).length;
  expect(subs).toBeGreaterThanOrEqual(beats + accents); // two subdivisions after every beat
  expect(c.map((x) => x.f).slice(0, 7)).toEqual([1760, 880, 880, 1175, 880, 880, 1175]); // accent on beat 1 only
  // Evenly spaced thirds of a beat (0.6 s at 100 BPM).
  for (let i = 1; i < 7; i++) expect(c[i]!.t - c[i - 1]!.t).toBeCloseTo(0.2, 2);

  await page.reload();
  await expect(page.getByRole('radio', { name: '3 per beat, triplets' })).toHaveAttribute('aria-checked', 'true');
  // The beat indicator still shows one dot per beat, not per tick.
  await expect(page.locator('.beat-dot')).toHaveCount(4);
});
