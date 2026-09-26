import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The Workflows screens, laid out (owner report, 2026-09-26).
 *
 * Looked at on the owner's 2560-pixel screen and at three smaller widths:
 * the list drew each name as the browser's own grey button; the editor sat
 * inside the 1120-pixel reading column, so the canvas was a strip with a
 * screen of nothing either side; three rows of controls stood above it; one
 * node was drawn at 160% zoom; at 1024 the node list pushed the canvas below
 * the fold; on a phone the map covered half the canvas.
 */
const PORT = 8831;
let preview: Preview | null = null; let browser: Browser | null = null; let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — workflow layout suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — workflow layout suite skipped'); return; }
  preview = await seedPreview(PORT);
  available = true;
}, 180_000);

afterAll(async () => {
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

async function open(width: number, height: number, hash: string): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width, height } });
  await page.goto(`${preview!.url}/${hash}`);
  await page.locator('input[type="password"]').fill(preview!.password);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForSelector('.clp-topbar', { timeout: 20_000 });
  return page;
}

const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} is not on screen`);
  return b;
};

describe('the workflow list', () => {
  it('draws a name as a row title, not as a browser button', async () => {
    if (!available) return;
    const page = await open(1440, 900, '#/workflows');
    const title = page.locator('.rows .row__title', { hasText: 'hello-twice' });
    await title.waitFor({ timeout: 15_000 });
    const look = await title.evaluate((el) => {
      const clickable = el.closest('button') ?? el;
      const s = getComputedStyle(clickable);
      return { background: s.backgroundColor, align: s.textAlign };
    });
    expect(look.background).toBe('rgba(0, 0, 0, 0)');
    expect(look.align).not.toBe('center');
    await page.close();
  }, 90_000);
});

describe('the workflow editor', () => {
  it('uses the whole width of a large screen', async () => {
    if (!available) return;
    const page = await open(2560, 1249, '#/workflows/hello-twice');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    const content = await box(page, '.app-content');
    const canvas = await box(page, '.wf-canvas');
    expect(canvas.width).toBeGreaterThan(content.width * 0.5);
    await page.close();
  }, 90_000);

  it('adds nodes from the side on a desktop screen, so one row of controls stands above the canvas', async () => {
    if (!available) return;
    const page = await open(1920, 1080, '#/workflows/hello-twice');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    const add = await box(page, 'form[aria-label="Add a node"]');
    const canvas = await box(page, '.wf-canvas');
    expect(add.x + add.width).toBeLessThanOrEqual(canvas.x);
    const head = await box(page, '.page-head');
    expect(canvas.y - (head.y + head.height)).toBeLessThan(80);
    await page.close();
  }, 90_000);

  it('gives the canvas more than half of a laptop screen', async () => {
    if (!available) return;
    const page = await open(1440, 900, '#/workflows/hello-twice');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    expect((await box(page, '.wf-canvas')).width).toBeGreaterThan(720);
    await page.close();
  }, 90_000);

  it('does not blow one node up past its own size', async () => {
    if (!available) return;
    const page = await open(2560, 1249, '#/workflows/new');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    await page.waitForTimeout(500);
    const scale = await page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(scale).toBeLessThanOrEqual(1);
    await page.close();
  }, 90_000);

  it('keeps the canvas above the fold at 1024', async () => {
    if (!available) return;
    const page = await open(1024, 768, '#/workflows/hello-twice');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    const canvas = await box(page, '.wf-canvas');
    // At least 400 pixels of canvas before any scrolling.
    expect(768 - canvas.y).toBeGreaterThanOrEqual(400);
    await page.close();
  }, 90_000);

  it('leaves the map off a phone-sized canvas', async () => {
    if (!available) return;
    const page = await open(390, 844, '#/workflows/hello-twice');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    // Polled: the rule that hides it is in the page's own stylesheet, which a
    // loaded machine can apply a moment after the canvas has drawn (round 3).
    await expect.poll(() => page.locator('.wf-canvas .react-flow__minimap').isVisible(), { timeout: 5_000 }).toBe(false);
    await page.close();
  }, 90_000);
});

describe('the runs in the right-hand panel (owner report, round 3)', () => {
  // They opened under the canvas and took its height; on the owner's screen
  // most of pc-health sat below the canvas's edge. They take the right-hand
  // panel now, beside the canvas, which keeps its height.
  it('opens beside the canvas, leaves it its height, and scrolls in its own space', async () => {
    if (!available) return;
    const page = await open(1920, 800, '#/workflows/hello-twice');
    await page.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    await page.waitForTimeout(400);
    const before = await box(page, '.wf-canvas');
    await page.locator('button[aria-label="Run"]').click();
    await page.waitForSelector('aside.wf-runs', { timeout: 15_000 });
    await expect.poll(() => page.locator('.wf-result').count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
    await page.waitForTimeout(800);

    const canvas = await box(page, '.wf-canvas');
    const runs = await box(page, 'aside.wf-runs');
    expect(Math.abs(canvas.height - before.height)).toBeLessThan(2);
    expect(runs.x).toBeGreaterThanOrEqual(canvas.x + canvas.width - 1);
    const nodes = await Promise.all((await page.locator('.wf-canvas .react-flow__node').all()).map(async (n) => (await n.boundingBox())!));
    const top = Math.min(...nodes.map((b) => b.y));
    const bottom = Math.max(...nodes.map((b) => b.y + b.height));
    expect(top).toBeGreaterThanOrEqual(canvas.y);
    expect(bottom).toBeLessThanOrEqual(canvas.y + canvas.height);
    // Centred in the canvas it has now, not in the one it had.
    expect(Math.abs((top + bottom) / 2 - (canvas.y + canvas.height / 2))).toBeLessThan(40);

    const scroll = await page.locator('.app-content').evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(scroll).toBeLessThanOrEqual(1);
    await page.close();
  }, 90_000);
});
