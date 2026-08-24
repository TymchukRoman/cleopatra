import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ProfileName } from '../mcp/tools.js';

/**
 * Skills — instruction packs (Blueprint §6).
 *
 * Markdown playbooks loaded into the prompt per task type: "how I like trip
 * planning done", "how to structure a research memo". Cheap to write, large
 * behaviour payoff, and the highest-leverage customisation surface there is.
 *
 * They are **files in the owner's own repo, reviewed by the owner** — never
 * installed from anywhere. The largest real-world agent attack to date was a
 * poisoned skills marketplace, and instruction files are executable as far as a
 * model is concerned (Concerns §8). So there is deliberately no install command,
 * no registry, and no auto-update: a loader and a directory, nothing more.
 */

export interface Skill {
  name: string;
  /** When to use it — matched against the task's job profile. */
  appliesTo: string[];
  /** Which run profile it may be loaded into. */
  profile: ProfileName | null;
  body: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;

export function parseSkill(name: string, raw: string): Skill {
  const match = FRONTMATTER.exec(raw);
  if (!match) {
    // No frontmatter is fine — a plain playbook applies everywhere.
    return { name, appliesTo: [], profile: null, body: raw.trim() };
  }

  const [, front = '', body = ''] = match;
  const meta: Record<string, string> = {};
  for (const line of front.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }

  return {
    name,
    appliesTo: (meta['applies-to'] ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    profile: (meta['profile'] as ProfileName | undefined) ?? null,
    body: body.trim(),
  };
}

export class SkillLibrary {
  private skills: Skill[] = [];

  constructor(private readonly dir: string) {}

  load(): number {
    if (!existsSync(this.dir)) {
      this.skills = [];
      return 0;
    }
    this.skills = readdirSync(this.dir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => parseSkill(f.replace(/\.md$/, ''), readFileSync(join(this.dir, f), 'utf8')));
    return this.skills.length;
  }

  /**
   * Skills applicable to a task.
   *
   * A skill declaring a profile is only loaded into that profile. This is not
   * tidiness: a playbook written for host work, loaded into a run that is reading
   * the open web, is instructions sitting next to attacker-authored text.
   */
  for(jobProfile: string | null, runProfile: ProfileName): Skill[] {
    return this.skills.filter((skill) => {
      if (skill.profile !== null && skill.profile !== runProfile) return false;
      if (skill.appliesTo.length === 0) return true;
      return jobProfile !== null && skill.appliesTo.includes(jobProfile);
    });
  }

  /** Assembled for the prompt, with a budget so a big library cannot crowd out the task. */
  assemble(jobProfile: string | null, runProfile: ProfileName, maxChars = 8000): string {
    const chosen = this.for(jobProfile, runProfile);
    const out: string[] = [];
    let used = 0;

    for (const skill of chosen) {
      const block = `## ${skill.name}\n\n${skill.body}`;
      if (used + block.length > maxChars) continue;
      out.push(block);
      used += block.length;
    }
    return out.join('\n\n');
  }

  /**
   * Exactly the skills named, in the library's own order.
   *
   * For the owner choosing playbooks by hand (issue 3). A name that matches
   * nothing is silently absent rather than an error: the library is reloaded
   * from disk, so a chosen skill can legitimately stop existing between the
   * moment the picker was rendered and the moment the message was sent.
   */
  byNames(names: string[]): Skill[] {
    const wanted = new Set(names);
    return this.skills.filter((skill) => wanted.has(skill.name));
  }

  /** Assembled from a chosen subset, with the same budget as `assemble`. */
  assembleNamed(names: string[], maxChars = 8000): string {
    const out: string[] = [];
    let used = 0;

    for (const skill of this.byNames(names)) {
      const block = `## ${skill.name}\n\n${skill.body}`;
      if (used + block.length > maxChars) continue;
      out.push(block);
      used += block.length;
    }
    return out.join('\n\n');
  }

  all(): Skill[] {
    return [...this.skills];
  }
}
