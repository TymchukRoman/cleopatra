import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * Every screen, looked at (owner request, 2026-09-26).
 *
 * A survey of all twelve screens at 1440, 1024 and a phone found these; each
 * case failed before its fix. Kept as simple checks a person would make by
 * eye, so the next screen that draws a browser-grey button or clips its own
 * content is caught here rather than by the owner.
 */
const PORT = 8832;
const ROUTES = ['home', 'chat', 'todos', 'approvals', 'tools', 'workflows', 'overlays', 'jobs', 'digest', 'library', 'links', 'logs', 'settings'];
let preview: Preview | null = null; let browser: Browser | null = null; let available = false;
const contexts: BrowserContext[] = [];

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — screens suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — screens suite skipped'); return; }
  preview = await seedPreview(PORT);
  available = true;
}, 180_000);

afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

async function signedIn(width: number, height: number, phone = false): Promise<Page> {
  const context = await browser!.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  contexts.push(context);
  const page = await context.newPage();
  await page.goto(`${preview!.url}/#/home`);
  await page.locator('input[type="password"]').fill(preview!.password);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForSelector('.clp-topbar', { timeout: 20_000 });
  return page;
}

async function visit(page: Page, route: string): Promise<void> {
  await page.goto(`${preview!.url}/#/${route}`);
  await page.waitForTimeout(1_200);
}

describe('every screen', () => {
  it('has no button drawn in the browser’s own grey', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    const found: string[] = [];
    for (const route of ROUTES) {
      await visit(page, route);
      found.push(...await page.evaluate((r) => [...document.querySelectorAll('button')]
        .filter((b) => b.getBoundingClientRect().width > 0 && ['rgb(107, 107, 107)', 'rgb(239, 239, 239)'].includes(getComputedStyle(b).backgroundColor))
        .map((b) => `${r}: ${(b.textContent ?? '').trim()}`), route));
    }
    expect(found).toEqual([]);
  }, 180_000);

  it('sets every button in the app’s own typeface', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    const found: string[] = [];
    const check = async (where: string) => found.push(...await page.evaluate((w) => {
      const probe = document.createElement('span'); probe.style.fontFamily = 'var(--font-data)'; document.body.append(probe);
      const allowed = [getComputedStyle(document.body).fontFamily, getComputedStyle(probe).fontFamily];
      probe.remove();
      return [...document.querySelectorAll('button')]
        .filter((b) => b.getBoundingClientRect().width > 0 && (b.textContent ?? '').trim() && !allowed.includes(getComputedStyle(b).fontFamily))
        .map((b) => `${w}: ${(b.textContent ?? '').trim().slice(0, 30)} (${getComputedStyle(b).fontFamily})`).slice(0, 5);
    }, where));
    for (const route of ['home', 'library', 'chat']) { await visit(page, route); await check(route); }
    await page.keyboard.press('Control+k'); await page.keyboard.type('neon'); await page.waitForTimeout(500);
    await check('palette');
    expect(found).toEqual([]);
  }, 180_000);
});

describe('Home', () => {
  it('can bring the end of its right column into view on a short window', async () => {
    if (!available) return;
    const page = await signedIn(1440, 800);
    await visit(page, 'home');
    // With the wheel, as a person would: a script can scroll a box whose
    // overflow is hidden, and that proves nothing.
    const column = (await page.locator('.home__side--now').boundingBox())!;
    await page.mouse.move(column.x + column.width / 2, column.y + column.height / 2);
    await page.mouse.wheel(0, 3_000);
    await page.waitForTimeout(400);
    const b = (await page.locator('.home__side--now > :last-child').boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(801);
  }, 90_000);

  it('keeps a margin at the sides once its columns stack', async () => {
    if (!available) return;
    const page = await signedIn(1024, 768);
    await visit(page, 'home');
    const card = await page.locator('.home__act').first().boundingBox();
    expect(card!.x).toBeGreaterThanOrEqual(12);
    expect(card!.x + card!.width).toBeLessThanOrEqual(1024 - 12);
    // …and still spans the screen, rather than shrinking to its words.
    expect(card!.width).toBeGreaterThan(1024 * 0.8);
  }, 90_000);
});

describe('single screens', () => {
  it('Library puts its title first', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    await visit(page, 'library');
    const head = await page.locator('.page-head').first().boundingBox();
    const graph = await page.locator('text=How the notes connect').first().boundingBox();
    expect(head!.y).toBeLessThan(graph!.y);
  }, 90_000);

  it('Links keeps the category picker inside its row, clear of the menu', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    await visit(page, 'links');
    const picker = page.locator('select[aria-label="File under"]').first();
    await picker.waitFor({ timeout: 15_000 });
    const row = page.locator('.row', { has: picker });
    const p = (await picker.boundingBox())!;
    const r = (await row.boundingBox())!;
    const menu = (await row.locator('.row__acts button').last().boundingBox())!;
    expect(p.x + p.width).toBeLessThanOrEqual(r.x + r.width);
    expect(p.x + p.width).toBeLessThanOrEqual(menu.x);
  }, 90_000);

  it('Jobs lines up the cells of each row, actions included', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    await visit(page, 'jobs');
    const uneven = await page.evaluate(() => [...document.querySelectorAll('.clp-table tbody tr')].filter((tr) => {
      const bottoms = [...tr.children].map((td) => Math.round(td.getBoundingClientRect().bottom));
      return Math.max(...bottoms) - Math.min(...bottoms) > 1;
    }).length);
    expect(uneven).toBe(0);
  }, 90_000);

  it('Chat counts turns in the plural', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    await visit(page, 'chat');
    // Two conversations are seeded a moment apart; either can be the latest.
    await page.locator('.chat-list__item', { hasText: 'import so slow' }).click();
    await expect.poll(async () => (await page.locator('.chat').innerText()).match(/[0-9]+ turns? · [0-9,]+ tokens/)?.[0] ?? '', { timeout: 15_000 })
      .toMatch(/^4 turns ·/);
  }, 90_000);

  it('Logs has a title like every other screen', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    await visit(page, 'logs');
    expect(await page.locator('.page-head__title', { hasText: 'Logs' }).count()).toBe(1);
  }, 90_000);
});

describe('tooltips', () => {
  it('stay on the screen beside a section heading', async () => {
    if (!available) return;
    const page = await signedIn(1440, 900);
    const off: string[] = [];
    for (const route of ['tools', 'jobs']) {
      await visit(page, route);
      const tips = page.locator('.tool-sec__head .clp-tip, .jobs-head .clp-tip');
      for (let i = 0; i < await tips.count(); i++) {
        if (!(await tips.nth(i).isVisible())) continue;
        await tips.nth(i).hover(); await page.waitForTimeout(250);
        off.push(...await page.evaluate(() => [...document.querySelectorAll('.clp-tip__bubble')]
          .filter((b) => getComputedStyle(b).opacity !== '0' && b.getBoundingClientRect().right > innerWidth)
          .map((b) => (b.textContent ?? '').trim())));
      }
    }
    expect(off).toEqual([]);
  }, 120_000);
});

describe('on a phone', () => {
  it('never scrolls the page sideways', async () => {
    if (!available) return;
    const page = await signedIn(390, 844, true);
    const sideways: string[] = [];
    for (const route of ROUTES) {
      await visit(page, route);
      const by = await page.evaluate(() => { const c = document.querySelector('.app-content'); return c ? c.scrollWidth - c.clientWidth : 0; });
      if (by > 0) sideways.push(`${route} by ${by}px`);
    }
    expect(sideways).toEqual([]);
  }, 180_000);

  it('keeps the top bar on the screen, on a phone and in a narrow window', async () => {
    if (!available) return;
    for (const touch of [true, false]) {
      const page = await signedIn(390, 844, touch);
      await visit(page, 'links');
      const off = await page.evaluate(() => [...document.querySelectorAll('.clp-topbar button, .clp-topbar a')]
        .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > innerWidth)
        .map((el) => (el.textContent ?? '').trim() || el.getAttribute('aria-label')));
      expect(off, touch ? 'phone' : 'narrow window').toEqual([]);
    }
  }, 90_000);

  it('scrolls a wide table inside itself instead of running off the screen', async () => {
    if (!available) return;
    const page = await signedIn(390, 844, true);
    for (const route of ['jobs', 'logs']) {
      await visit(page, route);
      const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.clp-table')].map((t) => t.getBoundingClientRect().right)));
      expect(right, route).toBeLessThanOrEqual(390);
    }
  }, 90_000);

  it('gives the small controls a finger-sized target', async () => {
    if (!available) return;
    const page = await signedIn(390, 844, true);
    const small: string[] = [];
    for (const [route, selector] of [['links', 'input.link-select'], ['library', '.artifact__remove'], ['home', '.onboarding__hide']] as const) {
      await visit(page, route);
      small.push(...await page.evaluate(([r, s]) => [...document.querySelectorAll(s)].filter((el) => {
        const b = el.getBoundingClientRect(); return b.width > 0 && (b.width < 24 || b.height < 24);
      }).map((el) => `${r} ${s} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`).slice(0, 2), [route, selector]));
    }
    expect(small).toEqual([]);
  }, 120_000);
});
