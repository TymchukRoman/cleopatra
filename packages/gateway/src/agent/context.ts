import { timeContext } from './time.js';
import { assembleContext, budgetFor, estimateTokens, type ContextPiece } from './context-budget.js';
import { Provenance, type Source } from './provenance.js';
import type { SkillLibrary } from '../quality/skills.js';
import type { ProfileName } from '../mcp/tools.js';

/**
 * What Cleopatra knows before she reads the message (Blueprint §4).
 *
 * Two things go in, in this order, because that is their order of authority:
 * the clock and the playbooks for this kind of work. Everything here is
 * trusted-by-construction — it comes from the owner, never from anything
 * fetched (Concerns §2, §9).
 *
 * It is assembled once per *session*, not once per turn. A resumed session
 * already holds it, and repeating it every message would spend the budget on
 * something the model can already see.
 */

export interface ContextInput {
  skills: SkillLibrary;
  timezone: string;
  runProfile: ProfileName;
  jobProfile: string | null;
  taskType: string;
  now: Date;
  previousMessageAt?: Date | undefined;
  /** Prepended when a sub-agent is driving (quality/subagents.ts). */
  brief?: string | undefined;
  /**
   * Playbooks the owner picked by hand, instead of the ones that would apply
   * (issue 3).
   *
   * Still filtered by run profile inside the library: a playbook written for
   * host work, loaded into a run that is reading the open web, is instructions
   * sitting next to attacker-authored text. Choosing a skill picks from what
   * this profile may already load — it does not reach past that.
   */
  chosenSkills?: string[] | undefined;
}

export interface AssembledPrompt {
  /** The block prepended to the first message of a session. */
  text: string;
  included: string[];
  dropped: string[];
  tokensUsed: number;
  tokensBudget: number;
  /**
   * What of the owner's actually went in (ledger #112).
   *
   * Collected here, where the assembling happens, rather than worked out
   * afterwards — deciding later which documents *look* relevant would be a
   * guess, and a guess is what this exists to remove.
   */
  sources: Source[];
}

/** A short line for every turn, including resumed ones. Time moves; memory does not. */
export function timeLine(now: Date, timezone: string, previousMessageAt?: Date): string {
  const t = timeContext(now, timezone, previousMessageAt);
  const gap = t.sinceLastMessage ? `, last message ${t.sinceLastMessage}` : '';
  return `[${t.localDate} ${t.localTime} ${t.timezone}, ${t.partOfDay}${gap}]`;
}

export function assemblePrompt(input: ContextInput): AssembledPrompt {
  const sections = new Map<string, string>();

  /**
   * What of the owner's goes in, recorded as it goes (ledger #112).
   *
   * Here rather than afterwards: deciding later which documents *look*
   * relevant would be a guess, and a guess is exactly what a provenance list
   * exists to remove.
   */
  const provenance = new Provenance();

  if (input.brief) sections.set('brief', input.brief);
  sections.set('time', timeLine(input.now, input.timezone, input.previousMessageAt));

  /**
   * The owner's choice, narrowed to what this profile may load.
   *
   * The intersection is the point. `assembleNamed` on its own would let a picker
   * load a host-work playbook into a run that is reading the open web, which is
   * the exact adjacency the `profile` field on a skill exists to prevent.
   */
  const allowedHere = new Set(
    input.skills.for(input.jobProfile, input.runProfile).map((skill) => skill.name),
  );
  const skills = input.chosenSkills
    ? input.skills.assembleNamed(input.chosenSkills.filter((name) => allowedHere.has(name)))
    : input.skills.assemble(input.jobProfile, input.runProfile);
  if (skills) sections.set('skills', `Playbooks that apply here:\n${skills}`);

  // Priorities are about what survives a tight budget, not about ordering. The
  // brief and the clock are pinned: a sub-agent that loses its brief is the wrong
  // sub-agent, and a run that loses the date starts guessing what "tomorrow" means.
  const priority: Record<string, ContextPiece['priority']> = {
    brief: 'pinned',
    time: 'pinned',
    skills: 'low',
  };

  const pieces: ContextPiece[] = [...sections].map(([id, text]) => ({
    id,
    tokens: estimateTokens(text),
    priority: priority[id] ?? 'low',
  }));

  const budget = budgetFor(input.taskType);
  const assembled = assembleContext(pieces, budget);

  const text = assembled.included
    .map((id) => sections.get(id))
    .filter((s): s is string => Boolean(s))
    .join('\n\n');

  /**
   * The skills that actually loaded, named.
   *
   * A playbook shapes an answer, so leaving it out of the provenance would be
   * an omission.
   */
  for (const skill of input.chosenSkills && input.chosenSkills.length > 0
    ? input.skills.byNames(input.chosenSkills)
    : input.skills.for(input.jobProfile, input.runProfile)) {
    provenance.used('skill', skill.name);
  }

  return {
    text,
    included: assembled.included,
    dropped: assembled.dropped,
    tokensUsed: assembled.tokensUsed,
    tokensBudget: assembled.tokensBudget,
    sources: provenance.list(),
  };
}
