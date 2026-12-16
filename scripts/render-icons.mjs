// Renders public/icon.svg to the PNG sizes the manifest and iOS need.
// Usage: npm run icons   (set PW_CHROMIUM_PATH to use a pre-installed Chromium)
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
// [path, size, scale of the mark]. The maskable icon shrinks the mark into the central 80% safe zone
// so Android's circle/squircle masks don't clip it; the others are full-bleed (iOS applies its own mask).
const targets = [
  ['public/icon-192.png', 192, 1],
  ['public/icon-512.png', 512, 1],
  ['public/icon-maskable-512.png', 512, 0.8],
  ['public/apple-touch-icon.png', 180, 1],
];

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
const page = await browser.newPage();
for (const [path, size, scale] of targets) {
  await page.setViewportSize({ width: size, height: size });
  const inner = Math.round(size * scale);
  await page.setContent(
    `<style>html,body{margin:0;height:100%;background:#0b0d10;display:flex;align-items:center;justify-content:center}` +
      `svg{display:block;width:${inner}px;height:${inner}px}</style>${svg}`,
  );
  await page.screenshot({ path, omitBackground: false });
  console.log(`wrote ${path}`);
}
await browser.close();
