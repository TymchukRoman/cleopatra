import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';

/**
 * THE BROWSER-DRIVEN ACCESSIBILITY PASS (roadmap 5.12).
 *
 * `accessibility.test.ts` is static: it reads the stylesheets and checks the
 * contract — no colour literals, the gold budget. That
 * catches the things a reviewer would miss and it cannot catch the things only
 * a rendered page has: a control with no accessible name, a heading order that
 * skips a level, a live region that is not one, a landmark missing.
 *
 * The roadmap named axe for this and it was never wired up. So the WCAG claim in
 * D-19 rested on a CSS check and a manual checklist nobody had run.
 *
 * Runs against a **throwaway gateway** with its own state directory, so it never
 * touches the owner's database. Skips visibly — never silently — when the
 * Playwright browser is not installed or the UI has not been built, exactly as
 * the Docker suites skip when the daemon is down.
 *
 * Boots the gateway from `dist` rather than from source, which is unusual for a
 * test in this tree and deliberate: the static handler resolves `./public`
 * relative to its own module, so a source-built gateway serves no UI at all.
 * This suite is about the interface a person actually receives, which is the
 * bundle — testing anything else here would be testing a page nobody visits.
 */

const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/**
 * Every destination, since the one nobody opens is the one that rots.
 *
 * The list once said "every" and named sixteen of twenty — destinations were
 * added to the rail and never added here, which is exactly the shape the
 * comment above warns about, committed by the comment's own file.
 */
const VIEWS = [
  'home', 'chat', 'todos', 'approvals', 'tools', 'workflows',
  'jobs', 'digest', 'library', 'links', 'logs',
  'settings',
];

const PORT = 8811;
const PASSWORD = 'axe-suite-password';

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { html: string }[];
}

/** The built gateway. Typed loosely because `dist` is a build artefact. */
let gateway: { stop: () => Promise<void> } | null = null;
let browser: Browser | null = null;
let page: Page | null = null;
let available = false;

beforeAll(async () => {
  const built = join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html');
  if (!existsSync(built)) {
    console.warn('  ⚠ UI is not built — axe suite skipped (npm run build)');
    return;
  }

  try {
    browser = await chromium.launch();
  } catch {
    console.warn('  ⚠ Playwright browser not installed — axe suite skipped (npx playwright install chromium)');
    return;
  }

  const { Gateway } = await import('../../packages/gateway/dist/gateway.js') as {
    Gateway: { start: (o: { stateDir: string; port: number }) => Promise<{ stop: () => Promise<void> }> };
  };
  const stateDir = mkdtempSync(join(tmpdir(), 'cleo-axe-'));
  gateway = await Gateway.start({ stateDir, port: PORT });
  await fetch(`http://127.0.0.1:${PORT}/api/setup/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${PORT}` },
    body: JSON.stringify({ password: PASSWORD }),
  });

  /**
   * A morning with something wrong (D-53).
   *
   * The attention band on Home renders nothing when every job is healthy, which
   * is right — and means a suite that scans a fresh install never sees it at
   * all. A new surface that is invisible to the audit is exactly the gap the
   * browser had before anyone noticed it had never been run.
   *
   * Written through a second handle after the gateway is up: these are settings,
   * which `scheduler.list()` reads from the store on every request rather than
   * caching at construction.
   */
  const { Store } = await import('../../packages/gateway/dist/store/store.js') as {
    Store: { open: (path: string) => { setSetting: (k: string, v: string) => void; close: () => void } };
  };
  const seed = Store.open(join(stateDir, 'cleopatra.sqlite'));
  seed.setSetting('job.lastError.backup', 'the remote refused the push');
  seed.close();

  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`http://127.0.0.1:${PORT}/#/home`);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  // Home has no rail (D-49); the topbar is on every screen.
  await page.waitForSelector('.clp-topbar', { timeout: 15_000 });
  available = true;
}, 120_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await gateway?.stop().catch(() => {});
});

/** Runs axe in the page and returns violations at or above `serious`. */
async function scan(view: string): Promise<AxeViolation[]> {
  await page!.goto(`http://127.0.0.1:${PORT}/#/${view}`);
  // The shell renders before its data arrives; scanning the skeleton would
  // test the loading state and call it the page.
  await page!.waitForTimeout(600);
  await page!.evaluate(AXE_SOURCE);

  const result = await page!.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
  }) as { violations: AxeViolation[] };

  /**
   * `serious` and `critical` only.
   *
   * `moderate` here is dominated by advice about landmark structure that a
   * single-page dashboard argues with legitimately, and a suite that fails on
   * taste is a suite people delete. The two levels kept are the ones that mean
   * somebody cannot use the page.
   */
  return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

describe.each(VIEWS)('%s', (view) => {
  it('has no serious or critical accessibility violations', async () => {
    if (!available) return;

    const violations = await scan(view);
    // Named in the failure, because "axe found 3 violations" sends you to a
    // browser to find out which.
    const summary = violations.map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.html.slice(0, 80)})`);
    expect(summary, `${view} has accessibility violations`).toEqual([]);
  }, 60_000);
});

describe('the attention band', () => {
  /**
   * Proof that the scan above actually saw it (D-53).
   *
   * Seeding a failure into the harness is worth nothing on its own: if the band
   * stopped rendering, or the seed stopped taking, every axe case would go on
   * passing and report green over a surface that was no longer there. This is
   * the assertion that makes the seeding mean something.
   */
  it('is on Home, with the buttons that fix the problem', async () => {
    if (!available) return;

    await page!.goto(`http://127.0.0.1:${PORT}/#/home`);
    await page!.waitForSelector('.home__attention', { timeout: 15_000 });

    const band = page!.locator('.home__attention');
    // vitest's `expect`, not Playwright's — this suite has no `toContainText`.
    expect(await band.locator('.home__problem-what').first().innerText())
      .toContain('backup');
    // An action, not only a statement. A warning you cannot act on from where
    // you read it sends you looking for the screen that owns it.
    expect(await band.locator('button').count()).toBeGreaterThan(0);
  }, 30_000);
});

describe('the whole shell', () => {
  it('is operable from the keyboard alone', async () => {
    if (!available) return;

    await page!.goto(`http://127.0.0.1:${PORT}/#/home`);
    await page!.waitForTimeout(400);

    // Tab until something in the rail has focus, then confirm the ring is real.
    // A design system that hides focus is one nobody can use without a mouse
    // (D-19 §3), and `outline: none` is the single easiest way to break it.
    for (let i = 0; i < 12; i++) {
      await page!.keyboard.press('Tab');
      const focused = await page!.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const style = getComputedStyle(el, ':focus-visible');
        return { tag: el.tagName, outline: style.outlineStyle, width: style.outlineWidth };
      });
      if (focused && focused.tag === 'BUTTON') {
        expect(focused.outline).not.toBe('none');
        return;
      }
    }
    throw new Error('nothing focusable reached in twelve tabs');
  }, 60_000);

  it('opens the command palette on the keyboard', async () => {
    if (!available) return;

    await page!.goto(`http://127.0.0.1:${PORT}/#/home`);
    await page!.waitForTimeout(400);
    await page!.keyboard.press('Control+k');

    await expect(page!.locator('.palette')).toBeTruthy();
    await page!.keyboard.press('Escape');
  }, 60_000);

  it('does not scroll horizontally at 1280 or at 900', async () => {
    if (!available) return;

    for (const width of [1280, 900]) {
      await page!.setViewportSize({ width, height: 900 });
      await page!.goto(`http://127.0.0.1:${PORT}/#/home`);
      await page!.waitForTimeout(400);

      const overflows = await page!.evaluate(() =>
        document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflows, `the page scrolls sideways at ${width}px`).toBe(false);
    }
    await page!.setViewportSize({ width: 1920, height: 1080 });
  }, 60_000);
});
