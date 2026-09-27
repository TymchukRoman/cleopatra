import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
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

  /**
   * Writing one from the dashboard (D-72).
   *
   * The library was read-only: teaching her anything meant finding the state
   * directory, making a `.md` file with the right frontmatter, and restarting
   * — and the header above calls skills "the highest-leverage customisation
   * surface there is". The highest-leverage surface had no surface.
   *
   * ## What this is *not*
   *
   * Nothing above changes. There is still no install command, no registry and
   * no auto-update — the poisoned-marketplace threat (Concerns §8) is about
   * skills arriving from *elsewhere*, and this is the owner writing their own
   * in their own dashboard, where they can see every word of it.
   *
   * The rule that keeps it that way: **the write path is a session route and
   * must never be reachable by a run.** A skill is instructions, so a run that
   * could write one could rewrite the instructions of every run after it —
   * which is how a single poisoned page becomes permanent. That is why there
   * is no MCP tool here and why `/api/skills` must stay out of the run-token
   * set (D-01, D-02).
   */
  write(name: string, raw: string): Skill {
    const safe = safeName(name);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, `${safe}.md`), raw, 'utf8');
    this.load();
    // From the library, so what comes back is what the loader made of it —
    // frontmatter included. Returning the input would let the caller show a
    // skill that parses differently from the one that will actually be used.
    return this.all().find((s) => s.name === safe)!;
  }

  remove(name: string): boolean {
    const path = join(this.dir, `${safeName(name)}.md`);
    if (!existsSync(path)) return false;
    rmSync(path);
    this.load();
    return true;
  }

  /** The raw file, frontmatter and all — what an editor has to show. */
  raw(name: string): string | null {
    const path = join(this.dir, `${safeName(name)}.md`);
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  }
}

export class BadSkillName extends Error {}

/**
 * A filename, and nothing else.
 *
 * The name reaches this from a URL, so `..` and separators are the obvious
 * hazard — a skill called `../../runner-settings` would be a write outside the
 * library. Rejected rather than sanitised: silently renaming what the owner
 * typed produces a skill they cannot find again.
 */
function safeName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60 || !/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(trimmed)) {
    throw new BadSkillName(
      'A skill name is letters, numbers, spaces, dashes and underscores — up to 60 of them.',
    );
  }
  return trimmed;
}
