import { describe, it, expect } from 'vitest';
import { duplicates } from '../src/library/duplicates.js';

/**
 * The same document, kept twice (D-114).
 *
 * Nothing notices that the bank statement was filed in January and again in
 * March under a different name. The Library grows and the duplicate is only ever
 * found by a person scrolling.
 *
 * The claim under test: **it proposes, it never removes.** A file wrongly called
 * a duplicate and deleted is unrecoverable, and the whole point of the Library
 * is that it is the place things are safe. So this returns candidates, ranked by
 * how sure it is, and the owner decides.
 */

const file = (path: string, bytes: number, text = ''): {
  path: string; name: string; bytes: number; text: string; modifiedAt: string;
} => ({
  path,
  name: path.split('/').at(-1)!,
  bytes,
  text,
  modifiedAt: '2026-01-01T00:00:00.000Z',
});

describe('finding the same thing twice', () => {
  it('pairs two files with identical text', () => {
    /**
     * The only judgement worth calling certain. Same bytes could be a
     * coincidence; the same several thousand characters is the same document.
     */
    const found = duplicates([
      file('a/statement.pdf', 1200, 'Account summary for March'),
      file('b/march-statement.pdf', 1200, 'Account summary for March'),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]!.sure).toBe('certain');
    expect(found[0]!.paths.sort()).toEqual(['a/statement.pdf', 'b/march-statement.pdf']);
  });

  it('pairs two files with the same name in different folders', () => {
    const found = duplicates([
      file('a/statement.pdf', 1200),
      file('b/statement.pdf', 4000),
    ]);
    expect(found[0]!.sure).toBe('maybe');
  });

  it('pairs two identical sizes of the same kind as a maybe, not a certainty', () => {
    // A coincidence at 1200 bytes is entirely possible, so it is offered and
    // not asserted.
    const found = duplicates([file('a/x.pdf', 1200), file('b/y.pdf', 1200)]);
    expect(found[0]!.sure).toBe('maybe');
  });

  it('does not pair two empty files', () => {
    // Every empty file matches every other one, which would bury the real
    // findings under noise on the first run.
    expect(duplicates([file('a/x.pdf', 0), file('b/y.pdf', 0)])).toEqual([]);
  });

  it('does not pair different kinds that happen to be the same size', () => {
    expect(duplicates([file('a/x.pdf', 1200), file('b/y.png', 1200)])).toEqual([]);
  });

  it('groups three copies into one finding, not three pairs', () => {
    const found = duplicates([
      file('a/s.pdf', 10, 'same'), file('b/s.pdf', 10, 'same'), file('c/s.pdf', 10, 'same'),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]!.paths).toHaveLength(3);
  });

  it('puts what it is sure about first', () => {
    const found = duplicates([
      file('a/x.pdf', 100), file('b/x.pdf', 200),
      file('c/y.pdf', 50, 'identical'), file('d/z.pdf', 50, 'identical'),
    ]);
    expect(found[0]!.sure).toBe('certain');
  });

  it('has a defined answer for a library with nothing in it', () => {
    expect(duplicates([])).toEqual([]);
    expect(duplicates([file('a/x.pdf', 10)])).toEqual([]);
  });
});
