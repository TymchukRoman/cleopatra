import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * The workflow author on screen (D-151, spec §8), driven the way the owner
 * drives it. The preview gateway drafts with a canned model: the chart
 * workflow for a new one, Mondays at 09:00 for a change.
 */
const PORT = 8835;
let preview: Preview | null = null; let browser: Browser | null = null; let page: Page | null = null; let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — workflow author suite skipped (npm run build)'); return;
  }
  try { browser = await chromium.launch(); } catch { console.warn('  ⚠ Playwright browser not installed — workflow author suite skipped'); return; }
  preview = await seedPreview(PORT);
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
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

const api = async <T>(path: string): Promise<T> => page!.evaluate(async (p) => (await fetch(p)).json(), path) as Promise<T>;

describe('describing a workflow', () => {
  it('drafts one from the New workflow form, lists it, opens it unsaved with what it assumed, and Save registers its endpoint first', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/workflows`);
    // One form (owner report, round 3): describing it is its first field.
    await page!.locator('button[aria-label="New workflow, described or drawn"]').click();
    await page!.getByLabel('Describe it').fill('Create a workflow that will: check music charts -> give a top 10 songs of the day');
    await page!.getByRole('button', { name: 'Make it' }).click();
    const open = page!.locator('ul[aria-label="Workflows being made"] button[aria-label="Open top-songs"]');
    await open.click({ timeout: 30_000 });
    await page!.waitForURL(/new\?draft=/, { timeout: 30_000 });
    await expect.poll(() => page!.locator('.wf-node').count(), { timeout: 15_000 }).toBe(4);
    const note = page!.locator('section[aria-label="Drafted by Cleo"]');
    await expect.poll(() => note.textContent(), { timeout: 10_000 }).toContain('The US chart');
    expect(await note.textContent()).toContain('apple-top-songs');
    expect((await api<{ endpoints: unknown[] }>('/api/endpoints')).endpoints).toEqual([]);

    await page!.getByRole('button', { name: 'Save', exact: true }).click();
    await page!.waitForURL(/#\/?workflows\/top-songs/, { timeout: 15_000 });
    const endpoints = await api<{ endpoints: { name: string; method: string }[] }>('/api/endpoints');
    expect(endpoints.endpoints).toMatchObject([{ name: 'apple-top-songs', method: 'GET' }]);
    const stored = await api<{ workflow: { nodes: { kind: string; params: { each?: string } }[] } }>('/api/workflows/top-songs');
    expect(stored.workflow.nodes.find((n) => n.kind === 'extract')?.params.each).toBe('{#}. {name} — {artistName}');
    // Saved, so no longer among those being made.
    expect((await api<{ drafts: unknown[] }>('/api/workflow-drafts?all=1')).drafts).toEqual([]);
  }, 120_000);
});

describe('a draft made while the screen was elsewhere (owner report, round 3)', () => {
  it('is in the Workflows list after a refresh, and opens', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/home`);
    await page!.evaluate(async () => {
      await fetch('/api/workflow-drafts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'top 10 songs, again' }) });
    });
    await page!.goto(`${preview!.url}/#/workflows`);
    await page!.reload();
    await page!.locator('ul[aria-label="Workflows being made"] button[aria-label^="Open "]').first().click({ timeout: 15_000 });
    await page!.waitForURL(/new\?draft=/, { timeout: 15_000 });
    await expect.poll(() => page!.locator('.wf-node').count(), { timeout: 15_000 }).toBe(4);
  }, 120_000);
});

describe('changing a workflow with a prompt', () => {
  it('changes the canvas as one undoable step, lists what changed, and saves only on Save', async () => {
    if (!available) return;
    await page!.goto(`${preview!.url}/#/workflows/hello-twice`);
    await page!.waitForSelector('.wf-canvas .react-flow__node', { timeout: 15_000 });
    await page!.locator('button[aria-label="Change with AI"]').click();
    // A modal now (owner report, round 3), not a strip under the canvas.
    const dialog = page!.locator('[role="dialog"][aria-label="Change with AI"]');
    await dialog.waitFor({ timeout: 10_000 });
    await dialog.locator('textarea[aria-label="What should change?"]').fill('run this every Monday morning');
    await page!.getByRole('button', { name: 'Change it' }).click();
    const note = page!.locator('section[aria-label="Drafted by Cleo"]');
    await expect.poll(() => note.textContent(), { timeout: 30_000 }).toContain('What changed');
    expect(await note.textContent()).toContain('Runs every Monday at 09:00');
    expect(await dialog.count()).toBe(0);
    expect((await api<{ workflow: { nodes: { params: { trigger?: { kind: string } } }[] } }>('/api/workflows/hello-twice')).workflow.nodes[0]!.params.trigger?.kind).toBe('manual');

    await page!.getByRole('button', { name: 'Undo' }).click();
    await page!.getByRole('button', { name: 'Redo' }).click();
    await page!.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => (await api<{ trigger: string }>('/api/workflows/hello-twice')).trigger, { timeout: 15_000 }).toBe('every Monday at 09:00');
  }, 120_000);
});
