import { expect, test, type Page } from '@playwright/test';

// #63 accent marked by shape, green only for the sounding beat; #67 grouped beats in 6/8 and 7/8.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __POCKET_AUDIO_E2E__: boolean }).__POCKET_AUDIO_E2E__ = true;
  });
  await page.goto('/#metronome');
  await page.waitForSelector('.beats');
});

const overflow = (page: Page) =>
  page.evaluate(() => {
    const els = [document.querySelector('.panel')!, document.querySelector('.screen-body')!];
    return {
      y: Math.max(...els.map((e) => e.scrollHeight - e.clientHeight)),
      x: Math.max(...els.map((e) => e.scrollWidth - e.clientWidth)),
    };
  });

/** Border colours of every dot, to tell the play colour from the accent shape. */
const dotColors = (page: Page) =>
  page.locator('.beat-dot').evaluateAll((els) => els.map((e) => getComputedStyle(e).borderTopColor + '|' + getComputedStyle(e).backgroundColor));

test('stopped: the accent is a shape and no dot is green (#63)', async ({ page }) => {
  const green = await page.evaluate(() => {
    const d = document.createElement('i');
    d.style.color = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    document.body.append(d);
    const c = getComputedStyle(d).color;
    d.remove();
    return c;
  });
  const first = page.locator('.beat-dot').first();
  await expect(first).toHaveClass(/accent/);
  expect(await first.evaluate((e) => parseFloat(getComputedStyle(e).borderTopWidth))).toBeGreaterThan(
    await page.locator('.beat-dot').nth(1).evaluate((e) => parseFloat(getComputedStyle(e).borderTopWidth)),
  );
  for (const c of await dotColors(page)) expect(c).not.toContain(green);
  // With the accent off, the first dot looks like the others.
  await page.getByRole('switch', { name: 'Accent first beat' }).click();
  await expect(page.locator('.beat-dot.accent')).toHaveCount(0);
});

test('running: only the sounding dot is green', async ({ page }) => {
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.beat-dot.on')).toHaveCount(1);
  const greens = await page.locator('.beat-dot').evaluateAll((els) => {
    const probe = document.createElement('i');
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    document.body.append(probe);
    const green = getComputedStyle(probe).color;
    probe.remove();
    return els.filter((e) => getComputedStyle(e).backgroundColor === green).length;
  });
  expect(greens).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Stop' }).click();
});

for (const [sig, count, groups, starts] of [
  ['6/8', 6, 2, [3]],
  ['7/8', 7, 3, [2, 4]],
] as const) {
  test(`${sig} shows grouped dots, group accents and no Subdivisions`, async ({ page }) => {
    await page.getByRole('radio', { name: sig }).click();
    await expect(page.locator('.beat-dot')).toHaveCount(count);
    await expect(page.locator('.beat-hit.group-start')).toHaveCount(groups - 1);
    await expect(page.locator('.beat-dot.group')).toHaveCount(groups - 1);
    for (const i of starts) await expect(page.locator('.beat-hit').nth(i)).toHaveClass(/group-start/);
    await expect(page.getByRole('radiogroup', { name: 'Subdivisions' })).toHaveCount(0);
    expect(await overflow(page)).toEqual({ x: 0, y: 0 });
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('.beat-dot.on')).toHaveCount(1);
    expect(await overflow(page)).toEqual({ x: 0, y: 0 });
    await page.getByRole('button', { name: 'Stop' }).click();
  });
}

test('2/4 to 5/4 keep plain dots', async ({ page }) => {
  for (const sig of ['2/4', '3/4', '4/4', '5/4']) {
    await page.getByRole('radio', { name: sig }).click();
    await expect(page.locator('.beat-dot.group')).toHaveCount(0);
    await expect(page.locator('.beat-hit.group-start')).toHaveCount(0);
    await expect(page.getByRole('radiogroup', { name: 'Subdivisions' })).toHaveCount(1);
    expect(await overflow(page)).toEqual({ x: 0, y: 0 });
  }
});

test('7/8 plays a softer group accent on beats 3 and 5', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { __f: number[] };
    w.__f = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, when?: number) {
      w.__f.push(this.frequency.value);
      return start.call(this, when);
    };
  });
  await page.getByRole('radio', { name: '7/8' }).click();
  await page.getByRole('slider', { name: 'Tempo' }).focus();
  await page.keyboard.press('End'); // fastest tempo
  await page.getByRole('button', { name: 'Start' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __f: number[] }).__f.length), { timeout: 8_000 }).toBeGreaterThanOrEqual(7);
  await page.getByRole('button', { name: 'Stop' }).click();
  const f = await page.evaluate(() => (window as unknown as { __f: number[] }).__f);
  expect(f.slice(0, 7)).toEqual([1760, 1175, 1397, 1175, 1397, 1175, 1175]);
});
