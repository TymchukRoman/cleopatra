import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * What the dashboard does when the gateway misbehaves (UI audit, round 2).
 *
 * The gateway is made to fail on purpose with request interception, so each
 * case is the owner's experience of one fault: a decision that did not go
 * through, a gateway that was not up yet, a screen that threw. Skips visibly
 * when Playwright or the built UI is missing, like the other browser suites.
 */
const PORT = 8825;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

async function signIn(p: Page): Promise<void> {
  await p.locator('input[type="password"]').fill(preview!.password);
  await p.locator('input[type="password"]').press('Enter');
  await p.waitForSelector('.clp-topbar', { timeout: 15_000 });
}

/** A clean start on a screen: navigate, reload (a hash change alone does not), and wait for the shell. */
async function fresh(p: Page, hash: string): Promise<void> {
  await p.goto(`${preview!.url}/${hash}`);
  await p.reload();
  await p.waitForSelector('.clp-topbar', { timeout: 20_000 });
}

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — resilience suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — resilience suite skipped'); return; }
  preview = await seedPreview(PORT);
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${preview.url}/#/approvals`);
  await signIn(page);
  available = true;
}, 180_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

describe('when the gateway misbehaves', () => {
  it('a decision that did not go through says so on the card, and the card can be decided again', async () => {
    if (!available) return;
    await fresh(page!, '#/approvals');
    const approve = page!.locator('.cartouche button', { hasText: 'Approve' }).first();
    await approve.waitFor({ timeout: 15_000 });
    await page!.route('**/api/approvals/*/approve', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The approval book is busy.' }) }));
    await approve.click();
    await expect.poll(async () => page!.locator('.cartouche [role="alert"]').first().textContent(), { timeout: 10_000 })
      .toContain('The approval book is busy.');
    expect(await approve.isEnabled()).toBe(true);
    await page!.unroute('**/api/approvals/*/approve');
  }, 60_000);

  it('a gateway that was not up yet can be tried again, and is tried again on its own', async () => {
    if (!available) return;
    await page!.route('**/api/health', (route) => route.abort('connectionrefused'));
    await page!.goto(`${preview!.url}/#/home`);
    await page!.reload();
    await page!.waitForSelector('text=Cannot reach the gateway', { timeout: 15_000 });
    expect(await page!.locator('button', { hasText: 'Try again' }).count()).toBe(1);
    await page!.unroute('**/api/health');
    // Not clicked: the page retries by itself and gets in.
    await page!.waitForSelector('.clp-topbar', { timeout: 20_000 });
  }, 60_000);

  it('the canvas library is not in the bundle every screen loads', async () => {
    if (!available) return;
    await fresh(page!, '#/home');
    const mainHasCanvas = await page!.evaluate(async () => {
      const src = [...document.querySelectorAll('script[src]')].map((s) => (s as HTMLScriptElement).src).find((u) => u.includes('/assets/index-'));
      if (!src) return null;
      return (await (await fetch(src)).text()).includes('react-flow__renderer');
    });
    expect(mainHasCanvas).toBe(false);
    await page!.goto(`${preview!.url}/#/workflows/hello-twice`);
    await expect.poll(() => page!.locator('.wf-node').count(), { timeout: 15_000 }).toBe(3);
  }, 60_000);

  it('the Approvals badge follows the list without a reload', async () => {
    if (!available) return;
    // Logs, because Home asks the shell to reload by itself and would hide a stale badge.
    await fresh(page!, '#/logs');
    const badge = page!.locator('.clp-sidenav .clp-badge');
    const shown = async (): Promise<number> => ((await badge.count()) > 0 ? Number(await badge.first().textContent()) : 0);
    // What the gateway says now, and the badge showing it, before anything changes.
    const before = await page!.evaluate(async () => ((await (await fetch('/api/approvals')).json()) as { approvals: unknown[] }).approvals.length);
    await expect.poll(shown, { timeout: 10_000 }).toBe(before);
    // Two waiting now, however the page learned it: the next move refreshes the count.
    await page!.route('**/api/approvals', async (route) => {
      const real = await route.fetch();
      const body = await real.json() as { approvals: unknown[]; decided?: unknown[] };
      const extra = body.approvals[0] ?? { id: 'x', title: 'x', tool: 'x', payload: 'x', rationale: 'x', expiry: 'x', buttons: [] };
      await route.fulfill({ response: real, json: { ...body, approvals: [...body.approvals, { ...(extra as object), id: 'another' }] } });
    });
    // A move inside the app, the way the rail or a key makes one.
    await page!.evaluate(() => { location.hash = '#/jobs'; });
    await expect.poll(shown, { timeout: 10_000 }).toBe(before + 1);
    await page!.unroute('**/api/approvals');
  }, 60_000);

  it('a reload keeps the list on screen instead of flashing skeletons over it', async () => {
    if (!available) return;
    await fresh(page!, '#/links');
    await page!.waitForSelector('.link-row', { timeout: 15_000 });
    // The next read of the list is slow, so a flash would be long enough to see.
    let slowed = false;
    // The slowed request is still waiting when the checks run; unrouting then
    // made its continue() throw "already handled", as an unhandled rejection.
    let pending: Promise<void> = Promise.resolve();
    await page!.route('**/api/links', (route) => {
      pending = (async () => {
        if (route.request().method() === 'GET' && !slowed) { slowed = true; await new Promise((r) => setTimeout(r, 1_500)); }
        await route.continue();
      })();
      return pending;
    });
    await page!.locator('.links-hub button', { hasText: 'Import' }).click();
    await page!.locator('textarea[aria-label="Bookmarks or addresses"]').fill('https://flash-check.example/');
    await page!.locator('.links-hub__import button', { hasText: 'Keep them' }).click();
    await page!.waitForTimeout(700);   // mid-reload
    expect(await page!.locator('.clp-skeleton').count()).toBe(0);
    expect(await page!.locator('.link-row').count()).toBeGreaterThan(0);
    await pending;
    await page!.unroute('**/api/links');
  }, 60_000);

  it('a screen that throws leaves the rail and the other screens working', async () => {
    if (!available) return;
    await page!.route('**/api/workflows', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ workflows: 'not a list' }) }));
    await fresh(page!, '#/workflows');
    await page!.waitForSelector('[role="alert"]', { timeout: 15_000 });
    await page!.unroute('**/api/workflows');
    await page!.locator('.clp-sidenav a, .clp-sidenav button', { hasText: 'Jobs' }).first().click();
    await page!.waitForFunction(() => location.hash.startsWith('#/jobs'), undefined, { timeout: 10_000 });
    expect(await page!.locator('.clp-topbar').count()).toBe(1);
  }, 60_000);
});
