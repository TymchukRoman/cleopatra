import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The Workflows screen, driven the way the owner drives it (D-149, spec §10).
 *
 * Skips visibly when Playwright or the built UI is missing, like the other
 * browser suites. On a machine without cmd.exe the run ends `failed` with the
 * node named, which is also an honest outcome to assert on.
 */
const PORT = 8823;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — workflow suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — workflow suite skipped'); return; }
  preview = await seedPreview(PORT);
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${preview.url}/#/workflows`);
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

describe('the Workflows screen', () => {
  it('lists the seeded workflow and opens it on a canvas with three nodes and an outline', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/workflows`);
    await page!.waitForSelector('text=hello-twice');
    await page!.locator('.row__title', { hasText: 'hello-twice' }).click();
    await page!.waitForSelector('[data-testid="workflow-canvas"]');
    await expect.poll(() => page!.locator('.wf-node').count(), { timeout: 15_000 }).toBe(3);
    expect(await page!.locator('.wf-outline__button').count()).toBe(3);
  }, 60_000);

  it('the outline selects a node from the keyboard and the panel shows its fields', async () => {
    if (!available) return;
    await page!.locator('.wf-outline__button[data-node="first"]').focus();
    await page!.keyboard.press('Enter');
    await page!.waitForSelector('aside[aria-label="Settings for First hello"]');
    expect(await page!.locator('textarea[aria-label="Script"]').inputValue()).toBe('echo hello');
  }, 60_000);

  it('runs it, and the drawer shows both outputs or an honest failure', async () => {
    if (!available) return;
    await page!.locator('button[aria-label="Run"]').click();
    await page!.waitForSelector('aside.wf-runs', { timeout: 15_000 });
    await expect.poll(async () => page!.locator('.wf-runs__head .row-meta').first().textContent(), { timeout: 30_000 })
      .toMatch(/done|failed/);
    expect(await page!.locator('.wf-result').count()).toBeGreaterThanOrEqual(2);
    if (process.platform === 'win32') {
      expect(await page!.locator('.wf-result__output').first().textContent()).toContain('hello');
    }
  }, 90_000);

  it('says what it hands back in Result, checks it as it is typed, and keeps it on save (workflow test, 2026-09-26)', async () => {
    if (!available) return;
    await page!.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
    const result = page!.locator('textarea[aria-label="Result"]');
    await result.fill('{{ nodes.nope.output }}');
    await page!.waitForSelector('text=which is not a node');
    await result.fill('Both: {{ nodes.first.output }}');
    await expect.poll(() => page!.locator('text=which is not a node').count()).toBe(0);
    await page!.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => page!.evaluate(async () => (await (await fetch('/api/workflows/hello-twice')).json()).workflow.result), { timeout: 15_000 })
      .toBe('Both: {{ nodes.first.output }}');
  }, 90_000);

  it('starts from a template that brings its endpoint, and Save registers both (round 3)', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/workflows/new`);
    await page!.waitForSelector('select[aria-label="Start from a template"]', { timeout: 15_000 });
    await page!.selectOption('select[aria-label="Start from a template"]', 'top-songs');
    await expect.poll(() => page!.locator('.wf-node').count(), { timeout: 10_000 }).toBe(5);
    await page!.getByRole('button', { name: 'Save', exact: true }).click();
    await page!.waitForURL(/workflows\/top-songs/, { timeout: 15_000 });
    const eps = await page!.evaluate(async () => (await (await fetch('/api/endpoints')).json()).endpoints.map((e: { name: string }) => e.name));
    expect(eps).toContain('apple-top-songs');
  }, 90_000);
});

describe('saving to the Library (owner report, round 3)', () => {
  it('adds the node from the small form after the one selected, and the page lists what the run saved', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/workflows/hello-twice`);
    await page!.locator('.wf-outline__button[data-node="second"]').click();
    await page!.locator('select[aria-label="Node type"]').selectOption('artifact');
    await page!.locator('input[aria-label="Node name"]').fill('Keep it');
    await page!.getByRole('button', { name: 'Add after Second hello' }).click();
    await expect.poll(() => page!.locator('.wf-node').count(), { timeout: 10_000 }).toBe(4);
    expect(await page!.locator('textarea[aria-label="Content"]').inputValue()).toBe('{{ nodes.second.output }}');
    await page!.getByRole('button', { name: 'Save', exact: true }).click();
    await page!.waitForSelector('text=Nothing saved yet', { timeout: 15_000 });
    await page!.locator('button[aria-label="Run"]').click();
    if (process.platform !== 'win32') return;
    const saved = page!.locator('ul[aria-label="Files it saved"] li');
    await expect.poll(() => saved.count(), { timeout: 30_000 }).toBe(1);
    expect(await saved.first().textContent()).toMatch(/hello-twice-\d{4}-\d{2}-\d{2}-\d{4}\.md/);
  }, 120_000);
});
