import { expect, test, type Page } from '@playwright/test';

/** Subset of src/e2e-hook.ts used here (kept separate so this file doesn't compile app sources). */
interface Hook {
  getActiveTabScope(): { output(): GainNode } | null;
  getAudioContext(): AudioContext;
  audioState(): string;
  micUsers(): number;
  wakeLock(): { holders: number; active: boolean };
}
type Win = Window & { __pocketAudio: Hook; __streams: MediaStream[]; __probe: AnalyserNode };

// What Chromium can simulate of #34: a suspended AudioContext (as after a call, Siri or screen lock),
// and mic tracks that are muted or end (another app took the mic, the device was unplugged).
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

async function boot(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
}

const audioState = (page: Page) => page.evaluate(() => (window as unknown as Win).__pocketAudio.audioState());
const micUsers = (page: Page) => page.evaluate(() => (window as unknown as Win).__pocketAudio.micUsers());
const wakeHolders = (page: Page) => page.evaluate(() => (window as unknown as Win).__pocketAudio.wakeLock().holders);

/** Suspend the shared context, like iOS does for a call. With `stuck`, it can't resume until `unstick()`. */
const interrupt = (page: Page, stuck = false) =>
  page.evaluate(async (stuck) => {
    const ctx = (window as unknown as Win).__pocketAudio.getAudioContext();
    if (stuck) (ctx as unknown as { resume(): Promise<void> }).resume = () => new Promise(() => {});
    await ctx.suspend();
  }, stuck);
const unstick = (page: Page) =>
  page.evaluate(() => void delete ((window as unknown as Win).__pocketAudio.getAudioContext() as { resume?: unknown }).resume);

/** Act on the app's mic tracks as the system would. */
const micTracks = (page: Page, action: 'mute' | 'unmute' | 'end' | 'end-silently') =>
  page.evaluate((action) => {
    for (const track of (window as unknown as Win).__streams.flatMap((s) => s.getAudioTracks())) {
      if (action === 'mute' || action === 'unmute') {
        Object.defineProperty(track, 'muted', { value: action === 'mute', configurable: true });
        track.dispatchEvent(new Event(action));
      } else {
        track.stop(); // stop() alone fires no event, so…
        if (action === 'end') track.dispatchEvent(new Event('ended'));
        else navigator.mediaDevices.dispatchEvent(new Event('devicechange')); // …only a route change reveals it
      }
    }
  }, action);

test('the metronome stops on an interruption and says why', async ({ page }) => {
  await boot(page, '#metronome');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(() => wakeHolders(page)).toBe(1);

  await interrupt(page);
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(/Stopped because audio was interrupted/);
  await expect(page.locator('.beat-dot.on')).toHaveCount(0);
  expect(await wakeHolders(page)).toBe(0);
  // The context resumes by itself, but the click doesn't come back on its own.
  await expect.poll(() => audioState(page)).toBe('running');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('');
});

test('the tone stops on an interruption and stays silent', async ({ page }) => {
  await boot(page, '#tone');
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const bus = w.__pocketAudio.getActiveTabScope()!.output();
    w.__probe = bus.context.createAnalyser();
    bus.connect(w.__probe);
  });
  const rms = () =>
    page.evaluate(() => {
      const a = (window as unknown as Win).__probe;
      const buf = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(buf);
      return Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
    });

  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(rms).toBeGreaterThan(0.01);

  await interrupt(page);
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(/Tap Play to play again/);
  await expect.poll(() => audioState(page)).toBe('running');
  await expect.poll(rms).toBeLessThan(1e-4);
});

test('the tuner pauses while audio is interrupted and carries on after one tap', async ({ page }) => {
  await boot(page, '#tuner');
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText(/^[A-G]♯?\d$/, { timeout: 10_000 });

  await interrupt(page, true);
  await expect(page.getByRole('status')).toHaveText(/Paused while audio is interrupted/);
  await expect(page.getByTestId('tuner-note')).toHaveText('No reading'); // no frozen reading
  await expect(page.locator('.tuner-freq')).toHaveText('Paused');
  expect(await wakeHolders(page)).toBe(1); // still running, so the screen stays on

  await unstick(page);
  await page.getByRole('button', { name: 'Tap to resume the tuner' }).click();
  await expect.poll(() => audioState(page)).toBe('running');
  await expect(page.getByTestId('tuner-note')).toHaveText(/^[A-G]♯?\d$/, { timeout: 10_000 });
  await expect(page.getByRole('status')).toHaveText('');
});

test('the tuner pauses while the system mutes the mic and resumes on unmute', async ({ page }) => {
  await boot(page, '#tuner');
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect(page.getByTestId('tuner-note')).toHaveText(/^[A-G]♯?\d$/, { timeout: 10_000 });

  await micTracks(page, 'mute');
  await expect(page.getByRole('status')).toHaveText(/the system is using the microphone/);
  await expect(page.getByTestId('tuner-note')).toHaveText('No reading');

  await micTracks(page, 'unmute');
  await expect(page.getByRole('status')).toHaveText('');
  await expect(page.getByTestId('tuner-note')).toHaveText(/^[A-G]♯?\d$/, { timeout: 10_000 });
  expect(await micUsers(page)).toBe(1);
});

test('the analyzer drops to stopped when the mic track ends, and Start reopens it', async ({ page }) => {
  await boot(page, '#analyzer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('dominant-hz')).toHaveText(/^\d+\.\d Hz$/, { timeout: 10_000 });

  await micTracks(page, 'end');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('The microphone stopped.');
  await expect(page.getByTestId('dominant-hz')).toHaveText('—');
  expect(await micUsers(page)).toBe(0);
  expect(await wakeHolders(page)).toBe(0);

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(page.getByTestId('dominant-hz')).toHaveText(/^\d+\.\d Hz$/, { timeout: 10_000 });
  expect(await micUsers(page)).toBe(1);
});

test('a route change that ended the mic track is noticed', async ({ page }) => {
  await boot(page, '#analyzer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect.poll(() => micUsers(page)).toBe(1);

  await micTracks(page, 'end-silently');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('The microphone stopped.');
  expect(await micUsers(page)).toBe(0);
});

test('the analyzer blanks instead of freezing while audio is interrupted', async ({ page }) => {
  await boot(page, '#analyzer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('dominant-hz')).toHaveText(/^\d+\.\d Hz$/, { timeout: 10_000 });

  await interrupt(page, true);
  await expect(page.getByRole('status')).toHaveText(/Paused while audio is interrupted/);
  await expect(page.getByTestId('dominant-hz')).toHaveText('—');
  await expect(page.getByRole('button', { name: 'Tap to enable audio' })).toBeVisible();

  await unstick(page);
  await page.getByRole('button', { name: 'Tap to enable audio' }).click();
  await expect(page.getByTestId('dominant-hz')).toHaveText(/^\d+\.\d Hz$/, { timeout: 10_000 });
});
