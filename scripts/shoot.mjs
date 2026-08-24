#!/usr/bin/env node
/**
 * Screenshots every view, in both themes, at the target size.
 *
 * The visual pass keeps finding bugs no test does — misaligned stat cards, a
 * badge with no chip, a sparkline that read as a divider — and doing it by hand
 * through a browser extension is slow and unrepeatable. This drives the same
 * Playwright the axe suite uses.
 *
 * A view name may be one of the interaction states below, which click something
 * first — a collapsed row reviews the collapsed row and nothing else.
 *
 * Usage: node scripts/shoot.mjs <port> [outDir] [view ...]
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const port = Number(process.argv[2] ?? 8801);
const outDir = process.argv[3] ?? join('.shots');
const only = process.argv.slice(4).filter((a) => !a.startsWith('--'));
/** `--width=1280` — padding problems show up at the narrow end first. */
const widthArg = process.argv.find((a) => a.startsWith('--width='));
const width = widthArg ? Number(widthArg.split('=')[1]) : 1920;

const VIEWS = only.length > 0 ? only : [
  'home', 'chat', 'approvals', 'projects', 'repos', 'tools',
  'tasks', 'jobs', 'memory', 'links', 'logs', 'settings',
];

/**
 * States that need a click to exist.
 *
 * Screenshotting only what a fresh navigation shows reviews the collapsed row
 * and calls it the component.
 */
const INTERACTIONS = {
  'repos-open': { view: 'repos', click: '.tool-name' },
  'tools-open': { view: 'tools', click: '.tool-name' },
  'project-page': { view: 'projects', click: '.project-card' },
  palette: { view: 'home', key: 'Control+k' },
};

mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: 1080 } });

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
    const step = INTERACTIONS[view];
    await page.goto(`http://127.0.0.1:${port}/#/${step ? step.view : view}`);
    // Long enough for the data to arrive; screenshotting a skeleton reviews the
    // loading state and calls it the page. A blank capture at a narrow viewport
    // turned out to be this being too short, not a layout bug.
    await page.waitForSelector('.app-measure > *, .gate', { timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(900);

    if (step?.click) await page.locator(step.click).first().click().catch(() => {});
    if (step?.key) await page.keyboard.press(step.key);
    if (step) await page.waitForTimeout(500);

    const path = join(outDir, `${view}-${theme}${width === 1920 ? '' : `-${width}`}.png`);
    await page.screenshot({ path, scale: 'css' });
    console.log(path);

    // Leave no overlay behind, or the next shot reviews this one's modal.
    if (step?.key) await page.keyboard.press('Escape');
  }
}

await browser.close();
process.exit(0);
