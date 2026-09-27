import { z } from 'zod';

/**
 * Named ways of working — "Money", "Travel", "The book" (D-90, ledger #246).
 *
 * Every frontier product has these: Custom GPTs, Gems, Projects, AnythingLLM
 * workspaces. What they buy is not capability, it is *not having to say the
 * same thing every time* — the standing instructions ("amounts in GBP, never
 * round", "I am flying from Lviv") that are true for a whole class of
 * conversation and tedious to repeat.
 *
 * ## A persona is not a profile, and this is the whole design
 *
 * `ProfileName` is the D-02 boundary. It is chosen from *what the message is* —
 * whether it reads untrusted content, whether it executes on the host — and it
 * is deliberately not something the owner sets, because the one thing an
 * attacker would most like to influence is which side of that line a run lands
 * on.
 *
 * A persona is on a different axis entirely: preference, not permission. It may
 * add instructions and it may **narrow** the toolset. It cannot name a profile,
 * cannot grant a tool, and cannot reach an engine — `resolveRunOptions`
 * intersects its tools with the profile's, so naming one the profile does not
 * have wins nothing.
 *
 * **A persona that could widen a run would be a profile with a friendly name**,
 * and the whole security model of this product is that those are different
 * things.
 *
 * ## Instructions are the owner's own words
 *
 * They are prepended to the prompt, so they are read by a model — which makes
 * them exactly as dangerous as anything else the owner types, and no more. What
 * matters is that nothing *else* can write them: a persona is created through
 * the dashboard or the CLI and there is no tool that makes one, because a run
 * that could write its own standing instructions could write itself a new
 * personality and keep it.
 */

export const Persona = z.object({
  /** Lowercase, hyphenated — it appears in the ledger beside the run. */
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  label: z.string().min(1).max(60),
  /** What is always true for this kind of conversation. The owner's own words. */
  instructions: z.string().max(4000),
  /**
   * The only tools a run under this persona may reach. Absent means the
   * profile's own set, which is the old behaviour.
   */
  tools: z.array(z.string().max(120)).max(60).optional(),
  /** A ceiling, never a floor. The router may still choose lower. */
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
});

export type Persona = z.infer<typeof Persona>;

/** What a persona contributes to a turn. Narrowing only, by construction. */
export function asRunOptions(persona: Persona | null): { effort?: string; tools?: string[] } {
  if (!persona) return {};
  return {
    ...(persona.effort ? { effort: persona.effort } : {}),
    ...(persona.tools ? { tools: persona.tools } : {}),
  };
}

/**
 * The instructions, as a block to sit above the owner's message.
 *
 * Labelled and fenced so the model can tell standing instructions from the
 * thing being asked — and, more usefully, so *the owner* can tell when a
 * surprising answer came from something they set up in March and forgot.
 */
export function preamble(persona: Persona | null): string {
  if (!persona || !persona.instructions.trim()) return '';
  return [
    `Standing instructions for "${persona.label}", set by the owner:`,
    persona.instructions.trim(),
    '',
  ].join(String.fromCharCode(10));
}

/**
 * Read a stored row, refusing to throw.
 *
 * A row written by an older build or edited by hand reads as *no persona*,
 * which is the behaviour every conversation had before this existed. A chat
 * that silently loses its standing instructions is a bad day; a chat that
 * cannot start is a worse one.
 */
export function readPersona(raw: string | null): Persona | null {
  if (!raw) return null;
  try {
    const parsed = Persona.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** What a persona does, in one line, for the row that lists them. */
export function sayPersona(persona: Persona): string {
  const parts: string[] = [];
  if (persona.effort) parts.push(`at most ${persona.effort} effort`);
  if (persona.tools) {
    parts.push(persona.tools.length === 0
      ? 'no tools'
      : `${persona.tools.length} tool${persona.tools.length === 1 ? '' : 's'}`);
  }
  const words = persona.instructions.trim().split(/\s+/).filter(Boolean).length;
  if (words > 0) parts.push(`${words} words of standing instruction`);
  return parts.length > 0 ? parts.join(', ') : 'nothing set yet';
}
