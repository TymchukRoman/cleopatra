import { z } from 'zod';

import { ROLES, WORKER_ROLES, canHandTo } from './roles.js';
import { extractJson } from '../engines/local.js';

/**
 * What the crew decides, in shapes that cannot stall a run (issue 2).
 *
 * Every value here arrives as text from a model, so the question each schema
 * answers is not "is this valid" but **"what happens to the run if this is
 * wrong"**. The old code answered that question once, badly: a planner whose
 * prose did not end in `NEXT_ROLE: coder` produced no successor, and no
 * successor was treated as *finished*. A plan was written, no code was, and the
 * owner was told it was done.
 *
 * So the rules here are all the same rule. A malformed answer produces a
 * **degraded but honest** outcome — a fallback that is recorded as a fallback —
 * never a silent success.
 */

/** How many assignments one plan may create. */
const MAX_ASSIGNMENTS = 12;

const RoleName = z.enum(WORKER_ROLES as unknown as [string, ...string[]]);

/**
 * Which agents this task needs.
 *
 * Unknown roles are dropped rather than rejected: a model that names three good
 * roles and one invented one has still answered usefully, and refusing the whole
 * answer would fall back to the expensive default over a typo.
 */
export const CrewChoice = z.object({
  crew: z.array(z.string().max(40))
    .min(1)
    .max(6)
    .transform((names) => names.filter((name): name is string => name in ROLES))
    .refine((names) => names.length > 0, 'no role in that crew exists'),
  reason: z.string().max(400).default(''),
});

export type CrewChoice = z.infer<typeof CrewChoice>;

/**
 * One unit of work, and what it waits for.
 *
 * `dependsOn` is what makes concurrency expressible at all — without it the only
 * safe order is "one at a time", which is what the plan is supposed to improve
 * on.
 */
export const Assignment = z.object({
  id: z.string().min(1).max(40),
  role: RoleName,
  instruction: z.string().min(1).max(4000),
  dependsOn: z.array(z.string().max(40)).max(MAX_ASSIGNMENTS).default([]),
});

export type Assignment = z.infer<typeof Assignment>;

export const PlanAssignments = z.object({
  // Capped: a planner asked for "everything" can otherwise open twenty frontier
  // runs at once, which is a week of quota in a minute.
  assignments: z.array(Assignment).min(1).max(MAX_ASSIGNMENTS),
});

export type PlanAssignments = z.infer<typeof PlanAssignments>;

export type Handoff =
  | { kind: 'complete' }
  | { kind: 'handoff'; to: string; instruction: string }
  | { kind: 'none' };

const DONE = /\bWORKFLOW[_ ]COMPLETE\b/i;
const NEXT_LINE = /\bNEXT[_ ]ROLE:\s*([a-z]+)/i;

/**
 * What a role said it wanted to happen next.
 *
 * Three readings, in order of how much they tell us, because the old single
 * reading was the bug. A model that writes a JSON block is being explicit; one
 * that writes `NEXT_ROLE: coder` is following the older instruction, which half
 * the prompts in this tree still give; one that writes neither has not decided,
 * and **that is a third answer, not the second one**.
 *
 * Completion is checked first. A role that says it is finished and also names a
 * successor out of habit is finished — the alternative is a run that cannot end.
 */
export function parseHandoff(text: string, from?: string): Handoff {
  if (DONE.test(text)) return { kind: 'complete' };

  const json = extractJson(text);
  if (json) {
    try {
      const parsed = JSON.parse(json) as { next?: unknown; instruction?: unknown };
      const to = typeof parsed.next === 'string' ? parsed.next.toLowerCase() : null;
      if (to && legal(from, to)) {
        return {
          kind: 'handoff',
          to,
          instruction: typeof parsed.instruction === 'string' && parsed.instruction.trim()
            ? parsed.instruction
            : text,
        };
      }
    } catch { /* not a handoff block — fall through to the line form */ }
  }

  const named = NEXT_LINE.exec(text)?.[1]?.toLowerCase();
  if (named && legal(from, named)) return { kind: 'handoff', to: named, instruction: text };

  return { kind: 'none' };
}

/** A named role has to exist, and has to be reachable from where we are. */
function legal(from: string | undefined, to: string): boolean {
  if (!(to in ROLES)) return false;
  return from === undefined
    ? (WORKER_ROLES as readonly string[]).includes(to)
    : canHandTo(from, to);
}

/** The contract the evaluator is held to. Kept beside the schema it must satisfy. */
export function evaluationBrief(task: string): string {
  return [
    'Decide which agents this task needs. Answer with JSON only:',
    '',
    '{ "crew": ["coder"], "reason": "one line" }',
    '',
    `Available: ${WORKER_ROLES.join(', ')}.`,
    '',
    'Choose the SMALLEST crew that can do the job:',
    '  - A typo, a rename, a one-file change → ["coder"].',
    '  - Something with several steps, or that touches code you must read first',
    '    → ["planner", "coder"].',
    '  - Anything whose result has to be verified by running it',
    '    → add "tester".',
    '  - Add "reviewer" only when correctness is genuinely hard to see.',
    '',
    'A planner for a one-line change costs a frontier call to produce one',
    'sentence. Do not hire one out of politeness.',
    '',
    `The owner asked for:\n<task>\n${task.slice(0, 4000)}\n</task>`,
  ].join('\n');
}

/** The contract the planner is held to. */
export function planningBrief(crew: string[], task: string): string {
  return [
    'Break this into assignments. Answer with JSON only:',
    '',
    '{ "assignments": [',
    '    { "id": "a", "role": "coder", "instruction": "what to do, in full" },',
    '    { "id": "b", "role": "tester", "instruction": "...", "dependsOn": ["a"] }',
    '] }',
    '',
    `You may assign to: ${crew.filter((r) => r !== 'planner').join(', ')}.`,
    '',
    'Rules:',
    '  - An instruction is read on its own, by an agent that cannot see this',
    '    plan. Write it in full. "Do step two" is not an instruction.',
    '  - Leave dependsOn empty for anything that can start immediately.',
    '    Assignments with no unmet dependency RUN AT THE SAME TIME, so two',
    '    independent pieces of work should be two assignments.',
    '  - Only add a dependency where one genuinely exists. A false dependency',
    '    costs wall-clock for nothing.',
    '  - Do not write the code yourself.',
    '',
    `The owner asked for:\n<task>\n${task.slice(0, 4000)}\n</task>`,
  ].join('\n');
}

/**
 * Reads a plan, or says it could not.
 *
 * Returning `null` rather than throwing because the caller has a real fallback —
 * one coder carrying the planner's prose — and an exception here would end the
 * run on a document, which is the original bug wearing a different hat.
 */
export function readPlan(text: string, crew: string[]): Assignment[] | null {
  const json = extractJson(text);
  if (!json) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  const result = PlanAssignments.safeParse(parsed);
  if (!result.success) return null;

  // The crew is the budget the evaluator set. A planner assigning work to a
  // reviewer nobody hired is how a "simple" task becomes four frontier calls.
  const allowed = result.data.assignments.filter((a) => crew.includes(a.role));
  return allowed.length > 0 ? allowed : null;
}
