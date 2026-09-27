import { z } from 'zod';

/**
 * What one automation may do, and how hard it may think (D-81, ledger #225).
 *
 * Budgets are global (D-08) and blast radius is per-profile (D-02). Neither is
 * per *job* — so the hourly watch-summary and the monthly deep review are given
 * identical licence, and the only cost control in the product is auto-pause,
 * which fires on nobody reading the output rather than on anything being
 * expensive.
 *
 * ## Narrowing only, and that is the whole security argument
 *
 * Both fields are intersected with the profile by `resolveRunOptions`, which is
 * where D-02 is actually enforced. Nothing written here can grant a capability:
 * a guardrail naming `host_exec` on a job running under a sandboxed profile
 * gets nothing, because the intersection is empty on that side too. **A
 * guardrail that could widen a run would be a permission system with a text
 * box** — the exact thing the approval model exists instead of.
 *
 * That asymmetry is what makes it safe to store a guardrail as JSON in a column
 * and to let the owner edit it in a form. The worst a corrupted value can do is
 * make a job unable to do its work, which is visible the next time it runs.
 */

export const Guardrails = z.object({
  /**
   * The hardest this job may think.
   *
   * A ceiling, not a setting: the router may still choose lower. "This job is
   * a weekly summary and must never cost `max`" is the sentence, and it is one
   * the router cannot infer because effort is chosen from what the prompt looks
   * like rather than from what the job is for.
   */
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  /**
   * The only tools this job may reach.
   *
   * Absent means "whatever the profile allows", which is the old behaviour.
   * An empty array is meaningful and different: nothing at all, which is what
   * a dry run wants.
   */
  tools: z.array(z.string().max(120)).max(60).optional(),
});

export type Guardrails = z.infer<typeof Guardrails>;

/**
 * Read a stored value, refusing to throw.
 *
 * A column can hold anything — an older build, a hand-edited file, a half-
 * written write. `null` is the honest answer for all of them, and it means the
 * behaviour every automation had before this existed. A job that silently lost
 * its ceiling is a worse outcome than one that never had it, so this is also
 * why the value is validated on the way *in* rather than only here.
 */
export function readGuardrails(raw: string | null): Guardrails | null {
  if (!raw) return null;
  try {
    const parsed = Guardrails.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** For the store column. Null when there is nothing to say. */
export function writeGuardrails(g: Guardrails | null | undefined): string | null {
  if (!g) return null;
  const kept: Guardrails = {};
  if (g.effort) kept.effort = g.effort;
  if (g.tools) kept.tools = g.tools;
  return Object.keys(kept).length === 0 ? null : JSON.stringify(kept);
}

/**
 * The run options a job's guardrails imply.
 *
 * Shaped as `RunOptionsChoice` because that is the one channel into a turn that
 * is already understood to be narrowing-only — reusing it means there is no
 * second place where "what may this run do" is decided, and therefore no second
 * place for the two to disagree.
 */
export function asRunOptions(g: Guardrails | null): { effort?: string; tools?: string[] } {
  if (!g) return {};
  return {
    ...(g.effort ? { effort: g.effort } : {}),
    ...(g.tools ? { tools: g.tools } : {}),
  };
}

/**
 * A description a person can check at a glance.
 *
 * On the row, not behind an edit screen: a limit nobody can see is one nobody
 * remembers setting, and the first symptom is a job that mysteriously stopped
 * being able to do its work.
 */
export function sayGuardrails(g: Guardrails | null): string | null {
  if (!g) return null;
  const parts: string[] = [];
  if (g.effort) parts.push(`at most ${g.effort} effort`);
  if (g.tools) {
    parts.push(g.tools.length === 0
      ? 'no tools at all'
      : `${g.tools.length} tool${g.tools.length === 1 ? '' : 's'} only`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}
