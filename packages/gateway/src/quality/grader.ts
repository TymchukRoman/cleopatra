/**
 * Rubric and independent grader (Blueprint §6).
 *
 * The most stealable idea from Managed Agents: for any recurring deliverable,
 * write down what "good" looks like, then have a **separate** model call judge the
 * output and send it back for another pass until it clears the bar.
 *
 * "Separate" is doing real work in that sentence. The grader runs on **fresh
 * context** — it does not see the worker's reasoning, only the rubric and the
 * output. A grader that watched the worker convince itself tends to be convinced
 * too, which turns the whole loop into an expensive way to agree with yourself.
 *
 * The cost has to stay visible: grader iterations are counted into the task's
 * quota consumption and reported separately, or the anomaly baseline quietly
 * absorbs them and stops detecting anything (Concerns §11).
 */

export interface RubricCriterion {
  id: string;
  /** What good looks like, in one sentence. */
  requirement: string;
  /** A criterion that must pass. A failed one blocks regardless of score. */
  mandatory: boolean;
}

export interface Rubric {
  deliverable: string;
  criteria: RubricCriterion[];
  /** Fraction of non-mandatory criteria that must pass. */
  passThreshold: number;
}

export interface CriterionVerdict {
  id: string;
  passed: boolean;
  note: string;
}

export interface GradeResult {
  passed: boolean;
  score: number;
  verdicts: CriterionVerdict[];
  /** What to tell the worker on the next pass. Empty when it passed. */
  feedback: string;
}

export function grade(rubric: Rubric, verdicts: CriterionVerdict[]): GradeResult {
  const byId = new Map(verdicts.map((v) => [v.id, v]));
  const mandatory = rubric.criteria.filter((c) => c.mandatory);
  const optional = rubric.criteria.filter((c) => !c.mandatory);

  // A missing verdict counts as a failure. Silence from the grader is not consent.
  const mandatoryFailed = mandatory.filter((c) => byId.get(c.id)?.passed !== true);
  const optionalPassed = optional.filter((c) => byId.get(c.id)?.passed === true);

  const score = optional.length === 0 ? 1 : optionalPassed.length / optional.length;
  const passed = mandatoryFailed.length === 0 && score >= rubric.passThreshold;

  const failures = rubric.criteria.filter((c) => byId.get(c.id)?.passed !== true);
  const feedback = passed
    ? ''
    : failures
        .map((c) => `- ${c.requirement}${byId.get(c.id)?.note ? ` (${byId.get(c.id)!.note})` : ''}`)
        .join('\n');

  return { passed, score, verdicts, feedback };
}

export interface IterationState {
  attempt: number;
  maxAttempts: number;
  /** Grader turns spent so far, tracked separately from the worker's. */
  graderTurnsUsed: number;
}

export type LoopDecision =
  | { action: 'accept'; reason: string }
  | { action: 'retry'; attempt: number; feedback: string }
  | { action: 'give-up'; reason: string; deliverBest: true };

/**
 * Decides what happens after a grade.
 *
 * Exhausting the budget **delivers the best attempt anyway**, flagged. Producing
 * nothing after spending the quota is the worst of both outcomes: the owner gets
 * no deliverable *and* pays for four attempts.
 */
export function nextIteration(state: IterationState, result: GradeResult): LoopDecision {
  if (result.passed) {
    return { action: 'accept', reason: `Cleared the bar on attempt ${state.attempt}.` };
  }
  if (state.attempt >= state.maxAttempts) {
    return {
      action: 'give-up',
      reason: `Did not clear the bar after ${state.maxAttempts} attempts — sending the best one, flagged.`,
      deliverBest: true,
    };
  }
  return { action: 'retry', attempt: state.attempt + 1, feedback: result.feedback };
}

/** Split out so the digest and anomaly baseline can see what the loop cost. */
export interface LoopCost {
  workerTurns: number;
  graderTurns: number;
  attempts: number;
}

export function describeLoopCost(cost: LoopCost): string {
  return (
    `${cost.attempts} attempt${cost.attempts === 1 ? '' : 's'} · ` +
    `${cost.workerTurns} worker turns · ${cost.graderTurns} grader turns`
  );
}
