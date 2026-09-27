import { describe, it, expect } from 'vitest';
import { indexPage } from '../src/library/export.js';

/**
 * Getting everything out (D-110).
 *
 * The state repo (D-40) backs up a SQLite file. That is a **restore path**, not
 * an exit: the answer to "what if I stop using this" was "learn the schema".
 *
 * The claim under test: **an export is readable without the thing that wrote
 * it.** Markdown and CSV, opened by anything, needing no Cleo at all — and an
 * index that says what each file is.
 */

describe('the index that makes a folder navigable', () => {
  it('lists every file it wrote, with what is in it', () => {
    const page = indexPage([
      { path: 'todos.csv', what: '3 to-dos' },
      { path: 'links.csv', what: '12 links' },
    ], '2026-08-26');
    expect(page).toContain('todos.csv');
    expect(page).toContain('3 to-dos');
  });

  it('says what wrote it and when, so a folder found later explains itself', () => {
    const page = indexPage([], '2026-08-26');
    expect(page).toContain('Cleopatra');
    expect(page).toContain('2026-08-26');
  });

  it('has a defined answer for an empty export', () => {
    expect(indexPage([], '2026-08-26').toLowerCase()).toContain('nothing');
  });
});
