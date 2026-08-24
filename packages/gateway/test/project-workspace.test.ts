import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { ProjectBook } from '../src/projects/projects.js';
import { RepoBook } from '../src/repos/repos.js';
import { LinkBook } from '../src/links/links.js';

/**
 * Projects — the workspace (issue 6).
 *
 * A project is the thing you actually hold in your head: a piece of work, the
 * repositories it touches, the links you keep reaching for, what is known about
 * it, and the conversations you have had about it. None of that was addressable
 * before; it was five separate flat lists and you did the joining yourself.
 *
 * The design rule here is that a project **points at** things rather than owning
 * them. Deleting a project must not unregister a repository or throw away the
 * chat transcripts, because "I no longer want this workspace" and "destroy the
 * work" are very different sentences and only one of them was typed.
 */

const noModel = { complete: async () => '', available: async () => false } as never;
const noWeb = { page: async () => { throw new Error('no docker'); } } as never;

let store: Store;
let projects: ProjectBook;
let repos: RepoBook;

beforeEach(() => {
  store = Store.open(':memory:');
  projects = new ProjectBook(store, new LinkBook({ store, model: noModel, web: noWeb }));
  repos = new RepoBook(store);
});

/** A real directory with a .git in it, since registration insists on one. */
function scratchRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'cleo-repo-'));
  mkdirSync(join(root, '.git'));
  return root;
}

describe('creating and listing', () => {
  it('creates a project and finds it again', () => {
    const created = projects.create({ name: 'Novella', summary: 'The reading app' });
    expect(projects.get(created.id)?.name).toBe('Novella');
    expect(projects.list()).toHaveLength(1);
  });

  it('refuses a second project with the same name', () => {
    // Two workspaces called "Novella" is a filing system that has stopped
    // filing. The name is how the owner refers to it out loud.
    projects.create({ name: 'Novella' });
    expect(() => projects.create({ name: 'Novella' })).toThrow(/already/i);
  });

  it('refuses a nameless project', () => {
    expect(() => projects.create({ name: '   ' })).toThrow(/name/i);
  });
});

describe('a project points at things rather than owning them', () => {
  it('attaches a registered repository and lists it back', () => {
    const project = projects.create({ name: 'Novella' });
    const repo = repos.add({ root: scratchRepo() });

    projects.attachRepo(project.id, repo.id);
    expect(projects.page(project.id)?.repos.map((r) => r.id)).toEqual([repo.id]);
  });

  it('leaves the repository registered when the project is deleted', () => {
    const project = projects.create({ name: 'Novella' });
    const repo = repos.add({ root: scratchRepo() });
    projects.attachRepo(project.id, repo.id);

    projects.remove(project.id);

    // The workspace is gone; the repository is still a repository.
    expect(repos.get(repo.id)).not.toBeNull();
  });

  it('keeps conversations when the project is deleted, unfiled rather than destroyed', () => {
    const project = projects.create({ name: 'Novella' });
    const conversation = store.createConversation({
      id: 'c1', title: 'About the export', surface: 'web',
      projectId: project.id, sessionKey: 'chat:web:c1',
    });
    store.appendMessage({ conversationId: conversation.id, role: 'owner', text: 'hello' });

    projects.remove(project.id);

    const survivor = store.getConversation('c1');
    expect(survivor).not.toBeNull();
    expect(survivor?.projectId).toBeNull();
    expect(store.listMessages('c1')).toHaveLength(1);
  });

  it('refuses to attach a repository that was never registered', () => {
    const project = projects.create({ name: 'Novella' });
    expect(() => projects.attachRepo(project.id, 'not-a-repo')).toThrow(/registered/i);
  });
});

describe('the project database', () => {
  it('records what is known, and says who said it', () => {
    // Provenance is the point. "Cleopatra believes the deploy target is Vercel"
    // and "you told me the deploy target is Vercel" carry different weight when
    // the deploy fails.
    const project = projects.create({ name: 'Novella' });
    const fact = projects.remember(project.id, {
      kind: 'decision', title: 'Deploy target', body: 'Vercel, europe-west.', source: 'owner',
    });

    expect(fact.source).toBe('owner');
    expect(projects.page(project.id)?.facts.map((f) => f.title)).toEqual(['Deploy target']);
  });

  it('forgets a fact on request', () => {
    const project = projects.create({ name: 'Novella' });
    const fact = projects.remember(project.id, {
      kind: 'note', title: 'Wrong', body: 'Nonsense.', source: 'cleopatra',
    });

    expect(projects.forget(fact.id)).toBe(true);
    expect(projects.page(project.id)?.facts).toHaveLength(0);
  });

  it('bounds what a fact can carry', () => {
    // The same rule as every other place a model writes into the product: a
    // field with no ceiling is a field that eventually holds a whole page.
    const project = projects.create({ name: 'Novella' });
    expect(() => projects.remember(project.id, {
      kind: 'note', title: 'x'.repeat(200), body: 'ok', source: 'cleopatra',
    })).toThrow();
  });

  it('refuses a fact for a project that does not exist', () => {
    expect(() => projects.remember('nope', {
      kind: 'note', title: 'Orphan', body: 'x', source: 'owner',
    })).toThrow(/no such project/i);
  });
});

describe('the project page assembles everything at once', () => {
  it('returns repos, links, facts and conversations together', () => {
    // One request, because five round trips to render one screen is how a page
    // ends up showing four of the five things and a spinner.
    const project = projects.create({ name: 'Novella' });
    const repo = repos.add({ root: scratchRepo() });
    projects.attachRepo(project.id, repo.id);
    projects.remember(project.id, { kind: 'note', title: 'A note', body: 'x', source: 'owner' });
    store.createConversation({
      id: 'c1', title: 'About it', surface: 'web', projectId: project.id, sessionKey: 'k',
    });

    const page = projects.page(project.id)!;
    expect(page.project.name).toBe('Novella');
    expect(page.repos).toHaveLength(1);
    expect(page.facts).toHaveLength(1);
    expect(page.conversations).toHaveLength(1);
    expect(page.links).toEqual([]);
  });

  it('is null for a project that does not exist, never a half-built page', () => {
    expect(projects.page('nope')).toBeNull();
  });
});
