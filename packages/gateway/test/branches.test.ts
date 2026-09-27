import { describe, it, expect } from 'vitest';
import {
  Branches, chooseBranch, findsCycle, sayBranch, type Branch,
} from '../src/jobs/branches.js';

/**
 * What runs next, and on what condition (D-92).
 *
 * An automation could chain and could fall back, and between those two there
 * was no *choice*: "if the sweep found something, write it up; otherwise do
 * nothing" is the shape of most useful chains and could not be expressed. The
 * alternative was one prompt hoping the model held the whole thing together,
 * which is the kind of work that fails silently at 4am.
 *
 * The design rule under test throughout: **first match wins, in the order the
 * owner wrote them.** A rule list where the most specific has to come first is
 * one people get wrong; a list read top to bottom is one they can check.
 */

const branch = (over: Partial<Branch> = {}): Branch =>
  ({ when: 'always', run: 'next', ...over }) as Branch;

const ran = (text: string, ok = true): { ok: boolean; text: string } => ({ ok, text });

describe('choosing a branch', () => {
  it('takes the first that applies, not the best', () => {
    const chosen = chooseBranch(
      [branch({ when: 'quiet', run: 'first' }), branch({ when: 'always', run: 'second' })],
      ran(''),
    );
    expect(chosen!.run).toBe('first');
  });

  it('lets `always` be the otherwise, when it is written last', () => {
    const chosen = chooseBranch(
      [branch({ when: 'quiet', run: 'quiet-one' }), branch({ when: 'always', run: 'otherwise' })],
      ran('a long and substantial answer about the state of the world'),
    );
    expect(chosen!.run).toBe('otherwise');
  });

  it('lets `always` first shadow the rest, visibly', () => {
    // Surprising at 4am if it were silent; obvious on the screen when the
    // list is read in order.
    const chosen = chooseBranch(
      [branch({ when: 'always', run: 'first' }), branch({ when: 'failed', run: 'never' })],
      ran('', false),
    );
    expect(chosen!.run).toBe('first');
  });

  it('tells a failure apart from a quiet success', () => {
    /**
     * The distinction the whole feature turns on. A sweep that worked and found
     * nothing is the commonest outcome of any monitoring job, and it is not a
     * failure — collapsing the two is how an escalation chain fires every
     * single night.
     */
    const rules = [
      branch({ when: 'failed', run: 'escalate' }),
      branch({ when: 'quiet', run: 'do-nothing' }),
    ];
    expect(chooseBranch(rules, ran('', false))!.run).toBe('escalate');
    expect(chooseBranch(rules, ran(''))!.run).toBe('do-nothing');
  });

  it('matches a phrase the owner wrote, case-insensitively', () => {
    const rules = [branch({ when: 'said', phrase: 'out of stock', run: 'tell-me' })];
    expect(chooseBranch(rules, ran('The item is OUT OF STOCK today'))!.run).toBe('tell-me');
    expect(chooseBranch(rules, ran('Everything is fine'))).toBeNull();
  });

  it('never matches a phrase on a run that failed', () => {
    // A failed run's text is an error message, and matching the owner's phrase
    // against it would branch on the wrong thing entirely.
    const rules = [branch({ when: 'said', phrase: 'error', run: 'oops' })];
    expect(chooseBranch(rules, ran('error: could not fetch', false))).toBeNull();
  });

  it('ignores a `said` rule with no phrase rather than matching everything', () => {
    expect(chooseBranch([branch({ when: 'said', run: 'x' })], ran('anything'))).toBeNull();
  });

  it('chooses nothing when nothing applies', () => {
    expect(chooseBranch([branch({ when: 'failed', run: 'x' })], ran('fine'))).toBeNull();
    expect(chooseBranch([], ran('fine'))).toBeNull();
  });
});

describe('what a chain may be', () => {
  it('refuses a job name that is not a slug', () => {
    expect(Branches.safeParse([{ when: 'always', run: 'Not A Name' }]).success).toBe(false);
  });

  it('refuses a condition nobody defined', () => {
    expect(Branches.safeParse([{ when: 'whenever', run: 'x' }]).success).toBe(false);
  });

  it('refuses a chain too long to read at a glance', () => {
    // A rule list nobody can read is a program, and this is not a place for
    // one.
    const many = Array.from({ length: 9 }, () => ({ when: 'always', run: 'x' }));
    expect(Branches.safeParse(many).success).toBe(false);
  });
});

describe('refusing a loop', () => {
  it('finds a chain that comes back to itself', () => {
    // Not a clever workflow: a job that runs for ever spending quota
    // unattended, which the single-step fallback already refuses.
    const graph: Record<string, Branch[]> = {
      a: [branch({ run: 'b' })],
      b: [branch({ run: 'a' })],
    };
    expect(findsCycle('a', (n) => graph[n] ?? [])).not.toBeNull();
  });

  it('finds a job that falls straight back to itself', () => {
    const graph: Record<string, Branch[]> = { a: [branch({ run: 'a' })] };
    expect(findsCycle('a', (n) => graph[n] ?? [])).not.toBeNull();
  });

  it('allows a chain that merely converges', () => {
    // Two branches ending at the same job is a diamond, not a loop, and
    // refusing it would rule out most real escalation chains.
    const graph: Record<string, Branch[]> = {
      a: [branch({ when: 'failed', run: 'b' }), branch({ when: 'always', run: 'c' })],
      b: [branch({ run: 'd' })],
      c: [branch({ run: 'd' })],
      d: [],
    };
    expect(findsCycle('a', (n) => graph[n] ?? [])).toBeNull();
  });

  it('says nothing about a job with no chain at all', () => {
    expect(findsCycle('a', () => [])).toBeNull();
  });
});

describe('what it says on the row', () => {
  it('reads as a sentence, so a chain can be checked without opening it', () => {
    expect(sayBranch(branch({ when: 'always', run: 'write-up' }))).toBe('then run write-up');
    expect(sayBranch(branch({ when: 'failed', run: 'tell-me' })))
      .toBe('if it fails, run tell-me');
    expect(sayBranch(branch({ when: 'quiet', run: 'nothing' })))
      .toBe('if it finds nothing, run nothing');
    expect(sayBranch(branch({ when: 'said', phrase: 'in stock', run: 'buy' })))
      .toContain('in stock');
  });
});
