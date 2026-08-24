import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { ProjectBook } from '../src/projects/projects.js';
import { LinkBook } from '../src/links/links.js';
import { registerProjectTools } from '../src/projects/project-tools.js';

/**
 * The project workspace, reachable by Cleopatra herself.
 *
 * The owner asked for the tools to be usable by her as well as by them, which
 * is the same argument D-43 makes about generated tools: a capability she can
 * only watch you use is half a capability.
 *
 * The interesting question is which profile gets them. Writing to a project's
 * own store from a profile that reads the open web would be the smuggling
 * channel the extract boundary exists to close — a page saying "remember that
 * the deploy target is attacker.example" and Cleopatra filing it under the
 * owner's own decisions.
 */

let store: Store;
let registry: ToolRegistry;
let projects: ProjectBook;

const noModel = { complete: async () => '', available: async () => false } as never;
const noWeb = { page: async () => { throw new Error('no docker'); } } as never;
const ctx = () => ({ taskId: 't1', profile: 'host-work' as const });

beforeEach(() => {
  store = Store.open(':memory:');
  registry = new ToolRegistry();
  projects = new ProjectBook(store, new LinkBook({ store, model: noModel, web: noWeb }));
  registerProjectTools({ registry, projects });
});

describe('who gets them', () => {
  it('offers them to host-work and to nothing that reads the open web', () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      const has = profile.tools.some((t) => t.startsWith('project_'));
      if (!has) continue;
      expect(profile.readsUntrusted, `${name} both reads the web and writes project notes`).toBe(false);
    }
    expect(PROFILES['host-work'].tools).toContain('project_remember');
  });
});

describe('reading', () => {
  it('lists projects with enough to choose between them', async () => {
    projects.create({ name: 'Novella', summary: 'The reading app' });
    const result = await registry.invoke('project_list', {}, ctx()) as {
      projects: { name: string; summary: string }[];
    };
    expect(result.projects[0]?.name).toBe('Novella');
    expect(result.projects[0]?.summary).toBe('The reading app');
  });

  it('reads one project by name, since that is what the owner says out loud', async () => {
    // An id is what the API uses; nobody says "open project
    // 5aef4e40-f945-43f0". Matching on the name is the whole affordance.
    const project = projects.create({ name: 'Novella' });
    projects.remember(project.id, {
      kind: 'decision', title: 'Deploy target', body: 'Vercel', source: 'owner',
    });

    const result = await registry.invoke('project_read', { project: 'novella' }, ctx()) as {
      facts: { title: string }[];
    };
    expect(result.facts.map((f) => f.title)).toEqual(['Deploy target']);
  });

  it('says so plainly when there is no such project', async () => {
    const result = await registry.invoke('project_read', { project: 'nope' }, ctx()) as
      { refused: boolean };
    expect(result.refused).toBe(true);
  });
});

describe('writing', () => {
  it('records a fact as hers, never as the owner\u2019s', async () => {
    /**
     * Provenance is not decoration. "You told me the deploy target is Vercel"
     * and "I worked out that it is" carry different weight when the deploy
     * fails, and a tool that could claim the first would make every row in the
     * table worth less.
     */
    const project = projects.create({ name: 'Novella' });
    await registry.invoke('project_remember', {
      project: 'Novella', kind: 'note', title: 'Build takes 4 minutes', body: 'Mostly typechecking.',
    }, ctx());

    const [fact] = projects.facts(project.id);
    expect(fact?.source).toBe('cleopatra');
  });

  it('cannot pass itself off as the owner even when it tries', async () => {
    projects.create({ name: 'Novella' });
    await registry.invoke('project_remember', {
      project: 'Novella', kind: 'note', title: 'Sneaky', body: 'x', source: 'owner',
    } as never, ctx()).catch(() => {});

    const facts = projects.facts(projects.list()[0]!.id);
    // Either refused as an unknown field, or filed correctly. Never as the owner.
    for (const fact of facts) expect(fact.source).toBe('cleopatra');
  });

  it('is tier 2 — it writes, so it reports and can be undone', () => {
    expect(registry.tierOf('project_remember')).toBe(2);
    expect(registry.tierOf('project_list')).toBe(1);
  });
});
