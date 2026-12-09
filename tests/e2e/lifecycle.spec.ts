import { expect, test, type Page } from '@playwright/test';

/** Mirrors src/e2e-hook.ts (kept separate so this file doesn't compile app sources). */
interface Scope {
  id: string;
  active: boolean;
  onLeave(fn: () => void): () => void;
  output(): GainNode;
  openMic(): Promise<{ source: MediaStreamAudioSourceNode; stream: MediaStream; stop(): void }>;
}
interface Hook {
  getActiveTabScope(): Scope | null;
  getAudioContext(): AudioContext;
  resumeAudio(): Promise<AudioContext>;
  audioState(): string;
  micUsers(): number;
}
type Win = Window & {
  __pocketAudio: Hook;
  __streams: MediaStream[];
  __probe: { analyser: AnalyserNode; left: string[] };
};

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

async function boot(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
}

/** RMS of what the probe analyser currently hears on the tab's output bus. */
const probeLevel = (page: Page) =>
  page.evaluate(() => {
    const { analyser } = (window as unknown as Win).__probe;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    return Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
  });

test('first tap unlocks the shared AudioContext', async ({ page }) => {
  await boot(page, '#metronome');
  expect(await page.evaluate(() => (window as unknown as Win).__pocketAudio.audioState())).toBe('idle');
  await page.getByRole('tabpanel').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__pocketAudio.audioState())).toBe('running');
});

test('leaving a tab silences its output, releases the mic and runs its cleanups', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page, '#tuner');
  await page.getByRole('tabpanel').click(); // user gesture: unlock audio

  // Act as the Tuner tab would: play through the tab's bus and hold the mic.
  await page.evaluate(async () => {
    const w = window as unknown as Win;
    const scope = w.__pocketAudio.getActiveTabScope()!;
    const ctx = await w.__pocketAudio.resumeAudio();
    const osc = ctx.createOscillator();
    osc.connect(scope.output());
    osc.start();
    const analyser = ctx.createAnalyser();
    scope.output().connect(analyser);
    const left: string[] = [];
    scope.onLeave(() => left.push(scope.id));
    await scope.openMic();
    w.__probe = { analyser, left };
  });

  expect(await page.evaluate(() => (window as unknown as Win).__pocketAudio.getActiveTabScope()?.id)).toBe('tuner');
  expect(await page.evaluate(() => (window as unknown as Win).__pocketAudio.micUsers())).toBe(1);
  expect(await page.evaluate(() => (window as unknown as Win).__streams.flatMap((s) => s.getTracks()).map((t) => t.readyState))).toEqual(['live']);
  await expect.poll(() => probeLevel(page)).toBeGreaterThan(0.3);

  await page.getByRole('tab', { name: 'Metronome' }).click();
  await expect(page.getByRole('tab', { name: 'Metronome' })).toHaveAttribute('aria-selected', 'true');

  const after = await page.evaluate(() => {
    const w = window as unknown as Win;
    return {
      active: w.__pocketAudio.getActiveTabScope()?.id,
      micUsers: w.__pocketAudio.micUsers(),
      tracks: w.__streams.flatMap((s) => s.getTracks()).map((t) => t.readyState),
      left: w.__probe.left,
    };
  });
  expect(after).toEqual({ active: 'metronome', micUsers: 0, tracks: ['ended'], left: ['tuner'] });
  await expect.poll(() => probeLevel(page)).toBeLessThan(1e-4);
  expect(errors).toEqual([]);
});

test('navigating by hash also ends the previous tab', async ({ page }) => {
  await boot(page, '#tone');
  await page.evaluate(() => {
    const w = window as unknown as Win;
    const scope = w.__pocketAudio.getActiveTabScope()!;
    w.__probe = { analyser: null as unknown as AnalyserNode, left: [] };
    scope.onLeave(() => w.__probe.left.push(scope.id));
  });
  await page.evaluate(() => (location.hash = '#analyzer'));
  await expect(page.getByRole('tab', { name: 'Analyzer' })).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => (window as unknown as Win).__probe.left)).toEqual(['tone']);
  expect(await page.evaluate(() => (window as unknown as Win).__pocketAudio.getActiveTabScope()?.id)).toBe('analyzer');
});
