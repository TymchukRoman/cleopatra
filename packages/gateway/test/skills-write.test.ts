import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillLibrary, BadSkillName } from '../src/quality/skills.js';

/**
 * Teaching her something without a text editor (D-72).
 *
 * `SkillLibrary` had `load`, `for`, `assemble` and `all` — read, read, read,
 * read. Its own header calls skills "the highest-leverage customisation surface
 * there is", and reaching that surface meant finding the state directory,
 * writing a `.md` file with the right frontmatter, and restarting.
 *
 * What must NOT change is where skills come from. Concerns §8 is about skills
 * arriving from *elsewhere* — a registry, an install command, an auto-update —
 * because instructions are executable as far as a model is concerned. Writing
 * your own in your own dashboard is the opposite of that, and the rule holding
 * the line is that the write path is a session route: no MCP tool, and never in
 * the run-token set. A run that could write a skill could rewrite the
 * instructions of every run after it.
 */

let dir: string;
let library: SkillLibrary;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-skills-'));
  library = new SkillLibrary(join(dir, 'skills'));
  library.load();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const PLAYBOOK = [
  '---',
  'applies-to: research',
  '---',
  '',
  'Lead with the answer. Sources at the end.',
].join('\n');

describe('writing a skill', () => {
  it('creates the directory it needs and files it there', () => {
    library.write('research-memo', PLAYBOOK);
    expect(existsSync(join(dir, 'skills', 'research-memo.md'))).toBe(true);
  });

  it('makes it usable immediately, without a restart', () => {
    /**
     * The reload is the point. The library is read once at boot, so a write
     * that did not reload would produce a skill that exists on disk, is listed
     * by nothing, and starts working the next time the service happens to
     * bounce — which is indistinguishable from it not working.
     */
    library.write('research-memo', PLAYBOOK);
    expect(library.all().map((s) => s.name)).toEqual(['research-memo']);
    expect(library.for('research', 'host-work').map((s) => s.name)).toEqual(['research-memo']);
  });

  it('parses the frontmatter it was given rather than the caller\'s idea of it', () => {
    const skill = library.write('research-memo', PLAYBOOK);
    expect(skill.appliesTo).toEqual(['research']);
    expect(skill.body).toBe('Lead with the answer. Sources at the end.');
  });

  it('gives back the raw file, so an editor does not eat the frontmatter', () => {
    library.write('research-memo', PLAYBOOK);
    expect(library.raw('research-memo')).toBe(PLAYBOOK);
  });

  it('replaces one of the same name instead of making a second', () => {
    library.write('research-memo', PLAYBOOK);
    library.write('research-memo', 'Different advice entirely.');
    expect(library.all()).toHaveLength(1);
    expect(library.all()[0]!.body).toBe('Different advice entirely.');
  });

  it('removes one, and says when there was nothing to remove', () => {
    library.write('research-memo', PLAYBOOK);
    expect(library.remove('research-memo')).toBe(true);
    expect(library.all()).toHaveLength(0);
    expect(library.remove('research-memo')).toBe(false);
  });
});

describe('the name is a filename and nothing else', () => {
  it('refuses a name that would write outside the library', () => {
    /**
     * The name arrives from a URL. Rejected rather than sanitised: silently
     * renaming what the owner typed produces a skill they cannot find again.
     */
    for (const bad of ['../runner-settings', 'a/b', 'a\\b', '.hidden', '']) {
      expect(() => library.write(bad, PLAYBOOK)).toThrow(BadSkillName);
    }
    // Nothing escaped, and nothing was created under a mangled name either.
    expect(existsSync(join(dir, 'skills'))
      ? readdirSync(join(dir, 'skills'))
      : []).toEqual([]);
  });

  it('refuses one long enough to be a payload rather than a name', () => {
    expect(() => library.write('x'.repeat(61), PLAYBOOK)).toThrow(BadSkillName);
  });

  it('refuses to remove or read by an unsafe name', () => {
    expect(() => library.remove('../runner-settings')).toThrow(BadSkillName);
    expect(() => library.raw('../runner-settings')).toThrow(BadSkillName);
  });

  it('allows the ordinary ones', () => {
    for (const good of ['research memo', 'research-memo', 'research_memo', 'memo2']) {
      expect(library.write(good, PLAYBOOK).name).toBe(good);
    }
  });
});
