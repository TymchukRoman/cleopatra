#!/usr/bin/env node
/**
 * Screenshots every view, in both themes, at the target size.
 *
 * The visual pass keeps finding bugs no test does — misaligned stat cards, a
 * badge with no chip, a sparkline that read as a divider — and doing it by hand
 * through a browser extension is slow and unrepeatable. This drives the same
 * Playwright the axe suite uses.
 *
 * Usage: node scripts/shoot.mjs <port> [outDir] [view ...]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const port = Number(process.argv[2] ?? 8801);
const outDir = process.argv[3] ?? join('.shots');
const only = process.argv.slice(4);

const VIEWS = only.length > 0 ? only : [
  'home', 'chat', 'approvals', 'projects', 'repos', 'tools',
  'tasks', 'jobs', 'memory', 'links', 'logs', 'settings',
];

mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

await page.goto(`http://127.0.0.1:${port}/#/home`);
await page.locator('input[type="password"]').fill('preview-password');
await page.locator('input[type="password"]').press('Enter');
await page.waitForSelector('.clp-sidenav', { timeout: 15_000 });

for (const theme of ['light', 'dark']) {
  await page.evaluate((t) => {
    localStorage.setItem('cleo.theme', t);
    document.documentElement.setAttribute('data-theme', t);
  }, theme);

  for (const view of VIEWS) {
    await page.goto(`http://127.0.0.1:${port}/#/${view}`);
    // Long enough for the data to arrive; screenshotting a skeleton reviews the
    // loading state and calls it the page.
    await page.waitForTimeout(700);
    const path = join(outDir, `${view}-${theme}.png`);
    await page.screenshot({ path, scale: 'css' });
    console.log(path);
  }
}

await browser.close();
process.exit(0);
