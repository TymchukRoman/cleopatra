import { z } from 'zod';

/**
 * What runs next, and on what condition (D-92, ledger #250).
 *
 * An automation has been able to chain since ledger #153 — `then_run` names one
 * job to run afterwards — and to fall back on failure since #152. Between those
 * two there is no *choice*: "if the sweep found something, write it up;
 * otherwise do nothing" is the shape of most useful chains and could not be
 * expressed at all. The alternative was one prompt hoping the model held the
 * whole thing together, which is exactly the kind of work that fails silently
 * at 4am.
 *
 * ## The conditions are about the run, not about the world
 *
 * `failed`, `quiet` and `said` are the three things that can be known about a
 * completed run without asking anybody. There is deliberately no arithmetic, no
 * comparison against an external value, and no way to branch on a number a
 * fetched page produced — a flow builder that could do that would need an
 * expression language, and an expression language is a program the owner cannot
 * read at a glance.
 *
 * ## `said` matches the owner's own phrase
 *
 * The one condition that touches the run's output. The phrase is written by the
 * owner and the result is a boolean — the same shape a phrase watch has had
 * since D-49. Nothing from the output crosses into the branch decision except
 * "did your words appear", which is not a channel anything can be smuggled
 * through.
 */

export const Branch = z.object({
  /**
   * `always` is the old `then_run`, kept so a chain written before this still
   * means what it meant.
   */
  when: z.enum(['always', 'failed', 'quiet', 'said']),
  /** Required for `said`, ignored otherwise. The owner's own words. */
  phrase: z.string().max(200).optional(),
  /** The automation to run. Validated against the job book by the caller. */
  run: z.string().regex(/^[a-z0-9-]{2,60}$/),
});

export type Branch = z.infer<typeof Branch>;

/** At most a handful: a chain nobody can read at a glance is a program. */
export const Branches = z.array(Branch).max(6);
export type Branches = z.infer<typeof Branches>;

export interface RunOutcome {
  ok: boolean;
  /** What the run produced. Read only for a `said` test. */
  text: string;
}

/** Below this, a run said nothing worth passing on. */
const QUIET = 40;

/**
 * Which branch applies, in order, or null.
 *
 * **First match wins, and order is the owner's.** A rule list where the most
 * specific has to come first is one people get wrong; a list evaluated in the
 * order it is written is one they can read down. `always` last is therefore the
 * "otherwise" everybody expects it to be, and `always` first shadows the rest —
 * which is visible on the screen rather than surprising at 4am.
 */
export function chooseBranch(branches: Branches, outcome: RunOutcome): Branch | null {
  for (const branch of branches) {
    switch (branch.when) {
      case 'failed':
        if (!outcome.ok) return branch;
        break;
      case 'quiet':
        // A successful run that produced nothing worth passing on. Distinct
        // from failure: the sweep worked and found nothing, which is the
        // commonest outcome of any monitoring job and the one people most want
        // to branch on.
        if (outcome.ok && outcome.text.trim().length < QUIET) return branch;
        break;
      case 'said':
        if (!branch.phrase) break;
        if (outcome.ok && outcome.text.toLowerCase().includes(branch.phrase.toLowerCase())) {
          return branch;
        }
        break;
      case 'always':
        // Deliberately fires on a failed run too: "whatever happens, tell me"
        // is a thing people mean, and a branch that silently skipped failures
        // would make an escalation chain stop exactly when it mattered.
        return branch;
    }
  }
  return null;
}

/** A branch, in one line, for the row that shows the chain. */
export function sayBranch(branch: Branch): string {
  switch (branch.when) {
    case 'always': return `then run ${branch.run}`;
    case 'failed': return `if it fails, run ${branch.run}`;
    case 'quiet': return `if it finds nothing, run ${branch.run}`;
    case 'said': return `if it mentions "${branch.phrase ?? ''}", run ${branch.run}`;
  }
}

/**
 * Whether a chain can loop back on itself.
 *
 * A cycle is not a clever workflow, it is a job that runs for ever spending
 * quota unattended — the failure the `run:<name>` fallback already refuses for
 * the single-step case. This is the same refusal for a graph.
 */
export function findsCycle(
  from: string,
  branchesOf: (name: string) => Branches,
  seen: Set<string> = new Set(),
): string[] | null {
  if (seen.has(from)) return [...seen, from];
  const walked = new Set(seen).add(from);

  for (const branch of branchesOf(from)) {
    const cycle = findsCycle(branch.run, branchesOf, walked);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * Read a stored chain, refusing to throw.
 *
 * An unreadable value means "no branching", which is the behaviour every
 * automation had before this existed. A job that silently stops chaining is a
 * bad day; a scheduler that cannot start is a worse one.
 */
export function readBranches(raw: string | null): Branches {
  if (!raw) return [];
  try {
    const parsed = Branches.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
