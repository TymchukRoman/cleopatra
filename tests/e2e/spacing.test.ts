import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { seedPreview, type Preview } from './support/preview.js';

/**
 * NOTHING TOUCHES THE EDGE.
 *
 * The design system's `.clp-card` is a *surface*, not a container: it sets a
 * background, a border and a radius, and no padding at all. Padding is meant to
 * come from `.clp-card__head` / `__body` / `__foot`.
 *
 * Every card this product builds by hand therefore starts with none, and we have
 * been remembering to add it case by case — and forgetting. Home's activity card
 * had its rows flush against the border for as long as it existed.
 *
 * A static check cannot see this: the padding may legitimately come from the
 * card, from a padded header, or from rows that bleed to the edge on purpose.
 * What can be checked is the thing the eye actually objects to — content whose
 * box touches its container's box. So that is what this measures, in a real
 * browser, on every view.
 */

const GAP = 8;

/**
 * Every box with a visible edge.
 *
 * Not only cards: a chat bubble, an alert and the code block that carries an
 * approval payload all draw a border, and text against any of them is the same
 * mistake. The list is the set of things that paint a background or a border
 * and then hold content.
 */
const CONTAINERS = [
  '.clp-card', '.clp-frame__inner', '.palette',
  '.chat-msg', '.clp-alert', '.clp-code', '.clp-empty', '.workflow', '.review-card',
].join(', ');

let preview: Preview | null = null;
let browser: Browser | null = null;
let page: Page | null = null;
let available = false;

beforeAll(async () => {
  if (!existsSync(join(process.cwd(), 'packages', 'gateway', 'dist', 'public', 'index.html'))) {
    console.warn('  ⚠ UI is not built — spacing suite skipped (npm run build)');
    return;
  }
  try {
    browser = await chromium.launch();
  } catch {
    console.warn('  ⚠ Playwright browser not installed — spacing suite skipped');
    return;
  }

  preview = await seedPreview(8813);
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`${preview.url}/#/home`);
  await page.locator('input[type="password"]').fill(preview.password);
  await page.locator('input[type="password"]').press('Enter');
  // Home has no rail (D-49); the topbar is on every screen.
  await page.waitForSelector('.clp-topbar', { timeout: 15_000 });
  available = true;
}, 180_000);

afterAll(async () => {
  await page?.close().catch(() => {});
  await browser?.close().catch(() => {});
  await preview?.stop().catch(() => {});
});

/**
 * Every element whose box touches the box of the container it sits in.
 *
 * Measured on the *rendered* boxes rather than on the CSS, because that is what
 * is actually wrong when it is wrong, and because the padding may legitimately
 * be supplied by any of three different places.
 */
async function flushEdges(view: string): Promise<string[]> {
  const step = INTERACTIONS[view];
  await page!.goto(`${preview!.url}/#/${step ? step.view : view}`);
  await page!.waitForTimeout(700);

  if (step) {
    /**
     * Deliberately not swallowed.
     *
     * It used to be `.catch(() => {})`, and that turned this suite into one that
     * cannot fail for the reason it exists. When the tools accordion became a
     * page, `.tool-name` stopped matching — so both tool interactions spent
     * Playwright's full timeout finding nothing, then measured the *list* view
     * twice and reported green. A check whose target can be deleted without it
     * noticing is decoration.
     */
    await page!.locator(step.click).first().click({ timeout: 10_000 });
    await page!.waitForSelector(step.expect, { timeout: 10_000 });
    await page!.waitForTimeout(400);
  }

  return page!.evaluate(({ selector, gap }) => {
    const offenders: string[] = [];

    /**
     * Which of a box's edges are actually visible.
     *
     * A filled surface has all four: content against any of them reads as text
     * against a border. A box with only a rule down one side — the workflow's
     * gold left border — has exactly one, and content reaching the space where
     * its right edge would be is not a mistake, it is the absence of an edge.
     * Reasoning about this rather than keeping a list of exceptions is what
     * stops the check from being quietly weakened the first time it is wrong.
     */
    const visibleEdges = (el: HTMLElement): string[] => {
      const style = getComputedStyle(el);
      const filled = style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent';
      if (filled) return ['top', 'bottom', 'left', 'right'];

      return (['top', 'bottom', 'left', 'right'] as const).filter((side) => {
        const cap = side[0]!.toUpperCase() + side.slice(1);
        const width = parseFloat(style.getPropertyValue(`border-${side}-width`));
        const colour = style.getPropertyValue(`border${cap}Color`) || style.getPropertyValue(`border-${side}-color`);
        return width > 0 && colour !== 'rgba(0, 0, 0, 0)' && colour !== 'transparent';
      });
    };

    for (const card of document.querySelectorAll<HTMLElement>(selector)) {
      const outer = card.getBoundingClientRect();
      if (outer.width < 40 || outer.height < 20) continue;

      const edges = visibleEdges(card);
      if (edges.length === 0) continue;

      for (const child of Array.from(card.children) as HTMLElement[]) {
        const box = child.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;

        const touching: string[] = [];
        if (box.top - outer.top < gap) touching.push('top');
        if (outer.bottom - box.bottom < gap) touching.push('bottom');
        if (box.left - outer.left < gap) touching.push('left');
        if (outer.right - box.right < gap) touching.push('right');

        const sides = touching.filter((side) => edges.includes(side));
        if (sides.length === 0) continue;

        /**
         * Unless the child supplies the space itself.
         *
         * Which is legitimate and common: `.clp-card__head` carries the
         * system's own padding, and the row-based cards pad each row so a hover
         * highlight can reach the card's edge. What is never intended is text
         * sitting directly against a border.
         */
        const style = getComputedStyle(child);
        const own: Record<string, number> = {
          top: parseFloat(style.paddingTop),
          bottom: parseFloat(style.paddingBottom),
          left: parseFloat(style.paddingLeft),
          right: parseFloat(style.paddingRight),
        };
        const bare = sides.filter((side) => (own[side] ?? 0) < gap);
        if (bare.length === 0) continue;

        const name = `${child.tagName.toLowerCase()}.${[...child.classList].join('.') || '(no class)'}`;
        offenders.push(`${[...card.classList].join('.')} › ${name} [${bare.join(', ')}]`);
      }
    }
    return [...new Set(offenders)];
  }, { selector: CONTAINERS, gap: GAP });
}

/**
 * States that need a click to exist.
 *
 * A collapsed row hides exactly the content most likely to be unpadded — the
 * generated tool form and the code disclosure below it were both flush against
 * the card until someone opened one and looked.
 */
const INTERACTIONS: Record<string, { view: string; click: string; expect: string }> = {
  // A repository is a page now, with its sessions and the transcript of one.
  'a repo': { view: 'repos', click: '.repo-row__open', expect: '.repo-page' },
  // A tool is a page now, not a row that expands. The form, the inputs editor
  // and the program are all on it, so one interaction covers what took two.
  'a tool': { view: 'tools', click: '.tool-row__open', expect: '.tool-page' },
  'a project': { view: 'projects', click: '.project-card', expect: '.fact-add' },
};

const VIEWS = [
  'home', 'chat', 'approvals', 'search', 'projects', 'repos', 'tools',
  'tasks', 'jobs', 'watches', 'digest', 'library', 'memory', 'links', 'logs', 'settings',
  ...Object.keys(INTERACTIONS),
];

describe.each(VIEWS)('%s', (view) => {
  it('has nothing pressed against a card edge', async () => {
    if (!available) return;
    expect(await flushEdges(view), `${view}: content touching a container edge`).toEqual([]);
  }, 60_000);
});
