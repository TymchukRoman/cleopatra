import type { RunCaps } from '../runner/run.js';

/**
 * Model and effort selection (Blueprint §7).
 *
 * Cleopatra chooses per task; the harness enforces regardless. Phase S confirmed
 * both halves map onto real flags — `--model` and `--effort` — so this is
 * buildable as specified rather than approximated through prompt wording.
 *
 * The security property matters more than the cost saving: **routing inputs are
 * task metadata the owner controls, never the content being processed**
 * (Concerns §11). Otherwise a hostile page routes itself onto the frontier model
 * and burns the week's quota — an attack with no exploit required, just a long
 * enough document. `ROUTING_INPUT_FIELDS` is exported and asserted by a test
 * precisely so nobody later "just adds the message text" to improve accuracy.
 */

export const MODELS = {
  fast: 'claude-haiku-4-5-20251001',
  frontier: 'claude-opus-5',
} as const;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** The complete set of fields routing may consider. Asserted by test. */
export const ROUTING_INPUT_FIELDS = [
  'source', 'jobProfile', 'trusted', 'textLength', 'hasTools', 'complexity',
] as const;

export interface RoutingInput {
  source: string;
  /** Named job type for scheduled work; null for ad-hoc messages. */
  jobProfile: string | null;
  /** False for anything derived from content Cleopatra did not author. */
  trusted: boolean;
  /** Length only — never the text itself. */
  textLength: number;
  /**
   * Whether the run has tools available.
   *
   * Not a preference — an arithmetic fact about turn budgets. A tool-using run
   * spends a turn deciding, a turn per call, and a turn answering, so a ceiling
   * calibrated on tool-less replies kills it mid-thought. These caps were set in
   * Phase 1 before the MCP transport existed, and the first tool-using chat run
   * died at turn 5 against a ceiling of 4.
   */
  hasTools?: boolean;
  /**
   * A cheap classifier's read on how much reasoning this needs.
   *
   * The one routing input derived from the message itself, which makes it the
   * one that has to be handled carefully: it is produced only for owner-authored
   * text (`router/classifier.ts` refuses anything else outright), and the
   * untrusted ceiling below ignores it regardless. Absent means auto mode is off
   * and routing behaves exactly as it did before.
   */
  complexity?: 'trivial' | 'moderate' | 'hard';
}

export interface RoutingDecision {
  model: string;
  effort: Effort;
  caps: RunCaps;
  decidedBy: 'heuristic' | 'classifier';
  reason: string;
}

const CHEAP_CAPS: RunCaps = { maxTurns: 4, maxTokens: 60_000, wallClockMs: 90_000 };
/** Same tier, room to actually use a tool: decide, call, read, answer. */
const CHEAP_TOOL_CAPS: RunCaps = { maxTurns: 12, maxTokens: 120_000, wallClockMs: 180_000 };
const STANDARD_CAPS: RunCaps = { maxTurns: 8, maxTokens: 150_000, wallClockMs: 180_000 };
const DEEP_CAPS: RunCaps = { maxTurns: 16, maxTokens: 400_000, wallClockMs: 600_000 };

/** Job types whose cost profile is known, so no classifier call is needed. */
const KNOWN_JOBS: Record<string, { model: string; effort: Effort; caps: RunCaps }> = {
  digest: { model: MODELS.fast, effort: 'low', caps: CHEAP_CAPS },
  heartbeat: { model: MODELS.fast, effort: 'low', caps: CHEAP_CAPS },
  monitor: { model: MODELS.fast, effort: 'low', caps: CHEAP_CAPS },
  research: { model: MODELS.frontier, effort: 'high', caps: DEEP_CAPS },
  code: { model: MODELS.frontier, effort: 'high', caps: DEEP_CAPS },
};

export function route(input: RoutingInput): RoutingDecision {
  // Untrusted work is pinned to the cheap tier no matter what it claims to be.
  // This is a security ceiling, not a cost heuristic.
  if (!input.trusted) {
    return {
      model: MODELS.fast,
      effort: 'low',
      caps: CHEAP_CAPS,
      decidedBy: 'heuristic',
      reason: 'Untrusted source — pinned to the cheap tier so content cannot escalate itself.',
    };
  }

  const known = input.jobProfile ? KNOWN_JOBS[input.jobProfile] : undefined;
  if (known) {
    return {
      ...known,
      decidedBy: 'heuristic',
      reason: `Known job type "${input.jobProfile}".`,
    };
  }

  /**
   * A verdict beats length, because length was always a proxy for this.
   *
   * Length alone got a rambling "how are you" the frontier model for its word
   * count, and gave "refactor the auth layer" the cheap tier for its brevity.
   */
  if (input.complexity) {
    if (input.complexity === 'trivial') {
      return {
        model: MODELS.fast,
        effort: 'low',
        caps: input.hasTools ? CHEAP_TOOL_CAPS : CHEAP_CAPS,
        decidedBy: 'classifier',
        reason: 'Judged trivial — cheap model.',
      };
    }
    if (input.complexity === 'hard') {
      return {
        model: MODELS.frontier,
        effort: 'high',
        caps: DEEP_CAPS,
        decidedBy: 'classifier',
        // §11 requires a recorded reason for escalation, not just a decision.
        reason: 'Judged complex — frontier model with room to think.',
      };
    }
    /**
     * Moderate is real work, whatever its length.
     *
     * Found by running it: "Design a migration strategy for sharding our
     * Postgres users table" is sixty-six characters and was landing on the cheap
     * tier because it was short. A verdict of moderate means several steps or a
     * piece of writing or code — that earns the standard tier regardless of how
     * briefly it was asked for. "No opinion" is a null verdict, not this one,
     * and falls through to the heuristic below.
     */
    return {
      model: MODELS.frontier,
      effort: 'medium',
      caps: STANDARD_CAPS,
      decidedBy: 'classifier',
      reason: 'Judged to need several steps — standard tier.',
    };
  }

  // Short owner messages are overwhelmingly small talk or one-line instructions.
  if (input.textLength < 120) {
    return {
      model: MODELS.fast,
      effort: 'low',
      caps: input.hasTools ? CHEAP_TOOL_CAPS : CHEAP_CAPS,
      decidedBy: 'heuristic',
      reason: input.hasTools
        ? 'Short message, tools available — cheap model with room to use them.'
        : 'Short message — no classifier call needed.',
    };
  }

  return {
    model: MODELS.frontier,
    effort: 'medium',
    caps: STANDARD_CAPS,
    decidedBy: 'heuristic',
    reason: 'Substantial owner request.',
  };
}
