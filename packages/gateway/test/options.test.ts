import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { Store } from '../src/store/store.js';
import { OptionBook, NotAShortlist, OptionsExtract } from '../src/tiers/options.js';
import { defineExtract, UnboundedField } from '../src/mcp/extract.js';
import { PROFILES } from '../src/mcp/tools.js';

/**
 * Come back with options before committing (D-72, Blueprint §10).
 *
 * §10 calls this one worth stealing verbatim: go and do the legwork, then come
 * back with a shortlist rather than a decision. Every unattended shape here
 * ended in an action or an answer, and the thing a personal workspace is most
 * often asked for — "find me three and I will pick" — had no shape at all.
 *
 * The boundary is the part worth testing hardest. Legwork means reading pages
 * Cleopatra did not write, so a shortlist crosses from untrusted content into
 * the owner's dashboard. A `why` or `recommendation` field would be a page
 * talking to the owner through her, which is exactly the smuggling channel
 * `defineExtract` exists to refuse (Concerns §2).
 */

let dir: string;
let store: Store;
let book: OptionBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-options-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new OptionBook(store);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const THREE = [
  { label: 'FR1234 07:20', url: 'https://example.com/a', facts: [{ name: 'price', value: '£184' }] },
  { label: 'BA0871 11:05', url: null, facts: [{ name: 'price', value: '£212' }] },
  { label: 'LO634 18:40', url: null, facts: [] },
];

describe('offering a shortlist', () => {
  it('keeps it, waiting on the owner', () => {
    const set = book.offer({ question: 'Flights to Kraków on the 4th', options: THREE });
    expect(set.options).toHaveLength(3);
    expect(set.decidedAt).toBeNull();
    expect(book.open().map((s) => s.id)).toEqual([set.id]);
  });

  it('survives a restart, because a shortlist nobody can answer is worse than none', () => {
    const set = book.offer({ question: 'Flights', options: THREE });
    store.close();
    store = Store.open(join(dir, 'cleopatra.sqlite'));
    expect(new OptionBook(store).get(set.id)?.options[0]?.label).toBe('FR1234 07:20');
  });

  it('refuses one option, which is a decision with extra steps', () => {
    expect(() => book.offer({ question: 'Flights', options: [THREE[0]] }))
      .toThrow(NotAShortlist);
  });

  it('refuses a list long enough to be the research dumped back', () => {
    const many = Array.from({ length: 9 }, (_, n) => ({ label: `Option ${n}`, url: null, facts: [] }));
    expect(() => book.offer({ question: 'Flights', options: many })).toThrow(NotAShortlist);
  });

  it('refuses a label long enough to be a paragraph', () => {
    expect(() => book.offer({
      question: 'Flights',
      options: [{ label: 'x'.repeat(400), url: null, facts: [] }, THREE[1]],
    })).toThrow(NotAShortlist);
  });
});

describe('answering it', () => {
  it('takes one', () => {
    const set = book.offer({ question: 'Flights', options: THREE });
    const decided = book.decide(set.id, 1)!;
    expect(decided.chosen).toBe(1);
    expect(decided.declined).toBe(false);
    expect(decided.decidedAt).not.toBeNull();
    expect(book.open()).toHaveLength(0);
  });

  it('treats none of them as an answer rather than a cancellation', () => {
    const set = book.offer({ question: 'Flights', options: THREE });
    const decided = book.decide(set.id, null)!;
    expect(decided.declined).toBe(true);
    expect(decided.chosen).toBeNull();
    // Still in the record: the legwork happened, and that it missed is the
    // fact that stops the same shortlist arriving again tomorrow.
    expect(book.recent().map((s) => s.id)).toContain(set.id);
  });

  it('refuses a second answer', () => {
    /**
     * A set that could be re-chosen would resume the run twice, and the second
     * run has no idea the first happened.
     */
    const set = book.offer({ question: 'Flights', options: THREE });
    expect(book.decide(set.id, 0)).not.toBeNull();
    expect(book.decide(set.id, 2)).toBeNull();
  });

  it('refuses an option that is not on the list', () => {
    const set = book.offer({ question: 'Flights', options: THREE });
    expect(book.decide(set.id, 7)).toBeNull();
    expect(book.decide(set.id, -1)).toBeNull();
    expect(book.get(set.id)?.decidedAt).toBeNull();
  });
});

describe('the boundary', () => {
  it('has no prose field anywhere in it', () => {
    /**
     * The whole point. `defineExtract` refuses an unbounded string at
     * definition time, so the way this fails is at import — but a future
     * `recommendation: z.string().max(2000)` would pass that and still be
     * prose. This asserts the shape directly.
     */
    const shape = (OptionsExtract.schema as unknown as {
      def: { shape: { options: { def: { element: { def: { shape: Record<string, unknown> } } } } } };
    }).def.shape.options.def.element.def.shape;

    expect(Object.keys(shape).sort()).toEqual(['facts', 'label', 'url']);
  });

  it('would refuse a summary field if anyone added one', () => {
    // The mistake this guards against, committed on purpose so the guard is
    // proved rather than assumed.
    expect(() => defineExtract('options-with-a-summary', z.object({
      options: z.array(z.object({ label: z.string().max(120), summary: z.string() })),
    }))).toThrow(UnboundedField);
  });

  it('is offered to the profile that does the legwork, and commits to nothing', () => {
    /**
     * Safe in `web-research` precisely because it cannot act: offering a
     * shortlist is how a run that has been reading the open web *stops* short
     * of deciding, which is the behaviour that profile exists to enforce.
     */
    expect(PROFILES['web-research'].tools).toContain('offer_options');
    expect(PROFILES['host-work'].tools).toContain('offer_options');
    // Never the router: it classifies, and a classifier with a surface to the
    // owner is a classifier that can be talked into using it (Concerns §11).
    expect(PROFILES.router.tools).not.toContain('offer_options');
  });
});
