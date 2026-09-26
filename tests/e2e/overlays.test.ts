import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The Overlays screen (D-150).
 *
 * Where a kept overlay is put back on the desktop, taken off it, edited,
 * made, or deleted. The preview's host is headless, so nothing is drawn on
 * the screen running the suite.
 */
const PORT = 8833;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — overlays suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — overlays suite skipped'); return; }
  preview = await seedPreview(PORT);
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('dialog', (d) => void d.accept());
  await page.goto(`${preview.url}/#/overlays`);
  await page.locator('input[type="password"]').fill(preview.password);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForSelector('.clp-topbar', { timeout: 20_000 });
  available = true;
}, 180_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

const row = (title: string) => page!.locator('.rows .row', { has: page!.locator('.row__title', { hasText: title }) });

describe('the Overlays screen', () => {
  it('is on the rail, and lists what is kept with its kind and whether it is on the desktop', async () => {
    if (!available) return;
    expect(await page!.locator('.clp-sidenav', { hasText: 'Overlays' }).count()).toBeGreaterThan(0);
    await row('Today').waitFor({ timeout: 15_000 });
    expect(await row('Today').locator('.row__sub').textContent()).toMatch(/To-do list · 2 items · on the desktop/);
    expect(await row('PC temperature').locator('.row__sub').textContent()).toMatch(/Metrics · 2 rows · closed/);
  }, 60_000);

  it('makes a new one from what is typed, and puts it on the desktop', async () => {
    if (!available) return;
    await page!.locator('button[aria-label="New overlay"]').click();
    await page!.locator('.overlay-form input[aria-label="Title"]').fill('Standup');
    await page!.locator('.overlay-form select[aria-label="Kind"]').selectOption('list');
    await page!.locator('.overlay-form textarea[aria-label="What it shows"]').fill('ship it\nwrite it up');
    await page!.locator('.overlay-form button', { hasText: 'Make it' }).click();
    await row('Standup').waitFor({ timeout: 10_000 });
    expect(await row('Standup').locator('.row__sub').textContent()).toMatch(/List · 2 items · on the desktop/);
  }, 60_000);

  it('takes one off the desktop and puts it back', async () => {
    if (!available) return;
    await row('Today').locator('button[aria-label="Hide Today"]').click();
    await expect.poll(async () => row('Today').locator('.row__sub').textContent(), { timeout: 10_000 }).toMatch(/closed/);
    await row('Today').locator('button[aria-label="Show Today"]').click();
    await expect.poll(async () => row('Today').locator('.row__sub').textContent(), { timeout: 10_000 }).toMatch(/on the desktop/);
  }, 60_000);

  it('edits what one shows, keeping the ticks', async () => {
    if (!available) return;
    await row('Today').locator('.row__open').click();
    const box = page!.locator('.overlay-edit textarea[aria-label="What it shows"]');
    await box.waitFor({ timeout: 10_000 });
    expect(await box.inputValue()).toBe('[x] research tech\n[ ] try to implement');
    await box.fill('[x] research tech\n[ ] try to implement\n[ ] write it up');
    await page!.locator('.overlay-edit button', { hasText: 'Save' }).click();
    await expect.poll(async () => row('Today').locator('.row__sub').textContent(), { timeout: 10_000 }).toMatch(/3 items/);
  }, 60_000);

  it('deletes one', async () => {
    if (!available) return;
    await row('Standup').locator('button[aria-label="Actions for Standup"]').click();
    await page!.locator('[role="menuitem"]', { hasText: 'Delete' }).click();
    await expect.poll(async () => row('Standup').count(), { timeout: 10_000 }).toBe(0);
  }, 60_000);
});
