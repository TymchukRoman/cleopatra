import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The navigation hub, driven the way the owner drives it (round 2).
 *
 * Nothing here presses "open": on this machine that hands real addresses to
 * the real default browser. Opening is covered by the gateway's own tests
 * with the launcher replaced; this suite covers what the owner sees.
 */
const PORT = 8826;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — links hub suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — links hub suite skipped'); return; }
  preview = await seedPreview(PORT);
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${preview.url}/#/links`);
  await page.locator('input[type="password"]').fill(preview.password);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForSelector('.clp-topbar', { timeout: 15_000 });
  available = true;
}, 180_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

describe('the navigation hub', () => {
  it('imports a pasted list with a tag, unsorted and unfetched, and they show at once', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/links`);
    await page!.locator('.links-hub button', { hasText: 'Import' }).click();
    await page!.locator('textarea[aria-label="Bookmarks or addresses"]').fill('https://hub-one.example/start\nhttps://hub-two.example/docs');
    await page!.locator('.links-hub__import input').last().fill('hubtest');
    await page!.locator('.links-hub__import button', { hasText: 'Keep them' }).click();
    await page!.waitForSelector('text=Kept 2 new', { timeout: 15_000 });
    await expect.poll(() => page!.locator('.link-row', { hasText: 'hub-one.example' }).count(), { timeout: 10_000 }).toBe(1);
  }, 60_000);

  it('an unsorted link can be filed from its row', async () => {
    if (!available) return;
    const row = page!.locator('.link-row', { hasText: 'hub-one.example' });
    await row.locator('select[aria-label="File under"]').selectOption('docs');
    await expect.poll(async () => page!.locator('section', { has: page!.locator('h3', { hasText: /^docs$/i }) }).locator('.link-row', { hasText: 'hub-one.example' }).count(), { timeout: 10_000 }).toBe(1);
  }, 60_000);

  it('the palette finds a kept link by a word, and offers every link with a tag', async () => {
    if (!available) return;
    await page!.keyboard.press('Control+k');
    const field = page!.locator('input[aria-label="Capture or go to"]');
    await field.waitFor();
    await field.fill('hub-two');
    await expect.poll(() => page!.locator('.palette .clp-menu__item', { hasText: 'hub-two.example' }).count(), { timeout: 10_000 }).toBeGreaterThan(0);
    await field.fill('#hubtest');
    await expect.poll(() => page!.locator('.palette .clp-menu__item', { hasText: 'All 2 links tagged hubtest' }).count(), { timeout: 10_000 }).toBe(1);
    await page!.keyboard.press('Escape');
  }, 60_000);
});
