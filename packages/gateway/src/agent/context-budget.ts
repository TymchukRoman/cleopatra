/**
 * Context budgeting (Blueprint §4, Concerns §9).
 *
 * "Memory quality is measured in signal per token, not volume." The practical
 * consequence is that assembling context is a *selection* problem with a hard
 * ceiling, not an accumulation that happens to stop somewhere.
 *
 * Two properties this enforces that are easy to lose:
 *
 *   - The standing profile is never dropped. It is the smallest, highest-signal
 *     thing in the budget, and an agent that forgets its own standing rules
 *     because a long conversation crowded them out is worse than one with no
 *     memory at all.
 *   - Quarantined content is never included, at any budget. It is not a
 *     low-priority item competing for space; it is ineligible.
 */

export type Priority = 'pinned' | 'high' | 'normal' | 'low';

export interface ContextPiece {
  id: string;
  /** Rough token count. Characters / 4 is close enough to budget with. */
  tokens: number;
  priority: Priority;
  /** Derived from content Cleopatra did not author. Never eligible. */
  quarantined?: boolean;
}

export interface AssembledContext {
  included: string[];
  dropped: string[];
  tokensUsed: number;
  tokensBudget: number;
  /** True when something had to be left out — the signal that a budget is tight. */
  compacted: boolean;
}

const ORDER: Record<Priority, number> = { pinned: 0, high: 1, normal: 2, low: 3 };

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function assembleContext(pieces: ContextPiece[], budget: number): AssembledContext {
  const included: string[] = [];
  const dropped: string[] = [];
  let used = 0;

  const eligible = pieces
    .filter((p) => {
      if (p.quarantined) {
        // Not a budget decision. Untrusted-derived content does not enter a
        // trusted context at any size (Concerns §2).
        dropped.push(p.id);
        return false;
      }
      return true;
    })
    .sort((a, b) => ORDER[a.priority] - ORDER[b.priority] || a.tokens - b.tokens);

  for (const piece of eligible) {
    // Pinned pieces bypass the ceiling. If the profile alone exceeds the budget,
    // the budget is wrong — losing it silently is not the answer.
    if (piece.priority === 'pinned') {
      included.push(piece.id);
      used += piece.tokens;
      continue;
    }
    if (used + piece.tokens > budget) {
      dropped.push(piece.id);
      continue;
    }
    included.push(piece.id);
    used += piece.tokens;
  }

  return {
    included,
    dropped,
    tokensUsed: used,
    tokensBudget: budget,
    compacted: dropped.length > 0,
  };
}

/** Per task type, so a digest cannot quietly cost what a research run does. */
export const CONTEXT_BUDGETS: Record<string, number> = {
  chat: 40_000,
  digest: 20_000,
  heartbeat: 8_000,
  monitor: 8_000,
  research: 150_000,
  code: 150_000,
  default: 30_000,
};

export function budgetFor(taskType: string): number {
  return CONTEXT_BUDGETS[taskType] ?? CONTEXT_BUDGETS['default']!;
}
