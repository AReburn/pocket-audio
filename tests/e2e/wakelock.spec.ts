import { expect, test, type Page } from '@playwright/test';

/** Subset of src/e2e-hook.ts used here (kept separate so this file doesn't compile app sources). */
interface Hook {
  wakeLock(): { holders: number; active: boolean };
}
type Win = Window & {
  __pocketAudio: Hook;
  /** 'request' / 'release' in order, from the fake below. */
  __wakeLog: string[];
  __wakeSentinel: { release(): Promise<void> } | null;
};

// Headless Chromium's real wake lock depends on the platform, so a recording fake stands in for it.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
    const w = window as unknown as Win;
    w.__wakeLog = [];
    w.__wakeSentinel = null;
    const wakeLock = {
      async request(type: string) {
        const s = new EventTarget() as EventTarget & { type: string; released: boolean; release(): Promise<void> };
        s.type = type;
        s.released = false;
        s.release = async () => {
          if (s.released) return;
          s.released = true;
          w.__wakeLog.push('release');
          s.dispatchEvent(new Event('release'));
        };
        w.__wakeLog.push('request');
        w.__wakeSentinel = s;
        return s;
      },
    };
    Object.defineProperty(navigator, 'wakeLock', { value: wakeLock, configurable: true });
  });
});

async function boot(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await page.waitForFunction(() => !!(window as unknown as Win).__pocketAudio);
}

const wake = (page: Page) => page.evaluate(() => (window as unknown as Win).__pocketAudio.wakeLock());
const log = (page: Page) => page.evaluate(() => (window as unknown as Win).__wakeLog);

test('the metronome keeps the screen awake while running, and releases it on stop', async ({ page }) => {
  await boot(page, '#metronome');
  expect(await wake(page)).toEqual({ holders: 0, active: false });

  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: true });
  expect(await log(page)).toEqual(['request']);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 0, active: false });
  expect(await log(page)).toEqual(['request', 'release']);
});

test('the lock is re-acquired when the app returns to the foreground', async ({ page }) => {
  await boot(page, '#tone');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: true });

  // The system drops the lock while the page is hidden; coming back requests it again.
  await page.evaluate(() => (window as unknown as Win).__wakeSentinel!.release());
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: false });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: true });
  expect(await log(page)).toEqual(['request', 'release', 'request']);
});

test('leaving a tab releases the lock', async ({ page }) => {
  await boot(page, '#analyzer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: true });

  await page.getByRole('tab', { name: 'Metronome' }).click();
  await expect(page.getByRole('tab', { name: 'Metronome' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => wake(page)).toEqual({ holders: 0, active: false });
  expect(await log(page)).toEqual(['request', 'release']);
});

test('the tuner holds the lock while listening', async ({ page }) => {
  await boot(page, '#tuner');
  await page.getByRole('button', { name: 'Start tuner' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: true });
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 0, active: false });
});

test('no errors when the Wake Lock API is missing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
  });
  await boot(page, '#metronome');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 1, active: false });
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => wake(page)).toEqual({ holders: 0, active: false });
  expect(errors).toEqual([]);
});
