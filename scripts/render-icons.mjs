// Renders public/icon.svg to the PNG sizes the manifest and iOS need.
// Usage: npm run icons   (set PW_CHROMIUM_PATH to use a pre-installed Chromium)
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
const targets = [
  ['public/icon-192.png', 192],
  ['public/icon-512.png', 512],
  ['public/apple-touch-icon.png', 180],
];

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || undefined });
const page = await browser.newPage();
for (const [path, size] of targets) {
  await page.setViewportSize({ width: size, height: size });
  // iOS applies its own corner mask, so the PNGs are rendered full-bleed (no transparent corners).
  await page.setContent(
    `<style>html,body{margin:0;background:#0b0d10}svg{display:block;width:${size}px;height:${size}px}</style>${svg.replace('rx="112"', 'rx="0"')}`,
  );
  await page.screenshot({ path, omitBackground: false });
  console.log(`wrote ${path}`);
}
await browser.close();
