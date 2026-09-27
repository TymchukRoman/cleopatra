import { describe, it, expect } from 'vitest';
import {
  parsePrompt, readLine, certainDate, lines, recast,
} from '../src/create/parse.js';

/**
 * THE PARSER IS ALLOWED TO BE WRONG. IT IS NOT ALLOWED TO GUESS A TIME.
 *
 * "Just say it" turns a paragraph into rows. Most of what it gets wrong costs
 * one click on a kind selector, and the preview exists so that those are
 * visible. One class of mistake is not like the others: a reminder set for a
 * date nobody said is indistinguishable from a reminder that never fired, and
 * the owner finds out by missing the thing.
 *
 * So the rule this suite exists to hold is the product's standing one (D-55,
 * `palette-actions.ts`): **today and tomorrow are facts, everything vaguer is
 * left empty and said so.**
 */

describe('splitting a prompt into things', () => {
  it('takes one thing per line', () => {
    expect(lines('milk\nbread\n\n  eggs  ')).toEqual(['milk', 'bread', 'eggs']);
  });

  it('strips the bullet people paste in with it', () => {
    expect(lines('- milk\n* bread\n1. eggs\n2) jam'))
      .toEqual(['milk', 'bread', 'eggs', 'jam']);
  });

  it('does not split a sentence at a full stop', () => {
    // Tried, and it produced a second row reading "It expires on the 4th" with
    // no subject. One task, two sentences, still one row.
    expect(lines('Renew the domain. It expires on the 4th.')).toHaveLength(1);
  });
});

describe('dates it is willing to commit to', () => {
  it('takes today and tomorrow, which are not guesses', () => {
    expect(certainDate('call the plumber today')?.said).toBe('today');
    expect(certainDate('call the plumber tomorrow')?.said).toBe('tomorrow');
  });

  it('takes a date that was actually named', () => {
    expect(certainDate('renew by 2027-03-04')?.said).toBe('2027-03-04');
    expect(certainDate('renew by 4 March')?.said).toBe('4 March');
  });

  it('reads a named day already gone as next year', () => {
    const at = certainDate('4 Jan');
    expect(at).not.toBeNull();
    expect(Date.parse(at!.iso)).toBeGreaterThan(Date.now());
  });

  it('refuses every vague date', () => {
    for (const vague of [
      'next Thursday', 'later this week', 'sometime soon',
      'end of the month', 'in a few days',
    ]) {
      expect(certainDate(vague), `${vague} was turned into a date`).toBeNull();
    }
  });
});

describe('what a line is read as', () => {
  it('reads a bare link as something to keep', () => {
    const item = readLine('https://vercel.com/dashboard', 0);
    expect(item.kind).toBe('link');
    expect(item.values.url).toBe('https://vercel.com/dashboard');
  });

  it('reads a link under a watching word as a watch', () => {
    for (const verb of ['watch', 'monitor', 'keep an eye on', 'tell me when']) {
      const item = readLine(`${verb} https://status.example.com`, 0);
      expect(item.kind, `“${verb}” did not mean watching`).toBe('watch');
    }
  });

  it('warns that a whole-page watch is the noisy kind', () => {
    // The same lesson D-55 paid for: a watch the owner did not choose the terms
    // of is a notification they will learn to ignore.
    expect(readLine('watch https://example.com', 0).warning).toMatch(/adverts/i);
  });

  it('keeps the words around a link as its label', () => {
    const item = readLine('Neon console https://neon.tech/app', 0);
    expect(item.kind).toBe('link');
    expect(item.values.label).toBe('Neon console');
  });

  it('reads reminder phrasing with a certain time as a reminder', () => {
    const item = readLine('remind me to call the plumber tomorrow', 0);
    expect(item.kind).toBe('reminder');
    expect(item.values.what).toBe('call the plumber');
    expect(item.values.dueAt).toBeTruthy();
  });

  it('demotes a reminder with no time to a to-do, and says why', () => {
    const item = readLine('remind me to call the plumber next Thursday', 0);
    expect(item.kind).toBe('todo');
    expect(item.values.dueAt).toBeUndefined();
    expect(item.warning).toMatch(/reminder/i);
  });

  it('picks up a priority word and takes it out of the title', () => {
    const item = readLine('Renew the domain, urgent', 0);
    expect(item.kind).toBe('todo');
    expect(item.values.priority).toBe('must');
    expect(item.title).not.toMatch(/urgent/i);
  });

  it('reads a statement about the world as a note', () => {
    const item = readLine('The boiler service is due every March and the contract is with Marek', 0);
    expect(item.kind).toBe('note');
  });

  it('reads a short chore as a to-do rather than a note', () => {
    expect(readLine('buy milk', 0).kind).toBe('todo');
  });
});

describe('never a date nobody said', () => {
  /**
   * The one that matters, stated as a property rather than as examples.
   *
   * Every proposal out of the parser either has no due date, or has one whose
   * wording appears in the line it came from. There is no third case, and if
   * one ever appears this fails without needing to know what phrasing produced
   * it.
   */
  it('gives no proposal a due date the text did not name', () => {
    const said = [
      'remind me to file the return next Thursday',
      'sort the invoices later this week',
      'book the service sometime',
      'renew the domain at the end of the month',
      'chase Marek in a couple of days',
    ];
    for (const line of parsePrompt(said.join('\n'))) {
      expect(line.values.dueAt, `“${line.title}” was given a date`).toBeUndefined();
    }
  });

  it('says out loud that it declined to guess', () => {
    const item = readLine('sort the invoices later this week', 0);
    expect(item.warning).toMatch(/could not be certain|will not guess/i);
  });
});

describe('changing what it decided', () => {
  it('carries the text across when the kind is corrected', () => {
    const item = readLine('buy milk', 0);
    expect(recast(item, 'note').values.text).toBe('buy milk');
    expect(recast(item, 'reminder').values.what).toBe('buy milk');
  });

  it('blocks a reminder that still has no time', () => {
    expect(recast(readLine('buy milk', 0), 'reminder').warning).toMatch(/needs a time/i);
  });

  it('drops the warning rather than blanking it', () => {
    // `exactOptionalPropertyTypes` is on, and a proposal carrying
    // `warning: undefined` is not the same object as one carrying no warning.
    const recasted = recast(readLine('watch https://example.com', 0), 'link');
    expect('warning' in recasted).toBe(false);
  });

  it('keeps the address when a link becomes a watch', () => {
    // Normalised through `new URL()` by `urlIn`, which is where the root slash
    // comes from and is the behaviour every other caller already relies on.
    const item = readLine('https://status.example.com', 0);
    expect(recast(item, 'watch').values.url).toBe('https://status.example.com/');
  });
});
