import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  CivilDay, Frieze, GlyphMark, HerCartouche, HER_NAME_READ, Nilometer, Numerals, Shabti,
} from '../src/ui/marks.js';
import { FLOOD, HER_NAME, floodForStatus } from '../src/ui/egypt.js';
import { GLYPHS } from '../src/design/glyphs.js';

const html = (node: React.ReactElement): string => renderToStaticMarkup(node);

/**
 * The ornaments, checked for the two ways an ornament goes wrong.
 *
 * One: it stops being decoration and starts making a claim — a gauge that
 * asserts a number nobody measured, a mark that looks like a button. Two: it
 * silently renders nothing, which is the failure mode ornament is uniquely
 * prone to, because nobody files a bug about a missing flourish they never knew
 * was meant to be there.
 */

describe('her cartouche', () => {
  it('draws every one of the eleven signs', () => {
    const out = html(<HerCartouche />);
    // Eleven signs plus the rope and its knot.
    expect((out.match(/<path/g) ?? []).length).toBe(HER_NAME.length + 1);
    expect(out).toContain('<rect');
  });

  it('reads as the transliteration Egyptologists write', () => {
    // The egg is a determinative, not a sound, so it contributes nothing here.
    expect(HER_NAME_READ).toBe('q-l-i-w-p-ꜣ-d-r-ꜣ-t');
  });
});

describe('the nilometer', () => {
  it('puts the water higher for a better reading', () => {
    const height = (step: (typeof FLOOD)[number]): number => {
      const out = html(<Nilometer step={step} />);
      // The water line is the one path with the water class on it.
      const water = /class="nilometer__water" d="M[\d.]+ ([\d.]+)/.exec(out);
      expect(water, 'no water line drawn').toBeTruthy();
      return Number(water![1]);
    };
    // Smaller y is higher up the shaft.
    expect(height(FLOOD.at(-1)!)).toBeLessThan(height(FLOOD[0]!));
  });

  it('reads a spent window as famine and a fine one as plenty', () => {
    expect(floodForStatus('rejected').name).toBe('famine');
    expect(floodForStatus('allowed_warning').name).toBe('hunger');
    expect(floodForStatus('allowed').cubits).toBeGreaterThan(15);
    // Overage is real information and shows as a lower reading, not a lie.
    expect(floodForStatus('allowed', true).cubits)
      .toBeLessThan(floodForStatus('allowed', false).cubits);
  });

  it('is hidden from assistive technology, because the words beside it are not', () => {
    expect(html(<Nilometer step={FLOOD[2]!} />)).toContain('aria-hidden="true"');
  });
});

describe('the numerals', () => {
  it('draws one mark per thing, the way the system worked', () => {
    // 23 is two heel bones and three strokes: five marks, no positional trick.
    expect((html(<Numerals n={23} />).match(/<path/g) ?? []).length).toBe(5);
  });

  it('renders nothing for a number the system could not write', () => {
    expect(html(<Numerals n={0} />)).toBe('');
  });
});

describe('the marks in general', () => {
  it('never claims to be a control', () => {
    for (const out of [
      html(<HerCartouche />), html(<Shabti />), html(<Frieze />),
      html(<Numerals n={7} />), html(<GlyphMark name="ankh" />),
    ]) {
      expect(out).toContain('aria-hidden="true"');
      expect(out).not.toContain('<button');
      expect(out).not.toContain('role="img"');
    }
  });

  it('gives a glyph its gloss, so hovering one is worth doing', () => {
    expect(html(<GlyphMark name="wedjat" />)).toContain('<title>Wedjat —');
  });

  it('renders nothing at all for a sign that does not exist', () => {
    // The reason the guard below exists: this failure is completely silent.
    expect(html(<GlyphMark name="nonesuch" />)).toBe('');
  });
});

describe('the civil day', () => {
  it('names a month on an ordinary day', () => {
    expect(html(<CivilDay at={new Date(Date.UTC(2026, 0, 15))} />)).toContain('Peret');
  });

  it('names a god on one of the five days that have no month', () => {
    const out = html(<CivilDay at={new Date(Date.UTC(2026, 8, 9))} />);
    expect(out).toContain('Isis');
  });
});

/**
 * Every `mark="…"` in the app names a sign that exists.
 *
 * `GlyphMark` returns null for an unknown name, which is the right behaviour —
 * a missing ornament must never be a blank screen — and is exactly why a typo
 * would never be noticed. `mark="wedjatt"` renders nothing, forever, and the
 * empty state just looks slightly plainer than intended.
 *
 * This is the same shape as the token test next door: a name that resolves to
 * nothing is invisible in review, invisible in the type system, and visible
 * only to whoever opens that screen in that state.
 */
describe('the marks the views ask for', () => {
  const SRC = join(__dirname, '..', 'src');

  function sources(dir: string, found: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) sources(path, found);
      else if (entry.name.endsWith('.tsx')) found.push(path);
    }
    return found;
  }

  const asked = sources(SRC).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/\bmark="([a-z]+)"/g)]
      .map((m) => ({ file, name: m[1]! })));

  it('finds the marks to check, so a passing run means something', () => {
    expect(asked.length).toBeGreaterThan(4);
  });

  it('names a sign that exists, every time', () => {
    const known = new Set(GLYPHS.map((g) => g.name));
    for (const use of asked) {
      expect(known.has(use.name), `${use.file} asks for a sign called "${use.name}"`).toBe(true);
    }
  });
});
