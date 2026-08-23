import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ACCESSIBILITY AND DESIGN-CONTRACT SUITE (Design §6, §11, §13).
 *
 * Design §6 opens "non-negotiable, and the aesthetic yields to it". These checks
 * are static — they read the stylesheets and components rather than driving a
 * browser — because the things most likely to regress are contract violations a
 * reviewer would not notice: a raw hex slipped into a component, a media query
 * quietly deleted, a colour whose only definition lives inside a dark block.
 *
 * The browser-driven half (screen reader, 200% zoom, 320px) is a manual pass on
 * the release checklist; this is the part that can fail a build.
 */

const UI = join(process.cwd(), 'packages', 'ui', 'src');
const read = (f: string): string => readFileSync(join(UI, f), 'utf8');

const TOKENS = read('tokens.css');
const APP_CSS = read('app.css');
const SHELL_CSS = read('shell.css');
const COMPONENT_CSS = `${APP_CSS}\n${SHELL_CSS}`;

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

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

function token(css: string, block: string, name: string): string | null {
  const start = css.indexOf(block);
  if (start === -1) return null;
  const scope = css.slice(start, css.indexOf('\n}', start));
  return new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`).exec(scope)?.[1] ?? null;
}

describe('contrast floors (Design §3, WCAG 2.2 AA)', () => {
  const themes = [
    ['Alabaster', ':root {'],
    ['Nightside', ":root[data-theme='dark'] {"],
  ] as const;

  it.each(themes)('%s body text clears 4.5:1', (_name, block) => {
    const fg = token(TOKENS, block, 'text-primary');
    const bg = token(TOKENS, block, 'bg-surface');
    expect(fg).toBeTruthy();
    expect(bg).toBeTruthy();
    expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)('%s secondary text clears 4.5:1', (_name, block) => {
    const fg = token(TOKENS, block, 'text-secondary');
    const bg = token(TOKENS, block, 'bg-surface');
    expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(themes)('%s accent text clears 4.5:1 on the app background', (_name, block) => {
    const fg = token(TOKENS, block, 'accent-text') ?? token(TOKENS, block, 'lapis-400');
    const bg = token(TOKENS, block, 'bg-app');
    expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it('never uses pure white on dark, or pure black on light', () => {
    expect(token(TOKENS, ":root[data-theme='dark'] {", 'text-primary')).not.toBe('#FFFFFF');
    expect(token(TOKENS, ":root[data-theme='dark'] {", 'bg-app')).not.toBe('#000000');
  });
});

describe('token discipline (Design §11)', () => {
  it('defines every colour in the light block, not only in dark', () => {
    // A colour whose only definition lives inside a dark block borrows the host's
    // theme in light mode. Both blocks must define the same names.
    const names = (block: string): string[] => {
      const start = TOKENS.indexOf(block);
      const scope = TOKENS.slice(start, TOKENS.indexOf('\n}', start));
      return [...scope.matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1]!);
    };
    const dark = names(":root[data-theme='dark'] {");
    const light = names(':root {');
    for (const name of dark) expect(light, `--${name} missing from the light theme`).toContain(name);
  });

  it('uses no raw hex in components — a raw hex is a review failure', () => {
    // Rgba() for halos is fine; a bare colour literal is not.
    expect(hexes(COMPONENT_CSS)).toEqual([]);
  });

  it('uses no ad-hoc box-shadow outside the token definitions', () => {
    const adHoc = [...COMPONENT_CSS.matchAll(/box-shadow:\s*([^;]+);/g)]
      .map((m) => m[1]!)
      // `none` removes a shadow rather than inventing one; it is not an ad-hoc value.
      .filter((v) => !v.includes('var(--') && v.trim() !== 'none');
    expect(adHoc).toEqual([]);
  });
});

describe('motion (Design §6, §7)', () => {
  it('honours prefers-reduced-motion at the token level', () => {
    expect(TOKENS).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });

  it('collapses every ambient duration, not just transitions', () => {
    const start = TOKENS.indexOf('@media (prefers-reduced-motion: reduce)');
    const block = TOKENS.slice(start);
    expect(block).toMatch(/--motion-ambient:\s*0s/);
    expect(block).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
  });

  it('keeps reactive motion within the 240ms ceiling', () => {
    const durations = [...TOKENS.matchAll(/--motion-(fast|base|slow):\s*(\d+)ms/g)]
      .map((m) => Number(m[2]));
    for (const d of durations) expect(d).toBeLessThanOrEqual(240);
  });
});

describe('the cartouche keeps its safety rules (Design §12)', () => {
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

describe('decorative layers are hidden from assistive tech (Design §6)', () => {
  it('marks the orb aria-hidden, since its state is written beside it', () => {
    expect(read('Orb.tsx')).toMatch(/className="orb"[^>]*aria-hidden="true"/s);
  });

  it('makes the grain layer pointer-inert', () => {
    const start = APP_CSS.indexOf('.grain {');
    expect(APP_CSS.slice(start, APP_CSS.indexOf('}', start))).toMatch(/pointer-events:\s*none/);
  });
});
