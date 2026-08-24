import { timeContext } from '../memory/time.js';
import { assembleContext, budgetFor, estimateTokens, type ContextPiece } from '../memory/context-budget.js';
import type { MemoryStore } from '../memory/memory-store.js';
import type { SkillLibrary } from '../quality/skills.js';
import type { ProfileName } from '../mcp/tools.js';

/**
 * What Cleopatra knows before she reads the message (Blueprint §4).
 *
 * Three things go in, in this order, because that is their order of authority:
 * the clock, the owner's standing instructions, and the playbooks for this kind
 * of work. Everything here is trusted-by-construction — it comes from the owner
 * or from Cleopatra's own reviewed memory, never from anything fetched.
 *
 * The quarantine namespace is not merely omitted; it is not reachable from this
 * file at all. `readTrusted` throws on it, and the assembler drops anything
 * flagged quarantined regardless of budget. Two independent refusals for the same
 * rule, because this is the path where an injected instruction would become
 * permanent (Concerns §2, §9).
 *
 * It is assembled once per *session*, not once per turn. A resumed session
 * already holds it, and repeating it every message would spend the budget on
 * something the model can already see.
 */

export interface ContextInput {
  memory: MemoryStore;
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
}

/** A short line for every turn, including resumed ones. Time moves; memory does not. */
export function timeLine(now: Date, timezone: string, previousMessageAt?: Date): string {
  const t = timeContext(now, timezone, previousMessageAt);
  const gap = t.sinceLastMessage ? `, last message ${t.sinceLastMessage}` : '';
  return `[${t.localDate} ${t.localTime} ${t.timezone}, ${t.partOfDay}${gap}]`;
}

export function assemblePrompt(input: ContextInput): AssembledPrompt {
  const sections = new Map<string, string>();

  if (input.brief) sections.set('brief', input.brief);
  sections.set('time', timeLine(input.now, input.timezone, input.previousMessageAt));

  // Owner-written, agent-unwritable. Standing instructions she cannot be talked
  // into editing are the reason this namespace exists.
  const profile = input.memory.readSafe('profile', 'owner');
  if (profile.ok && profile.content) {
    sections.set('profile', `What you know about the owner:\n${profile.content.trim()}`);
  } else if (!profile.ok) {
    // Corrupt memory degrades to amnesia with an alert, never a crash loop.
    sections.set('memory-warning', `Your profile memory could not be read (${profile.reason}). Work without it and say so.`);
  }

  const learned = input.memory.readSafe('preferences', 'learned');
  if (learned.ok && learned.content) {
    sections.set('preferences', `Things you have learned and they approved:\n${learned.content.trim()}`);
  }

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
    'memory-warning': 'pinned',
    profile: 'high',
    preferences: 'normal',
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

  return {
    text,
    included: assembled.included,
    dropped: assembled.dropped,
    tokensUsed: assembled.tokensUsed,
    tokensBudget: assembled.tokensBudget,
  };
}
