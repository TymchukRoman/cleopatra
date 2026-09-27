import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every `var(--token)` resolves to a token that exists (ledger #107).
 *
 * A custom property that is never defined does not fail, warn, or fall back —
 * the declaration is simply dropped and the element renders with nothing. That
 * is how `.act-reversible` came to have no background: it asked for
 * `var(--surface-1)`, and the scale is `--surface` / `--surface-2` /
 * `--surface-3` with no `-1` in it. Undo shipped transparent and no test, type
 * or build step had an opinion.
 *
 * The class of bug is worth more than the instance: a typo in a token name is
 * invisible in review, invisible in CI, and only visible to whoever happens to
 * open that screen in that state.
 */

const SRC = join(__dirname, '..', 'src');

/** Every stylesheet the app ships, including the vendored design system. */
function stylesheets(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) stylesheets(path, found);
    else if (entry.name.endsWith('.css')) found.push(path);
  }
  return found;
}

const files = existsSync(SRC) ? stylesheets(SRC) : [];

/**
 * Comments stripped before anything is parsed.
 *
 * A comment explaining a token names it, and a naive scan reads that as a
 * definition — which is not hypothetical: the comment recording *this* fix
 * mentions `--surface-1`, and without this line it re-defined the very token
 * the fix removed, turning the test green for the wrong reason.
 */
const css = files
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, ' ');

/**
 * Names defined anywhere — the token files, a component sheet, or a selector
 * that sets one locally (`.orb { --orb-hue: … }`), which is a legitimate
 * pattern here and must not read as missing.
 */
function defined(text: string): Set<string> {
  return new Set([...text.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]!));
}

/**
 * Names a stylesheet *depends* on — that is, read with no fallback.
 *
 * `var(--ch, var(--chamfer))` and `var(--val, 50%)` are optional overrides: the
 * design system leaves them undefined on purpose and a caller sets them per
 * element. Undefined is their normal state, and flagging them would train
 * whoever runs this to ignore it.
 *
 * `var(--x)` with nothing after it is the opposite: if `--x` does not exist the
 * declaration is dropped and the element renders with nothing.
 */
function used(text: string): Set<string> {
  return new Set(
    [...text.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)\s*([,)])/g)]
      .filter((m) => m[2] === ')')
      .map((m) => m[1]!),
  );
}

describe('the design tokens', () => {
  it('finds stylesheets to check, so a passing run means something', () => {
    // Without this, a bad path makes every assertion below vacuously true.
    expect(files.length).toBeGreaterThan(3);
    expect(css.length).toBeGreaterThan(10_000);
  });

  it('defines every token any stylesheet reads', () => {
    const missing = [...used(css)].filter((name) => !defined(css).has(name)).sort();

    /**
     * Named in the failure, not counted. "3 missing tokens" sends the reader
     * back to the console; the names send them to the line.
     */
    expect(missing, `used but never defined: ${missing.join(', ')}`).toEqual([]);
  });

  it('sets tokens through the scale that exists', () => {
    /**
     * The specific trap, pinned. `--surface-1` reads as the obvious first step
     * of a scale and is not in it, so the mistake is one an author makes by
     * analogy rather than by carelessness — which is why the general check
     * above is not enough on its own to explain what went wrong.
     */
    const surfaces = [...defined(css)].filter((n) => /^--surface/.test(n)).sort();
    expect(surfaces).toEqual(['--surface', '--surface-2', '--surface-3']);
    expect(css).not.toContain('var(--surface-1)');
  });
});
