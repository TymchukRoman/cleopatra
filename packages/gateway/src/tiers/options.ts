import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defineExtract, type ExtractSchema } from '../mcp/extract.js';
import type { Store } from '../store/store.js';

/**
 * Come back with options before committing (D-72, Blueprint §10).
 *
 * §10 calls this one worth stealing verbatim: *go and do the legwork, then come
 * back with a shortlist rather than a decision*. Every unattended shape here
 * ended in an action or an answer — a job runs, a watch fires, a chat replies —
 * and the one thing a personal workspace is most often actually asked for is
 * "find me three of these and I will pick". There was no shape for that.
 *
 * ## Why this is not an approval
 *
 * D-11 approvals are binary and about *permission*: here is the exact payload,
 * yes or no. This is about *preference*: several things are all allowed, and
 * only the owner knows which. Reusing the cartouche would have made "pick the
 * second one" into three approvals, two of which must be denied.
 *
 * ## The boundary is the whole design
 *
 * Legwork means reading pages Cleopatra did not write, so every field below
 * crosses from untrusted content into the owner's dashboard and goes through
 * `defineExtract` — bounded, typed, and with **no prose field of any kind**
 * (Concerns §2). "Why I recommend this one" is precisely the field that would
 * turn a shortlist into a channel for a page to talk to the owner directly.
 *
 * Facts are name/value pairs rather than sentences for the same reason: "£184"
 * and "07:20" are the parts of a summary worth having, and they cannot be
 * argued with.
 *
 * `url` is page-chosen, unlike a kept link's, which the owner pasted. It is
 * carried because a shortlist you cannot act on is a list of rumours — and the
 * surface shows its host beside it, so where it goes is legible before it is
 * clicked rather than after.
 */

export interface OfferedOption {
  label: string;
  url: string | null;
  facts: { name: string; value: string }[];
}

export interface OptionsShape {
  options: OfferedOption[];
}

export const OptionsExtract: ExtractSchema<OptionsShape> = defineExtract(
  'options',
  z.object({
    options: z.array(z.object({
      label: z.string().max(120),
      url: z.string().max(300).nullable(),
      facts: z.array(z.object({
        name: z.string().max(40),
        value: z.string().max(60),
      })).max(6),
    })).min(2).max(5),
  }),
);

/**
 * Two at least, five at most.
 *
 * One is not a shortlist, it is a decision with extra steps. More than five is
 * the research dumped back on the person who asked to be spared it — the
 * digest's rule (`digest.ts`) applied to the same failure.
 */
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 5;

/**
 * How many shortlists may be waiting on the owner at once (ledger #106).
 *
 * `offer_options` is reachable from `web-research`, so this is the one write in
 * the product a page that fully owns the container can drive. Without a ceiling
 * it could call in a loop and bury the Approvals screen under questions nobody
 * asked for.
 *
 * The ceiling is on *outstanding* sets rather than on the table, because the
 * table is swept by `pruneOptionSets` and an unanswered shortlist must never be
 * swept — it is a question, and deleting a question on a timer is worse than
 * keeping the row. So the next offer is refused instead, which the run is told
 * about and can act on.
 *
 * Three, because more than that is a queue rather than a question. The digest
 * and the pinned rail cap for the same reason.
 */
export const MAX_OUTSTANDING = 3;

export interface OptionSet {
  id: string;
  /** What the owner asked for, in their words — not the page's. */
  question: string;
  options: OfferedOption[];
  /** Which one they took, or null while it is still open. */
  chosen: number | null;
  /** True when they took none of them. */
  declined: boolean;
  /** The conversation to carry on in, by claude session id. */
  claudeSessionId: string | null;
  taskId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export class NotAShortlist extends Error {}

export class OptionBook {
  constructor(private readonly store: Store) {}

  offer(input: {
    question: string;
    options: unknown;
    claudeSessionId?: string | null;
    taskId?: string | null;
  }): OptionSet {
    /**
     * The ceiling first, before anything is written (ledger #106).
     *
     * Checked here rather than in the route because the route is not the only
     * caller that matters: `offer_options` reaches this from a profile that
     * reads the open web, and a guard the tool could be called around is not a
     * guard.
     */
    const waiting = this.store.countOutstandingOptionSets();
    if (waiting >= MAX_OUTSTANDING) {
      throw new NotAShortlist(
        `${waiting} shortlists are already waiting on the owner, which is the most `
        + 'there can be at once. Say what you found in a message instead, or wait '
        + 'until one of them has been answered.',
      );
    }

    const parsed = OptionsExtract.schema.safeParse({ options: input.options });
    if (!parsed.success) {
      throw new NotAShortlist(
        `Between ${MIN_OPTIONS} and ${MAX_OPTIONS} options, each with a short label and `
        + 'up to six name/value facts. No free text: a shortlist is things to compare, '
        + 'not a paragraph about them.',
      );
    }

    const set: OptionSet = {
      id: randomUUID(),
      question: input.question.slice(0, 300),
      options: parsed.data.options,
      chosen: null,
      declined: false,
      claudeSessionId: input.claudeSessionId ?? null,
      taskId: input.taskId ?? null,
      createdAt: new Date().toISOString(),
      decidedAt: null,
    };
    this.store.putOptionSet(set);
    return set;
  }

  get(id: string): OptionSet | null {
    return this.store.getOptionSet(id);
  }

  /** Still waiting on the owner. What Home has to show. */
  open(): OptionSet[] {
    return this.store.listOptionSets().filter((s) => s.decidedAt === null);
  }

  recent(limit = 20): OptionSet[] {
    return this.store.listOptionSets(limit);
  }

  /**
   * Takes one, or none of them.
   *
   * `index` null is "none of these", which is a real answer and not a
   * cancellation — the legwork happened, and being told it missed is what stops
   * the same shortlist coming back tomorrow.
   *
   * Refuses a second decision: a set that could be re-chosen would resume the
   * same run twice, and the second run has no idea the first happened.
   */
  decide(id: string, index: number | null): OptionSet | null {
    const set = this.get(id);
    if (!set || set.decidedAt !== null) return null;
    if (index !== null && (index < 0 || index >= set.options.length)) return null;

    const decided: OptionSet = {
      ...set,
      chosen: index,
      declined: index === null,
      decidedAt: new Date().toISOString(),
    };
    this.store.putOptionSet(decided);
    return decided;
  }
}
