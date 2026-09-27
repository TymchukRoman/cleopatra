import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import {
  PlanBook, NotAPlan, PlanExtract, MAX_OPEN_PLANS, MAX_STEPS,
} from '../src/tiers/plans.js';

/**
 * Seeing a long run before it spends the time (ledger #123).
 *
 * A long task was agreed in a sentence and then ran: no way to see what it
 * intended, cut a branch that was obviously wrong, or add the source it had not
 * thought of. Twenty minutes built on a misunderstanding is twenty minutes
 * spent confirming it.
 *
 * The fourth kind of wait, and distinct from all three: an approval is
 * permission (D-11), a shortlist is preference (D-72), a question is a missing
 * fact (#128). This is *direction*, asked while changing it is still free.
 */

let dir: string;
let store: Store;
let book: PlanBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-plans-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  book = new PlanBook(store);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const STEPS = ['Read the three vendor pages', 'Compare the prices', 'Write it up'];

describe('proposing a plan', () => {
  it('keeps it, waiting on the owner', () => {
    const plan = book.propose({ goal: 'Compare the vendors', steps: STEPS });
    expect(plan.status).toBe('proposed');
    expect(plan.steps).toEqual(STEPS);
    expect(book.open()).toHaveLength(1);
  });

  it('survives a restart, or a long run loses its plan the first time she stops', () => {
    book.propose({ goal: 'Compare the vendors', steps: STEPS });
    store.close();
    store = Store.open(join(dir, 'cleopatra.sqlite'));
    expect(new PlanBook(store).open()).toHaveLength(1);
  });

  it('refuses one step, which is not a plan', () => {
    expect(() => book.propose({ goal: 'x', steps: ['Do it'] })).toThrow(NotAPlan);
  });

  it('refuses a list nobody would read before approving', () => {
    const many = Array.from({ length: MAX_STEPS + 4 }, (_, n) => `Step ${n}`);
    expect(() => book.propose({ goal: 'x', steps: many })).toThrow(NotAPlan);
  });

  it('refuses a step long enough to be a paragraph', () => {
    // The owner is skimming this to spot the wrong one, which a wall of prose
    // makes impossible.
    expect(() => book.propose({ goal: 'x', steps: ['a'.repeat(400), 'b'] })).toThrow(NotAPlan);
  });

  it('refuses more than a couple waiting at once', () => {
    for (let n = 0; n < MAX_OPEN_PLANS; n += 1) book.propose({ goal: `g${n}`, steps: STEPS });
    expect(() => book.propose({ goal: 'one too many', steps: STEPS })).toThrow(NotAPlan);
  });
});

describe('answering it', () => {
  it('approves it as proposed', () => {
    const plan = book.propose({ goal: 'g', steps: STEPS });
    const approved = book.approve(plan.id)!;
    expect(approved.status).toBe('approved');
    expect(approved.steps).toEqual(STEPS);
    expect(book.open()).toEqual([]);
  });

  it('approves it with the owner\'s edits, which is the whole point', () => {
    /**
     * A plan you can only accept or reject is a confirmation dialog. The step
     * worth changing is usually one of several rather than all of them.
     */
    const plan = book.propose({ goal: 'g', steps: STEPS });
    const edited = ['Read the three vendor pages', 'Also check last year’s invoice', 'Write it up'];
    expect(book.approve(plan.id, edited)!.steps).toEqual(edited);
  });

  it('leaves it proposed when the edit is not a plan', () => {
    /**
     * Silently running the *old* steps because the new ones failed validation
     * is the worst possible reading of the button the owner pressed.
     */
    const plan = book.propose({ goal: 'g', steps: STEPS });
    expect(book.approve(plan.id, ['only one'])).toBeNull();
    expect(book.get(plan.id)!.status).toBe('proposed');
    expect(book.get(plan.id)!.steps).toEqual(STEPS);
  });

  it('abandons one without running anything', () => {
    const plan = book.propose({ goal: 'g', steps: STEPS });
    expect(book.abandon(plan.id)!.status).toBe('abandoned');
    expect(book.open()).toEqual([]);
  });

  it('refuses a second decision', () => {
    const plan = book.propose({ goal: 'g', steps: STEPS });
    expect(book.approve(plan.id)).not.toBeNull();
    expect(book.approve(plan.id)).toBeNull();
    expect(book.abandon(plan.id)).toBeNull();
  });

  it('keeps what was decided in the record', () => {
    const plan = book.propose({ goal: 'Compare the vendors', steps: STEPS });
    book.abandon(plan.id);
    expect(book.recent().map((p) => p.goal)).toContain('Compare the vendors');
  });
});

describe('the boundary', () => {
  it('carries steps as bounded strings and nothing else', () => {
    /**
     * A plan may be proposed by a run that has been reading the open web, so a
     * free-text field here would be page-authored prose rendered at the exact
     * moment the owner is deciding whether to trust it (Concerns §2).
     */
    const shape = (PlanExtract.schema as unknown as {
      def: { shape: { steps: { def: { element: { def: { shape: Record<string, unknown> } } } } } };
    }).def.shape.steps.def.element.def.shape;

    expect(Object.keys(shape)).toEqual(['what']);
  });
});
