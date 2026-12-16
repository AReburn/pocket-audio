import { expect, test, type Page } from '@playwright/test';

// #35: layout, labels and reduced motion. The project viewport is Safari's on an iPhone 14 (390 × 664).

/** How far the tab panel, or the screen body above the Start/Stop slot, scrolls in px (0 = everything fits). */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const els = [document.querySelector('.panel')!, document.querySelector('.screen-body')!];
    return {
      y: Math.max(...els.map((e) => e.scrollHeight - e.clientHeight)),
      x: Math.max(...els.map((e) => e.scrollWidth - e.clientWidth)),
    };
  });

const VIEWS: [string, string, ((page: Page) => Promise<void>)?][] = [
  ['metronome', '#metronome'],
  ['tuner', '#tuner'],
  ['tone (Hz)', '#tone'],
  ['tone (note)', '#tone', (p) => p.getByRole('radio', { name: 'Note', exact: true }).click()],
  ['tone (drone)', '#tone', (p) => p.getByRole('radio', { name: 'Drone' }).click()],
  ['analyzer', '#analyzer'],
  ['tuner (A4 open)', '#tuner', (p) => p.locator('.tuner-ref').click()],
];

for (const [name, hash, setup] of VIEWS) {
  test(`${name} fits on an iPhone 14 screen without scrolling`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
    await setup?.(page);
    expect(await overflow(page)).toEqual({ x: 0, y: 0 });
  });

  test(`${name} doesn't overflow sideways with 130% text`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
    // 1rem is 17px (the iOS body size); 130% of it, as with a larger Dynamic Type setting.
    await page.addStyleTag({ content: 'html { font-size: 22.1px !important; }' });
    await setup?.(page);
    expect((await overflow(page)).x).toBe(0);
  });

  test(`every control on ${name} has an accessible name`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
    await setup?.(page);
    const unnamed = await page.evaluate(() => {
      const controls = document.querySelectorAll<HTMLElement>(
        '.panel button, .panel select, .panel input, .panel [role="slider"], .panel [role="spinbutton"], .panel [role="switch"], .panel [role="radiogroup"], .panel canvas, .panel [role="meter"]',
      );
      const named = (el: HTMLElement) => {
        if (el.getAttribute('aria-label')?.trim()) return true;
        const by = el.getAttribute('aria-labelledby');
        if (by && document.getElementById(by)?.textContent?.trim()) return true;
        if ((el as HTMLInputElement).labels?.length) return true;
        return el.tagName === 'BUTTON' && !!el.textContent?.trim();
      };
      return [...controls].filter((el) => !named(el)).map((el) => el.outerHTML.slice(0, 80));
    });
    expect(unnamed).toEqual([]);
  });
}

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('values still update without decorative transitions', async ({ page }) => {
    await page.goto('/#metronome');
    await page.getByRole('button', { name: 'Start' }).click();
    const dot = page.locator('.beat-dot.on');
    await expect(dot).toHaveCount(1); // the beat still lights
    expect(await dot.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');

    await page.getByRole('tab', { name: 'Tuner' }).click();
    const hand = page.locator('.needle-hand');
    expect(await hand.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.001);
  });
});

// #68: the slider track runs the full content width, in line with the rows around it.
test('the metronome slider track lines up with the stepper row above it', async ({ page }) => {
  await page.goto('/#metronome');
  await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
  const track = await page.locator('.slider-track').first().boundingBox();
  const row = await page.locator('.stepper-row').first().boundingBox();
  expect(Math.abs(track!.x - row!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(track!.x + track!.width - (row!.x + row!.width))).toBeLessThanOrEqual(1);
});

// #62: one expander look, with the chevron down when closed and up when open.
test('the Metronome, Analyzer and Tuner expanders share one Disclosure', async ({ page }) => {
  const sizes: string[] = [];
  for (const [hash, name] of [['#metronome', /^More/], ['#analyzer', /^More/], ['#tuner', /^A4/]] as const) {
    await page.goto(`/${hash}`);
    await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
    const btn = page.getByRole('button', { name });
    await expect(btn).toHaveClass(/disclosure/);
    const chevron = btn.locator('svg.disclosure-chevron');
    await expect(chevron).toHaveCount(1);
    const box = (await chevron.boundingBox())!;
    sizes.push(`${box.width}x${box.height}`);
    const rotation = () => chevron.evaluate((el) => getComputedStyle(el).transform);
    expect(await rotation()).toBe('none');
    await btn.click();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(rotation).toBe('matrix(-1, 0, 0, -1, 0, 0)');
  }
  expect(new Set(sizes).size).toBe(1);
});

// #64: the primary Start/Stop sits in one slot above the tab bar on every tab and the tone generator.
const ACTIONS: [string, string, RegExp][] = [
  ['metronome', '#metronome', /^Start$/],
  ['tuner', '#tuner', /^Start tuner$/],
  ['analyzer', '#analyzer', /^Start$/],
  ['tone generator', '#tone', /^Play$/],
];

for (const viewport of [{ width: 390, height: 664 }, { width: 375, height: 667 }]) {
  test(`the main action is in the same slot on every tab (${viewport.width}x${viewport.height})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const slots: { name: string; bottom: number; left: number; right: number }[] = [];
    for (const [name, hash, label] of ACTIONS) {
      await page.goto(`/${hash}`);
      await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
      expect(await overflow(page), name).toEqual({ x: 0, y: 0 });
      const box = (await page.getByRole('button', { name: label }).boundingBox())!;
      slots.push({ name, bottom: box.y + box.height, left: box.x, right: box.x + box.width });
      const bar = (await page.locator('.tabbar').boundingBox())!;
      // Just above the tab bar, with the panel's padding between.
      expect(bar.y - (box.y + box.height), name).toBeLessThanOrEqual(16);
    }
    for (const s of slots) {
      expect(Math.abs(s.bottom - slots[0]!.bottom), s.name).toBeLessThanOrEqual(1);
      expect(Math.abs(s.right - slots[0]!.right), s.name).toBeLessThanOrEqual(1);
    }
    // Full width everywhere but the Metronome, which shares the row with Tap.
    for (const s of slots.filter((x) => x.name !== 'metronome')) {
      expect(Math.abs(s.left - slots[1]!.left), s.name).toBeLessThanOrEqual(1);
    }
  });
}

test('the Start/Stop slot keeps its place while running, and the Analyzer view bar is one row', async ({ page }) => {
  await page.goto('/#analyzer');
  await page.waitForSelector('.tabbar');
    await page.waitForSelector('.screen-body');
  const start = page.getByRole('button', { name: 'Start', exact: true });
  const before = (await start.boundingBox())!;
  const views = (await page.locator('.an-view').boundingBox())!;
  await start.click();
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible();
  const after = (await stop.boundingBox())!;
  expect(Math.abs(after.y + after.height - (before.y + before.height))).toBeLessThanOrEqual(1);
  const freeze = (await page.getByRole('button', { name: 'Freeze' }).boundingBox())!;
  expect(Math.abs(freeze.y - views.y)).toBeLessThanOrEqual(2); // Spectrum/Scope and Freeze share a row
  expect(await overflow(page)).toEqual({ x: 0, y: 0 });
  await page.getByRole('button', { name: 'Freeze' }).click();
  expect(await overflow(page)).toEqual({ x: 0, y: 0 });
});
