import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * THE ROW VOCABULARY, AND THE ONE THING THE PROMPT BOX MUST NOT DO.
 *
 * Two subjects, and the second is the important one.
 *
 * **The overflow menu.** Every list row's actions moved behind `⋯`. A menu you
 * can open and not close, or open and not navigate, is worse than the five text
 * buttons it replaced — so the behaviour is checked in a real browser rather
 * than asserted from static markup, which is all the unit environment can see.
 *
 * **"Just say it" creates nothing you have not looked at.** The box reads a
 * paragraph and proposes rows. If it ever creates them itself, a misparse
 * becomes a to-do list full of fragments, a reminder on a date nobody chose, or
 * a watch on the wrong page — and the owner finds out later, from the
 * consequences. `parsePrompt` returning proposals is only half the guarantee;
 * this is the half that checks the screen honours it.
 */

const PORT = 8819;

let preview: Preview | null = null;
let browser: Browser | null = null;
let page: Page | null = null;
let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — row suite skipped (npm run build)');
    return;
  }
  try {
    browser = await chromium.launch();
  } catch {
    console.warn('  ⚠ Playwright browser not installed — row suite skipped');
    return;
  }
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

async function go(view: string): Promise<void> {
  await page!.goto(`${preview!.url}/#/${view}`);
  await page!.waitForTimeout(600);
}

describe('the overflow menu', () => {
  it('opens, and says so', async () => {
    if (!available) return;
    await go('links');
    const trigger = page!.locator('.row-menu button').first();
    await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('false');
    await trigger.click();
    await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('true');
    expect(await page!.locator('[role="menu"]').count()).toBe(1);
  }, 60_000);

  it('closes on Escape, which is the only way out for a keyboard', async () => {
    if (!available) return;
    await go('links');
    const trigger = page!.locator('.row-menu button').first();
    await trigger.click();
    await page!.keyboard.press('Escape');
    await page!.waitForTimeout(200);
    expect(await page!.locator('[role="menu"]').count()).toBe(0);
  }, 60_000);

  it('closes when you click away rather than staying over the page', async () => {
    if (!available) return;
    await go('links');
    await page!.locator('.row-menu button').first().click();
    await page!.locator('.page-head__title').click();
    await page!.waitForTimeout(200);
    expect(await page!.locator('[role="menu"]').count()).toBe(0);
  }, 60_000);

  it('moves between its items on the arrow keys', async () => {
    if (!available) return;
    await go('links');
    await page!.locator('.row-menu button').first().click();
    await page!.waitForSelector('[role="menu"]');

    const active = (): Promise<string | null> =>
      page!.locator('[role="menu"] .clp-menu__item.is-active').first().textContent();

    const first = await active();
    await page!.keyboard.press('ArrowDown');
    await page!.waitForTimeout(120);
    expect(await active(), 'ArrowDown did not move the selection').not.toBe(first);

    await page!.keyboard.press('ArrowUp');
    await page!.waitForTimeout(120);
    expect(await active()).toBe(first);
  }, 60_000);

  it('leaves only one open at a time', async () => {
    if (!available) return;
    await go('links');
    const triggers = page!.locator('.row-menu button');
    if (await triggers.count() < 2) return;
    await triggers.nth(0).click();
    await triggers.nth(1).click();
    await page!.waitForTimeout(200);
    expect(await page!.locator('[role="menu"]').count()).toBe(1);
  }, 60_000);
});

describe('the creation manager', () => {
  it('opens on c from a screen that is not about creating anything', async () => {
    if (!available) return;
    await go('logs');
    await page!.keyboard.press('c');
    await page!.waitForSelector('.cm', { timeout: 5_000 });
    expect(await page!.locator('.cm-rail__item').count()).toBeGreaterThan(4);
    await page!.keyboard.press('Escape');
  }, 60_000);

  it('does not steal the letter from someone typing it', async () => {
    if (!available) return;
    // The rule the whole keyboard layer is built around. A single-key shortcut
    // that fires inside a text field is not a shortcut, it is a bug that eats
    // your sentence.
    await go('links');
    await page!.locator('.link-filters__text').fill('');
    await page!.locator('.link-filters__text').type('cccc');
    await page!.waitForTimeout(200);
    expect(await page!.locator('.cm').count(), 'c opened the modal mid-word').toBe(0);
    expect(await page!.locator('.link-filters__text').inputValue()).toBe('cccc');
  }, 60_000);
});

describe('“just say it” creates nothing you have not looked at', () => {
  it('reads a paragraph into rows and stops there', async () => {
    if (!available) return;
    await go('todos');
    const before = await page!.locator('.todo-row').count();

    await page!.keyboard.press('c');
    await page!.waitForSelector('.cm', { timeout: 5_000 });
    await page!.locator('#cm-prompt').fill(
      'Renew the domain, urgent\nBuy stamps\nSort the recycling',
    );
    await page!.getByRole('button', { name: 'Read it' }).click();
    await page!.waitForSelector('.cm-prop__row', { timeout: 5_000 });

    expect(await page!.locator('.cm-prop__row').count()).toBe(3);

    // The assertion this suite exists for. Three rows are proposed and the list
    // underneath has not moved.
    await page!.keyboard.press('Escape');
    await go('todos');
    expect(
      await page!.locator('.todo-row').count(),
      'reading the prompt created things on its own',
    ).toBe(before);
  }, 90_000);

  it('creates them once, and only once you say so', async () => {
    if (!available) return;
    await go('todos');
    const before = await page!.locator('.todo-row').count();

    await page!.keyboard.press('c');
    await page!.waitForSelector('.cm', { timeout: 5_000 });
    await page!.locator('#cm-prompt').fill('Descale the kettle\nReplace the smoke alarm battery');
    await page!.getByRole('button', { name: 'Read it' }).click();
    await page!.waitForSelector('.cm-prop__row');
    await page!.getByRole('button', { name: /Make 2 things/ }).click();
    await page!.waitForTimeout(1_500);
    await page!.keyboard.press('Escape');

    await go('todos');
    await expect.poll(
      async () => page!.locator('.todo-row').count(),
      { timeout: 10_000 },
    ).toBe(before + 2);
  }, 90_000);

  it('will not make a reminder it has no time for', async () => {
    if (!available) return;
    // The product's standing rule (D-55) at the point it reaches the screen: a
    // vague date is read as no date, the row is blocked rather than guessed at,
    // and the count excludes it.
    await go('todos');
    await page!.keyboard.press('c');
    await page!.waitForSelector('.cm', { timeout: 5_000 });
    await page!.locator('#cm-prompt').fill('Remind me to file the return next Thursday');
    await page!.getByRole('button', { name: 'Read it' }).click();
    await page!.waitForSelector('.cm-prop__row');

    // Read as a to-do rather than a reminder, and it says why.
    expect(await page!.locator('.cm-prop__kind').first().inputValue()).toBe('todo');
    expect(await page!.locator('.cm-prop__warn').first().textContent()).toMatch(/reminder/i);

    // Forced to a reminder, it becomes unmakeable rather than guessed.
    await page!.locator('.cm-prop__kind').first().selectOption('reminder');
    await page!.waitForTimeout(200);
    expect(await page!.locator('.cm-prop__row.is-blocked').count()).toBe(1);
    expect(await page!.getByRole('button', { name: /Make 0 things/ }).count()).toBe(1);
    await page!.keyboard.press('Escape');
  }, 90_000);
});
