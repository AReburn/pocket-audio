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

/** Store metronome settings (merged over the defaults) and reload, so a test can start from a known setup. */
async function seed(page: Page, metronome: Record<string, unknown>) {
  await page.evaluate((m) => {
    localStorage.setItem('pocket-audio:settings', JSON.stringify({ version: 1, settings: { metronome: m } }));
  }, metronome);
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as { __pocketAudio?: unknown }).__pocketAudio);
}

/** Wait until `n` clicks have been scheduled, then stop. */
async function collect(page: Page, n: number): Promise<Click[]> {
  await recordClicks(page);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(async () => (await clicks(page)).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(n);
  const c = await clicks(page);
  await page.getByRole('button', { name: 'Stop' }).click();
  return c;
}

const diffs = (c: Click[]) => c.slice(1).map((x, i) => x.t - c[i]!.t);

test('tapping a beat mutes it: no click, but the indicator still counts it', async ({ page }) => {
  await seed(page, { bpm: 300 }); // 4/4: a beat every 0.2 s
  const beat = (n: number) => page.getByRole('button', { name: `Mute beat ${n}` });
  await expect(page.locator('.beat-hit')).toHaveCount(4);
  await expect(beat(2)).toHaveAttribute('aria-pressed', 'false');
  await beat(2).click();
  await beat(4).click();
  await expect(beat(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.beat-dot.muted')).toHaveCount(2);

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.beat-dot.on.silent')).toHaveCount(1, { timeout: 5_000 }); // a muted beat still lights
  await page.getByRole('button', { name: 'Stop' }).click();

  const all = await collect(page, 7);
  const c = all.slice(all.findIndex((x) => x.f === 1760)); // from the first bar line
  expect(c.slice(0, 6).map((x) => x.f)).toEqual([1760, 1175, 1760, 1175, 1760, 1175]); // beats 1 and 3 only
  diffs(c.slice(0, 6)).forEach((d) => expect(d).toBeCloseTo(0.4, 2));

  // Unmuting restores the click, live; the choice survives a reload.
  await page.getByRole('button', { name: 'Start' }).click();
  await beat(2).click();
  await expect(beat(2)).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.reload();
  await expect(beat(2)).toHaveAttribute('aria-pressed', 'false');
  await expect(beat(4)).toHaveAttribute('aria-pressed', 'true');
});

test('the More section opens and closes, and the trainers persist', async ({ page }) => {
  const more = page.getByRole('button', { name: /^More/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('switch', { name: 'Gap trainer' })).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');

  const gap = page.getByRole('switch', { name: 'Gap trainer' });
  await expect(gap).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('spinbutton', { name: 'Play bars' })).toHaveCount(0);
  await gap.click();
  await expect(page.getByRole('spinbutton', { name: 'Play bars' })).toHaveAttribute('aria-valuenow', '2');
  await page.getByRole('button', { name: 'Increase Play bars' }).click();
  await page.getByRole('button', { name: 'Increase Mute bars' }).click();
  await expect(page.getByText('Plays 3 bars, then 2 bars of silence.')).toBeVisible();

  const speed = page.getByRole('switch', { name: 'Speed trainer' });
  await speed.click();
  await expect(page.getByRole('spinbutton', { name: 'Add BPM' })).toHaveAttribute('aria-valuenow', '5');
  await expect(page.getByRole('spinbutton', { name: 'Every bars' })).toHaveAttribute('aria-valuenow', '4');
  await expect(page.getByRole('spinbutton', { name: 'Up to BPM' })).toHaveAttribute('aria-valuenow', '160');
  await expect(page.getByText('Starts at 100 BPM, adds 5 every 4 bars, stops at 160.')).toBeVisible();

  await expect(more).toContainText('gap + speed'); // visible even when the section is closed
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(more).toContainText('gap + speed');

  await page.reload();
  await page.getByRole('button', { name: /^More/ }).click();
  await expect(page.getByRole('switch', { name: 'Gap trainer' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('spinbutton', { name: 'Mute bars' })).toHaveAttribute('aria-valuenow', '2');
  await expect(page.getByRole('switch', { name: 'Speed trainer' })).toHaveAttribute('aria-checked', 'true');
});

test('gap trainer: plays N bars and mutes M bars', async ({ page }) => {
  await seed(page, { bpm: 300, beatsPerBar: 2 }); // 2/4 at 300 BPM: a bar every 0.4 s
  await page.getByRole('button', { name: /^More/ }).click();
  await page.getByRole('switch', { name: 'Gap trainer' }).click();
  await page.getByRole('button', { name: 'Decrease Play bars' }).click(); // play 1, mute 1

  const c = await collect(page, 9);
  // One bar of two clicks 0.2 s apart, one bar of silence: 0.2, 0.6, 0.2, 0.6, ...
  expect(c.slice(0, 8).map((x) => x.f)).toEqual([1760, 1175, 1760, 1175, 1760, 1175, 1760, 1175]);
  diffs(c.slice(0, 8)).forEach((d, i) => expect(d).toBeCloseTo(i % 2 === 0 ? 0.2 : 0.6, 2));
});

test('speed trainer: adds BPM every N bars up to the target, and shows the tempo it is at', async ({ page }) => {
  // 2/4 at 240 BPM, +30 every bar, up to 300: ticks 0.25, 0.25, 0.222, 0.222, then 0.2.
  await seed(page, { bpm: 240, beatsPerBar: 2, speed: { enabled: true, step: 30, bars: 1, target: 300 } });
  const c = await collect(page, 8);
  const d = diffs(c);
  [0.25, 0.25, 60 / 270, 60 / 270, 0.2, 0.2, 0.2].forEach((want, i) => expect(d[i]).toBeCloseTo(want, 2));

  // The set tempo is untouched; the label shows the tempo that is playing.
  await expect(page.getByRole('spinbutton', { name: 'Tempo' })).toHaveAttribute('aria-valuenow', '240');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.bpm-unit')).toContainText('now 300', { timeout: 5_000 });
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.bpm-unit')).toHaveText('BPM');
});
