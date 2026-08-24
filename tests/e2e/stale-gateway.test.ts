import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';

import { seedPreview, type Preview } from './support/preview.js';

/**
 * The dashboard degrades when the gateway is older than it is.
 *
 * Reported as two separate bugs — "model picker shows zero options" and "repo
 * page is not working" — which turned out to be one thing seen twice. A gateway
 * running code older than the bundle in the browser answers `/api/repos` without
 * the fields the new repo page reads, and does not answer `/api/run-options` at
 * all. That is an ordinary state: the service is a long-running process and the
 * page is reloaded far more often than the service is restarted.
 *
 * What made it a bug report rather than a shrug is *how* it failed. `run.crew`
 * was undefined, `.length` threw, and React unmounted the whole tree — a blank
 * page with nothing written on it anywhere. "Not working" was a complete and
 * accurate description, which is the problem: nothing on screen could have made
 * it a more specific one.
 *
 * So the rule is: **a missing field is a missing line, never a blank page.** A
 * view that cannot render must say which view and why, and the rest of the
 * dashboard must keep working around it.
 */

let preview: Preview | null = null;
let browser: Browser | null = null;
let page: Page | null = null;
let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — stale-gateway suite skipped (npm run build)');
    return;
  }
  try {
    browser = await chromium.launch();
  } catch {
    console.warn('  ⚠ Playwright browser not installed — stale-gateway suite skipped');
    return;
  }

  preview = await seedPreview(8815);
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

  /**
   * Answer as a gateway from before this work would have.
   *
   * `crew` and `reason` stripped from every workflow, and `/api/run-options`
   * absent entirely — the two shapes that actually shipped.
   */
  await page.route('**/api/repos', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const body = await res.json() as { workflows?: Record<string, unknown>[] };
    body.workflows = (body.workflows ?? []).map((w) => {
      const older = { ...w };
      delete older['crew'];
      delete older['reason'];
      return older;
    });
    await route.fulfill({ response: res, body: JSON.stringify(body) });
  });
  await page.route('**/api/run-options', (route) => route.fulfill({
    status: 404, contentType: 'application/json', body: '{"message":"not found"}',
  }));

  await page.goto(`${preview.url}/#/home`);
  await page.locator('input[type="password"]').fill(preview.password);
  await page.locator('input[type="password"]').press('Enter');
  // Home has no rail (D-49); the topbar is on every screen.
  await page.waitForSelector('.clp-topbar', { timeout: 20_000 });
  available = true;
}, 180_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

describe('a repo page whose sessions predate the crew', () => {
  it('still renders, rather than blanking the dashboard', async () => {
    if (!available) return;

    await page!.goto(`${preview!.url}/#/repos`);
    await page!.waitForTimeout(700);
    await page!.locator('.repo-row__open').first().click();
    await page!.waitForTimeout(900);

    // The exact failure: `.length` on an undefined `crew` unmounted everything.
    expect(await page!.locator('.repo-page').count()).toBe(1);
    expect(await page!.locator('.session-turn').count()).toBeGreaterThan(0);
  }, 60_000);

  it('keeps the navigation up, so there is somewhere to go next', async () => {
    if (!available) return;
    // The repo page keeps its rail; Home is the one screen without one (D-49).
    expect(await page!.locator('.clp-sidenav').count()).toBe(1);
    expect(await page!.locator('.clp-topbar').count()).toBe(1);
  }, 30_000);
});

describe('a picker whose catalog is not there', () => {
  it('says so instead of showing an empty panel', async () => {
    if (!available) return;

    await page!.goto(`${preview!.url}/#/chat`);
    await page!.waitForTimeout(900);
    await page!.locator('.chat-options__toggle').first().click();
    await page!.waitForTimeout(500);

    // "Zero options" with no explanation is what was reported. Anything the
    // owner can act on beats a panel that renders nothing.
    const panel = page!.locator('.chat-options__panel');
    expect(await panel.count()).toBe(1);
    expect(await panel.innerText()).toMatch(/could not|unavailable|restart|older/i);
  }, 60_000);

  it('leaves the message box usable, because auto still works', async () => {
    if (!available) return;
    // Not being able to choose a model must not stop anyone talking to her.
    expect(await page!.locator('.chat-compose').count()).toBe(1);
  }, 30_000);
});
