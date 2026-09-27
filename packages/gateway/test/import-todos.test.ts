import { describe, it, expect } from 'vitest';
import { fromChecklist, fromCsv, parseImport } from '../src/jobs/import-todos.js';

/**
 * Work that is tracked somewhere else (ledger #138).
 *
 * If anything is written down in another tool it is invisible here, so she
 * plans against a list that is always incomplete — and a planner working from
 * half the picture is worse than one working from none, because it looks right.
 *
 * Paste rather than an integration: every task manager exports a markdown
 * checklist or a CSV, and reading those needs no account, no key and no third
 * party in the path.
 */

describe('a markdown checklist', () => {
  it('takes the unchecked items', () => {
    const source = ['- [ ] Renew the domain', '- [ ] File the accounts'].join('\n');
    expect(fromChecklist(source).map((t) => t.title))
      .toEqual(['Renew the domain', 'File the accounts']);
  });

  it('skips what is already done', () => {
    /**
     * Importing somebody's finished work fills a new list with things that are
     * over, which is the fastest way to make it untrustworthy.
     */
    const source = ['- [x] Already done', '- [ ] Still to do'].join('\n');
    expect(fromChecklist(source).map((t) => t.title)).toEqual(['Still to do']);
  });

  it('accepts the bullet characters people actually use', () => {
    const source = ['- [ ] one', '* [ ] two', '+ [ ] three'].join('\n');
    expect(fromChecklist(source)).toHaveLength(3);
  });

  it('reads a priority marker and takes it out of the title', () => {
    const [must] = fromChecklist('- [ ] !!! Ship the thing');
    expect(must).toMatchObject({ priority: 'must', title: 'Ship the thing' });

    const [low] = fromChecklist('- [ ] p3 Tidy the shed');
    expect(low).toMatchObject({ priority: 'could', title: 'Tidy the shed' });
  });

  it('reads a tagged due date and takes it out of the title', () => {
    const [item] = fromChecklist('- [ ] File the accounts due:2026-09-01');
    expect(item!.title).toBe('File the accounts');
    expect(item!.dueAt).toMatch(/^2026-09-01/);
  });

  it('leaves a date it cannot read absent rather than guessing one', () => {
    /**
     * An imported item that quietly acquires "today" is overdue by the
     * evening, and nobody can tell why.
     */
    const [item] = fromChecklist('- [ ] Something due next Tuesday');
    expect(item!.dueAt).toBeUndefined();
  });

  it('ignores prose around the list', () => {
    const source = ['# My list', '', 'Some notes.', '- [ ] The only task', '', 'More prose.'].join('\n');
    expect(fromChecklist(source).map((t) => t.title)).toEqual(['The only task']);
  });

  it('finds nothing in text with no checklist in it', () => {
    expect(fromChecklist('just a paragraph')).toEqual([]);
  });
});

describe('a CSV export', () => {
  it('reads columns by name, not by position', () => {
    /**
     * Every tool orders them differently, and a positional reader turns a
     * notes column into a title the first time someone exports from a
     * different app.
     */
    const csv = ['priority,due,task', '1,2026-09-01,Renew the domain'].join('\n');
    const [item] = fromCsv(csv);
    expect(item).toMatchObject({ title: 'Renew the domain', priority: 'must' });
    expect(item!.dueAt).toMatch(/^2026-09-01/);
  });

  it('accepts the column names the common tools use', () => {
    for (const header of ['task', 'title', 'name', 'content', 'subject']) {
      expect(fromCsv(`${header}\nSomething`)[0]?.title).toBe('Something');
    }
  });

  it('honours quoted cells containing commas', () => {
    const csv = ['task,notes', '"Buy milk, bread","from the corner shop"'].join('\n');
    const [item] = fromCsv(csv);
    expect(item!.title).toBe('Buy milk, bread');
    expect(item!.notes).toBe('from the corner shop');
  });

  it('refuses an ambiguous date rather than picking a hemisphere', () => {
    // 01/02 is a different day either side of the Atlantic.
    const csv = ['task,due', 'Something,01/02/2026'].join('\n');
    expect(fromCsv(csv)[0]?.dueAt).toBeUndefined();
  });

  it('returns nothing when there is no column that could be a title', () => {
    expect(fromCsv(['colour,size', 'red,large'].join('\n'))).toEqual([]);
  });

  it('returns nothing for a header with no rows', () => {
    expect(fromCsv('task,due')).toEqual([]);
  });
});

describe('reading whichever was pasted', () => {
  it('prefers a checklist when there is one', () => {
    expect(parseImport('- [ ] A task')[0]?.title).toBe('A task');
  });

  it('falls back to CSV', () => {
    expect(parseImport(['task', 'A task'].join('\n'))[0]?.title).toBe('A task');
  });

  it('returns nothing for something that is neither', () => {
    expect(parseImport('good morning')).toEqual([]);
  });
});
