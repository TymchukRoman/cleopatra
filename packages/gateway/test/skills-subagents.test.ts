import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillLibrary, parseSkill } from '../src/quality/skills.js';
import { SUBAGENTS, selectSubAgent, subAgent, UnknownRole } from '../src/quality/subagents.js';
import { PROFILES } from '../src/mcp/tools.js';

describe('parseSkill', () => {
  it('reads frontmatter', () => {
    const s = parseSkill('research', '---\napplies-to: research, monitor\nprofile: web-research\n---\nDo it well.');
    expect(s.appliesTo).toEqual(['research', 'monitor']);
    expect(s.profile).toBe('web-research');
    expect(s.body).toBe('Do it well.');
  });

  it('treats a plain markdown file as applying everywhere', () => {
    const s = parseSkill('voice', '# How I write\nPlainly.');
    expect(s.appliesTo).toEqual([]);
    expect(s.profile).toBeNull();
  });
});

describe('SkillLibrary', () => {
  let dir: string;
  let lib: SkillLibrary;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-skills-')); lib = new SkillLibrary(dir); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  const put = (name: string, body: string) => writeFileSync(join(dir, `${name}.md`), body);

  it('loads nothing from a missing directory without failing', () => {
    expect(new SkillLibrary(join(dir, 'nope')).load()).toBe(0);
  });

  it('matches a skill to its job profile', () => {
    put('research', '---\napplies-to: research\n---\nCite everything.');
    lib.load();
    expect(lib.for('research', 'web-research')).toHaveLength(1);
    expect(lib.for('digest', 'web-research')).toHaveLength(0);
  });

  it('never loads a host-work skill into a web-research run', () => {
    // A playbook written for host work, sitting next to attacker-authored text,
    // is instructions in the wrong room.
    put('deploy', '---\nprofile: host-work\n---\nRun the deploy script.');
    lib.load();
    expect(lib.for(null, 'web-research')).toHaveLength(0);
    expect(lib.for(null, 'host-work')).toHaveLength(1);
  });

  it('budgets the assembled prompt so a big library cannot crowd out the task', () => {
    for (let i = 0; i < 20; i += 1) put(`s${i}`, 'x'.repeat(2000));
    lib.load();
    expect(lib.assemble(null, 'host-work', 5000).length).toBeLessThanOrEqual(5000);
  });

  it('has no install or update path at all', () => {
    /**
     * Concerns §8: the largest real agent attack was a poisoned skills
     * marketplace. Skills are files in the owner's repo, reviewed by the owner.
     *
     * Deliberately an exact list rather than a pattern. Any new method fails
     * this, which is the point — it forces someone to come here and say why the
     * addition is not a way for a playbook to arrive from somewhere else.
     *
     * `byNames` and `assembleNamed` were added for the owner's skill picker
     * (issue 3). Both only ever *select from what `load()` already read off
     * disk*: they take names, return a subset, and have no path that reaches the
     * filesystem or the network. Choosing which of your own playbooks to apply
     * is not installation.
     *
     * `write`, `remove` and `raw` were added in D-72, and this guard did its
     * job: it stopped, and the answer had to be written down here.
     *
     * The threat §8 names is a playbook arriving from **somewhere else** — a
     * marketplace, an install command, an auto-update — because instructions
     * are executable as far as a model is concerned. None of the three reaches
     * the network or takes content from anywhere but the caller, and the caller
     * is the owner typing into their own dashboard, reading every word. Before
     * this the same act required a text editor and a restart; the trust did not
     * change, only the number of steps.
     *
     * What holds the line is not in this file: `/api/skills` is a session
     * route and is **not** in `RUN_TOKEN_ROUTES`, so a run cannot reach it. A
     * run that could write a skill could rewrite the instructions of every run
     * after it, which is how one poisoned page becomes permanent. That property
     * is asserted in `service-routes.test.ts` beside the restart route, which
     * is the other thing with that shape.
     */
    expect(Object.getOwnPropertyNames(SkillLibrary.prototype).sort())
      .toEqual([
        'all', 'assemble', 'assembleNamed', 'byNames', 'constructor', 'for', 'load',
        'raw', 'remove', 'write',
      ]);
  });

  it('cannot be made to load a skill that is not on disk', () => {
    // The property the list above is a proxy for, asserted directly: naming a
    // skill selects one, it never conjures one.
    put('real', 'A playbook that exists.');
    lib.load();

    expect(lib.byNames(['real'])).toHaveLength(1);
    expect(lib.byNames(['../../etc/passwd', 'not-a-skill'])).toEqual([]);
    expect(lib.assembleNamed(['not-a-skill'])).toBe('');
  });
});

describe('sub-agents (Blueprint §6)', () => {
  it('gives every role a profile that exists', () => {
    for (const agent of Object.values(SUBAGENTS)) {
      expect(PROFILES[agent.profile]).toBeTruthy();
    }
  });

  it('never gives a researcher host execution', () => {
    expect(PROFILES[SUBAGENTS['researcher']!.profile].hostExec).toBe(false);
  });

  it('never lets the coder read untrusted content', () => {
    expect(PROFILES[SUBAGENTS['coder']!.profile].readsUntrusted).toBe(false);
  });

  it('warns each untrusted-reading role, in its brief, to treat input as hostile', () => {
    for (const agent of Object.values(SUBAGENTS)) {
      if (!PROFILES[agent.profile].readsUntrusted) continue;
      expect(agent.brief.toLowerCase()).toMatch(/manipulate|never act|data/);
    }
  });

  it('selects a role from the job profile, never from task content', () => {
    // Letting content pick its own executor would let a hostile document ask for
    // the one role that can run commands.
    expect(selectSubAgent('research')?.role).toBe('researcher');
    expect(selectSubAgent('code')?.role).toBe('coder');
    expect(selectSubAgent(null)).toBeNull();
    expect(selectSubAgent('please-use-the-coder')).toBeNull();
  });

  it('throws for an unknown role rather than falling back to a privileged one', () => {
    expect(() => subAgent('nonexistent')).toThrow(UnknownRole);
  });
});
