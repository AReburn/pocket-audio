import { expect, test, type Page } from '@playwright/test';

// #35: layout, labels and reduced motion. The project viewport is Safari's on an iPhone 14 (390 × 664).

/** How far the tab panel scrolls, in px (0 = everything fits). */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const p = document.querySelector('.panel')!;
    return { y: p.scrollHeight - p.clientHeight, x: p.scrollWidth - p.clientWidth };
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
    await setup?.(page);
    expect(await overflow(page)).toEqual({ x: 0, y: 0 });
  });

  test(`${name} doesn't overflow sideways with 130% text`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector('.tabbar');
    // 1rem is 17px (the iOS body size); 130% of it, as with a larger Dynamic Type setting.
    await page.addStyleTag({ content: 'html { font-size: 22.1px !important; }' });
    await setup?.(page);
    expect((await overflow(page)).x).toBe(0);
  });

  test(`every control on ${name} has an accessible name`, async ({ page }) => {
    await page.goto(`/${hash}`);
    await page.waitForSelector('.tabbar');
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
