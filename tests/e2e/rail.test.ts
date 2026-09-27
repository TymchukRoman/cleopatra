import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * NO DESTINATION IS EVER OFF THE BOTTOM OF THE RAIL.
 *
 * The rail grew to twenty-one destinations and nothing was watching its height.
 * It has `overflow: visible` inside `.app { overflow: hidden }`, so the tail was
 * not scrolled, it was **cut off** — and `.clp-sidenav__foot { margin-top: auto }`
 * collapses to zero the moment there is no free space, which means Sign out was
 * the first thing to go. Measured before this suite existed:
 *
 * | viewport  | needed | had  | unreachable                              |
 * |-----------|--------|------|------------------------------------------|
 * | 1920×1080 | 960    | 1080 | —                                        |
 * | 1536×864  | 960    | 864  | Logs, Settings, Sign out                 |
 * | 1440×900  | 960    | 900  | Settings, Sign out                       |
 * | 1366×768  | 960    | 768  | Memory, Links, Logs, Settings, Sign out  |
 *
 * On an ordinary laptop there was no way to reach Settings or sign out with a
 * mouse. `g ,` still worked, which is why it went unnoticed — a keystroke is not
 * a fix for a control nobody can see.
 *
 * A static check cannot catch this. The rail's height is the sum of twenty-one
 * rendered rows, three group labels and the brand, against a viewport, and only
 * a browser knows any of those numbers. So this suite measures the rendered
 * boxes, at the sizes people actually have.
 *
 * Skips visibly — never silently — when Playwright or the built UI is missing,
 * exactly as the other browser suites do.
 */

/**
 * The sizes that matter, smallest last.
 *
 * 1366×768 is still the second most common laptop panel in the world and is the
 * one this bug was worst on. 1536×864 is a 1920 panel at the 125% scaling
 * Windows sets by default, which is why it is here and why "it looks fine on my
 * monitor" was not evidence of anything.
 */
const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1536, height: 864 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
];

/**
 * The height at and above which the rail must not need to scroll at all.
 *
 * 864 rather than 900, because 864 is what a 1920 panel gives you at the 125%
 * scaling Windows sets by default — the most common desk in the world, and one
 * the rail was clipping five destinations off before this suite existed.
 */
const FITS_AT_LEAST = 864;

let preview: Preview | null = null;
let browser: Browser | null = null;
let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — rail suite skipped (npm run build)');
    return;
  }
  try {
    browser = await chromium.launch();
  } catch {
    console.warn('  ⚠ Playwright browser not installed — rail suite skipped');
    return;
  }
  preview = await seedPreview(8817);
  available = true;
}, 180_000);

afterAll(async () => {
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

interface Row {
  label: string;
  /** Inside the rail's own box where it sits now, with nothing scrolled. */
  visible: boolean;
  /** Inside the rail's own box once its scroll container has been asked. */
  reachable: boolean;
}

/**
 * Every rail row, measured twice: as it lands, and after being scrolled to.
 *
 * The two numbers are the whole point. A row that is not `visible` but is
 * `reachable` is a rail that scrolls — acceptable on a short screen. A row that
 * is not `reachable` is a destination that exists and cannot be clicked, which
 * is the bug.
 */
async function railRows(view: string, viewport: { width: number; height: number }): Promise<Row[]> {
  const page = await browser!.newPage({ viewport });
  try {
    await page.goto(`${preview!.url}/#/${view}`);
    await page.locator('input[type="password"]').fill(preview!.password);
    await page.locator('input[type="password"]').press('Enter');
    await page.waitForSelector('.clp-sidenav', { timeout: 15_000 });
    // The rail scrolls its active row into view on arrival; let that settle
    // before measuring, or the first reading is of a layout mid-flight.
    await page.waitForTimeout(400);

    return await page.evaluate(() => {
      const nav = document.querySelector('.clp-sidenav')!;
      const items = [...nav.querySelectorAll('.clp-sidenav__item')] as HTMLElement[];

      /**
       * Measured against the box that actually clips the row, not against the
       * rail.
       *
       * This is the mistake that made the first draft of this suite pass while
       * twelve pixels hung off the bottom of the list. `getBoundingClientRect`
       * reports where a row *is laid out*, and a row clipped by a scroll
       * container is laid out exactly where it would be if nothing clipped it —
       * still inside the rail's box, behind the foot, invisible. So the
       * reference has to be the scrolling parent for the rows that scroll, and
       * the rail for the two pinned in the foot.
       */
      const clipper = (el: HTMLElement): Element =>
        el.closest('.clp-sidenav__scroll') ?? nav;

      const within = (el: HTMLElement): boolean => {
        const box = el.getBoundingClientRect();
        const edge = clipper(el).getBoundingClientRect();
        // Half a pixel of slack: sub-pixel layout is not a clipped control.
        return box.top >= edge.top - 0.5 && box.bottom <= edge.bottom + 0.5;
      };

      const seen = items.map((el) => ({ label: el.textContent!.trim(), visible: within(el) }));
      return seen.map((row, i) => {
        const el = items[i]!;
        el.scrollIntoView({ block: 'nearest' });
        return { ...row, reachable: within(el) };
      });
    });
  } finally {
    await page.close().catch(() => {});
  }
}

describe('the rail', () => {
  for (const viewport of VIEWPORTS) {
    const size = `${viewport.width}×${viewport.height}`;

    it(`leaves no destination unreachable at ${size}`, async () => {
      if (!available) return;
      const rows = await railRows('jobs', viewport);
      expect(rows.length).toBeGreaterThan(9);
      const lost = rows.filter((r) => !r.reachable).map((r) => r.label);
      expect(lost, `cut off the bottom of the rail at ${size}`).toEqual([]);
    }, 120_000);

    it(`keeps Settings and Sign out on screen at ${size}`, async () => {
      // The two ways out of a screen you are stuck on. They are pinned to the
      // foot rather than sitting at the end of a list precisely so that no
      // number of destinations above them can ever push them off.
      if (!available) return;
      const rows = await railRows('jobs', viewport);
      for (const label of ['Settings', 'Sign out']) {
        const row = rows.find((r) => r.label === label);
        expect(row, `${label} is not in the rail at all`).toBeDefined();
        expect(row!.visible, `${label} needs scrolling to reach at ${size}`).toBe(true);
      }
    }, 120_000);

    if (viewport.height >= FITS_AT_LEAST) {
      it(`does not need to scroll at all at ${size}`, async () => {
        /**
         * The density guard, and it is meant to stop you.
         *
         * If this fails because a destination was added, the answer is not to
         * relax it — it is that the rail is full at the size most people use,
         * and the next destination costs something. Merge two, or decide the
         * rail scrolls on a laptop too, and change this deliberately.
         */
        if (!available) return;
        const rows = await railRows('jobs', viewport);
        const hidden = rows.filter((r) => !r.visible).map((r) => r.label);
        expect(hidden, `the rail scrolls at ${size} — it is out of room`).toEqual([]);
      }, 120_000);
    }
  }

  it('scrolls the screen you are on into view when it has to', async () => {
    // Landing on the last destination of a rail that scrolls, and being shown
    // the top of the rail, is a dashboard that cannot tell you where you are.
    if (!available) return;
    const rows = await railRows('logs', { width: 1366, height: 768 });
    const active = rows.find((r) => r.label === 'Logs');
    expect(active?.visible, 'the active destination is off-screen in its own rail').toBe(true);
  }, 120_000);
});
