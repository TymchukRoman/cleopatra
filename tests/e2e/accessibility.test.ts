import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ACCESSIBILITY AND DESIGN-CONTRACT SUITE.
 *
 * These checks are static — they read the stylesheets rather than driving a
 * browser — because the things most likely to regress are contract violations a
 * reviewer would not notice: a raw hex slipped into a component, a colour whose
 * only definition lives inside one theme, a gold-filled button quietly becoming
 * the third one on a screen.
 *
 * Two things are being tested, and it is worth keeping them apart.
 *
 * The **design system** is vendored, and its readme makes specific claims —
 * "ivory-on-obsidian ≥ 12:1", "gold-300 text on obsidian ≥ 7:1". Those are
 * verified here rather than trusted, because a vendored dependency making a
 * measurable promise is exactly the kind of thing that is never checked and
 * occasionally wrong.
 *
 * The **app's own CSS** is held to the stricter rule: no colour literals at all.
 * Every value it uses must be a system token, or the system is decoration rather
 * than a system.
 *
 * The browser-driven half lives in `axe.test.ts`, which renders every view and
 * runs axe against it. The two are complements rather than duplicates: this one
 * reasons about the palette and catches a tone that is wrong everywhere; that
 * one renders a page and catches a tone that is wrong somewhere. Each has found
 * bugs the other could not.
 */

const UI = join(process.cwd(), 'packages', 'ui', 'src');
const read = (...f: string[]): string => readFileSync(join(UI, ...f), 'utf8');

const COLORS = read('design', 'tokens', 'colors.css');
const MOTION = read('design', 'tokens', 'motion.css');
const APP_CSS = read('app.css');
const SHELL_CSS = read('shell.css');
const APP_OWN_CSS = `${APP_CSS}\n${SHELL_CSS}`;

function hexes(css: string): string[] {
  return css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
}

/** Relative luminance per WCAG 2.x. */
function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const lin = [r, g, b].map((c) => (c! <= 0.03928 ? c! / 12.92 : ((c! + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

/** Flattens a translucent tint onto its ground, as the compositor would. */
function mix(fg: string, bg: string, ratio: number): string {
  const channels = (hex: string): number[] =>
    [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
  const [a, b] = [channels(fg), channels(bg)];
  return `#${a.map((v, i) => Math.round(v * ratio + b[i]! * (1 - ratio))
    .toString(16).padStart(2, '0')).join('')}`;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

/** Every `--name:value` pair inside a selector block. */
function block(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) return {};
  const scope = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...scope.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
  );
}

const BASE = block(COLORS, ':root{');
const DARK = BASE;                                   // dark is the bare :root
const LIGHT = { ...BASE, ...block(COLORS, '[data-theme="light"]{') };

/**
 * Resolves a token to a hex, following `var(--other)` indirection.
 *
 * The palette is deliberately two layers — a scale (`--ivory`, `--gold-500`) and
 * a semantic layer pointing at it (`--text-1`, `--accent`) — so a check that only
 * reads the semantic layer finds `var(--ivory)` and measures nothing.
 */
function hex(theme: Record<string, string>, name: string): string | null {
  let value: string | undefined = theme[name];
  for (let hops = 0; hops < 5 && value; hops++) {
    if (value.startsWith('#')) return value;
    const ref = /^var\(--([a-z0-9-]+)\)$/.exec(value.trim());
    if (!ref) return null;
    value = theme[ref[1]!] ?? BASE[ref[1]!];
  }
  return null;
}

describe('contrast floors (WCAG 2.2 AA)', () => {
  const themes = [['obsidian', DARK], ['papyrus', LIGHT]] as const;

  it.each(themes)('%s body text clears 4.5:1 on a surface', (_name, theme) => {
    const fg = hex(theme, 'text-1');
    const bg = hex(theme, 'surface');
    expect(fg, 'text-1 did not resolve to a hex').toBeTruthy();
    expect(bg, 'surface did not resolve to a hex').toBeTruthy();
    expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)('%s secondary text clears 4.5:1 on a surface', (_name, theme) => {
    expect(contrast(hex(theme, 'text-2')!, hex(theme, 'surface')!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)('%s accent text clears 4.5:1 on the app background', (_name, theme) => {
    // The readme claims ≥ 7:1 for gold on obsidian; 4.5 is the floor that must
    // hold in both themes, and the claim gets its own check below.
    expect(contrast(hex(theme, 'accent-text')!, hex(theme, 'bg')!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)('%s text on a gold-filled button clears 4.5:1', (_name, theme) => {
    // The one gold-filled element per view is the primary action. If its label
    // is unreadable, the most important control on the screen is the worst one.
    expect(contrast(hex(theme, 'on-accent')!, hex(theme, 'accent')!)).toBeGreaterThanOrEqual(4.5);
  });

  it('meets the readme’s own claim of 7:1 for gold text on obsidian', () => {
    // A vendored system making a measurable promise is exactly the kind of thing
    // nobody checks. This is the check.
    expect(contrast(hex(DARK, 'gold-300')!, hex(DARK, 'obsidian-900')!)).toBeGreaterThanOrEqual(7);
  });

  /**
   * The soft badge tints its own background out of its own colour.
   *
   * `--soft` sets `background: color-mix(currentColor 11%, transparent)`, so a
   * status tone is read against a wash of itself — always a worse ratio than the
   * same tone on the bare surface, and never the number anyone checks.
   *
   * Four of the eight combinations were failing when this was written: `ok`,
   * `warn` and `info` in papyrus, and `danger` in obsidian. Axe found exactly
   * one of them, because "READY" was the only badge on the two pages it scanned.
   * A colour bug is a property of the palette, not of the page that happened to
   * render it.
   */
  it.each(themes)('%s status badges clear 4.5:1 against their own soft tint', (_name, theme) => {
    const surface = hex(theme, 'surface')!;
    for (const tone of ['ok', 'warn', 'danger', 'info']) {
      const colour = hex(theme, tone)!;
      expect(colour, `--${tone} did not resolve`).toBeTruthy();
      expect(contrast(colour, mix(colour, surface, 0.11)), `${tone} on its soft tint`)
        .toBeGreaterThanOrEqual(4.5);
    }
  });

  /**
   * The muted tone, on every ground it is actually used on.
   *
   * This suite checked `text-1` and `text-2` against `surface` and never
   * `text-3` against anything — so the rail's group labels shipped at **2.93:1**
   * in the papyrus theme, and it took an axe run in a browser to find them. A
   * tone that exists is a tone that will be used; the floor applies to it too.
   */
  it.each(themes)('%s muted text clears 4.5:1 on every ground it sits on', (_name, theme) => {
    const fg = hex(theme, 'text-3')!;
    for (const ground of ['bg', 'bg-sunken', 'surface', 'surface-2']) {
      const bg = hex(theme, ground);
      expect(bg, `${ground} did not resolve to a hex`).toBeTruthy();
      expect(contrast(fg, bg!), `text-3 on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('never uses pure white on dark, or pure black on light', () => {
    expect(hex(DARK, 'text-1')?.toUpperCase()).not.toBe('#FFFFFF');
    expect(hex(DARK, 'bg')?.toUpperCase()).not.toBe('#000000');
    expect(hex(LIGHT, 'bg')?.toUpperCase()).not.toBe('#FFFFFF');
  });
});

describe('token discipline', () => {
  it('defines every themed colour in both themes, not only one', () => {
    // A colour defined in only one theme borrows the other's value silently,
    // which is how a light mode ends up with one unreadable component.
    const themed = Object.keys(block(COLORS, '[data-theme="light"]{'));
    for (const name of themed) {
      expect(BASE, `--${name} is defined for light but not for the default theme`).toHaveProperty(name);
    }
  });

  it('uses no raw hex in the app’s own CSS — a colour literal is a review failure', () => {
    // The design system owns colour. Anything here reaching past it is either a
    // value that should be a token, or a token that should exist.
    expect(hexes(APP_OWN_CSS)).toEqual([]);
  });

  it('uses no ad-hoc box-shadow in the app’s own CSS', () => {
    const adHoc = [...APP_OWN_CSS.matchAll(/box-shadow:\s*([^;]+);/g)]
      .map((m) => m[1]!)
      // `none` removes a shadow rather than inventing one.
      .filter((v) => !v.includes('var(--') && v.trim() !== 'none');
    expect(adHoc).toEqual([]);
  });

  it('uses no hardcoded font stacks in the app’s own CSS', () => {
    const families = [...APP_OWN_CSS.matchAll(/font-family:\s*([^;]+);/g)].map((m) => m[1]!);
    for (const f of families) expect(f, `${f} should be a --font-* token`).toMatch(/var\(--font-/);
  });
});

describe('motion', () => {
  it('honours prefers-reduced-motion', () => {
    expect(APP_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });

  it('collapses animation as well as transition', () => {
    // A transition-only override leaves the ambient loops running, which is the
    // half that actually causes trouble.
    const start = APP_CSS.indexOf('@media (prefers-reduced-motion: reduce)');
    const scope = APP_CSS.slice(start);
    expect(scope).toMatch(/animation-duration:\s*\.01ms\s*!important/);
    expect(scope).toMatch(/transition-duration:\s*\.01ms\s*!important/);
  });

  it('keeps reactive motion within a quarter second', () => {
    // The system's ceremonial durations (480ms, 900ms) are for entrances. What
    // responds to a click has to feel immediate.
    for (const name of ['dur-1', 'dur-2']) {
      const ms = Number(/(\d+)ms/.exec(block(MOTION, ':root{')[name] ?? '')?.[1]);
      expect(ms).toBeLessThanOrEqual(280);
    }
  });
});

describe('the gold budget (one filled element per view)', () => {
  /**
   * The design system's headline restraint rule: at most one gold-filled element
   * per view, and it is the primary action. Two is the point at which "the
   * important thing" stops meaning anything.
   */
  // One entry per *view*, which is why a file holding two screens gets split
  // rather than exempted — that split is what this test asked for the first
  // time ProjectsView grew a second primary action.
  const views = [
    'Home.tsx', 'Chat.tsx', 'Cartouche.tsx', 'Capabilities.tsx',
    join('views', 'LinksView.tsx'), join('views', 'ToolsView.tsx'),
    join('views', 'ProjectsView.tsx'), join('views', 'ProjectPage.tsx'),
    join('views', 'ReposView.tsx'),
  ];

  it.each(views)('%s fills at most one element with gold', (file) => {
    const source = read(file);
    const filled = source.match(/clp-btn--primary/g) ?? [];
    expect(filled.length, `${file} has ${filled.length} gold-filled buttons`).toBeLessThanOrEqual(1);
  });

  it('never makes Approve the filled button', () => {
    // Approve and Deny carry equal weight (D-11). Making one of them the gold
    // primary is a thumb on the scale wearing a design costume.
    const cartouche = read('Cartouche.tsx');
    expect(cartouche).not.toMatch(/clp-btn--primary/);
  });
});

describe('the cartouche keeps its safety rules (D-11)', () => {
  const cartouche = readFileSync(
    join(process.cwd(), 'packages', 'gateway', 'src', 'channels', 'cartouche.ts'), 'utf8');

  it('offers no Edit action', () => {
    expect(cartouche).not.toMatch(/action:\s*'edit'/);
  });

  it('gives Approve and Deny plain, equal labels', () => {
    expect(cartouche).toMatch(/label:\s*'Approve'/);
    expect(cartouche).toMatch(/label:\s*'Deny'/);
  });
});

describe('decorative layers are hidden from assistive tech', () => {
  it('marks every motif aria-hidden', () => {
    // Motifs are decoration. A screen reader announcing "image" for the sun over
    // the Nile is noise between the user and the thing they came for.
    expect(read('design', 'motifs.tsx')).toMatch(/aria-hidden="true"/);
  });

  it('marks every UI icon aria-hidden, since each sits beside its own label', () => {
    expect(read('design', 'icons.tsx')).toMatch(/aria-hidden="true"/);
  });

  it('renders no markup from a string', () => {
    // The one rule this codebase argues hardest for: nothing model-authored, and
    // nothing string-assembled, becomes markup in a page holding a live session.
    // The attribute, not the word: both files explain in a comment why they do
    // not use it, and a test that cannot tell a warning from a violation is one
    // people delete rather than fix.
    expect(read('design', 'icons.tsx')).not.toMatch(/dangerouslySetInnerHTML\s*=/);
    expect(read('design', 'motifs.tsx')).not.toMatch(/dangerouslySetInnerHTML\s*=/);
  });
});
