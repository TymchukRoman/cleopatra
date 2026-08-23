import type { ProposalBook, Proposal } from './proposals.js';
import type { MemoryStore } from './memory-store.js';

/**
 * The weekly consolidation job — "dreaming" (Blueprint §4).
 *
 * A scheduled offline pass that reviews recent activity, notices what keeps
 * recurring, and proposes a tidier memory. Anthropic's Managed Agents formalised
 * what home-builders were hand-rolling; the version here keeps the review gate,
 * because unreviewed self-writes are a poisoning path however well-intentioned
 * the writer.
 *
 * The important design choice: this produces a **Proposal**, exactly like any
 * other. It has no privileged write path of its own. That is deliberate — a
 * "consolidation" that could edit memory directly would be the single most
 * attractive thing for an injected instruction to impersonate.
 */

export interface Observation {
  /** What was seen — a repeated correction, a stable preference, a dead job. */
  kind: 'preference' | 'recurring-mistake' | 'stale-automation';
  statement: string;
  /** How many times it showed up in the window. */
  occurrences: number;
}

export interface DreamOptions {
  /** Below this, it is a coincidence rather than a pattern. */
  minOccurrences: number;
}

export const DEFAULT_DREAM_OPTIONS: DreamOptions = { minOccurrences: 3 };

export interface DreamResult {
  proposal: Proposal | null;
  considered: number;
  promoted: number;
  /** Owner-facing summary, for the digest. */
  summary: string;
}

/**
 * Turns observations into at most one proposal.
 *
 * One, not many: a consolidation that produces fifteen separate approvals is a
 * consolidation nobody completes, and half-approved memory is worse than
 * unconsolidated memory.
 */
export function dream(
  observations: Observation[],
  memory: MemoryStore,
  book: ProposalBook,
  options: DreamOptions = DEFAULT_DREAM_OPTIONS,
): DreamResult {
  const strong = observations.filter((o) => o.occurrences >= options.minOccurrences);

  if (strong.length === 0) {
    return {
      proposal: null,
      considered: observations.length,
      promoted: 0,
      summary: 'Nothing recurred often enough to be worth remembering this week.',
    };
  }

  const existing = memory.read('preferences', 'learned') ?? '';
  const lines = strong.map((o) => `- ${o.statement}`);

  // Append rather than rewrite. A consolidation that rewrites the whole document
  // produces a diff nobody can review, which defeats the gate it has to pass.
  const content = [existing.trimEnd(), ...lines].filter(Boolean).join('\n');

  const proposal = book.propose({
    namespace: 'preferences',
    name: 'learned',
    content,
    rationale:
      `Seen ${strong.length} pattern${strong.length === 1 ? '' : 's'} at least ` +
      `${options.minOccurrences} times each in the last week.`,
  });

  return {
    proposal,
    considered: observations.length,
    promoted: strong.length,
    summary:
      `Proposed ${strong.length} addition${strong.length === 1 ? '' : 's'} to what I remember ` +
      `about you — review the diff when you have a moment.`,
  };
}
