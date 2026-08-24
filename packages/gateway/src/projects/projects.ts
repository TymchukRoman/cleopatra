import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LinkBook, LinkRecord } from '../links/links.js';
import type {
  Store, ProjectRow, ProjectFactRow, ConversationRow,
} from '../store/store.js';

/**
 * Projects — the workspace.
 *
 * The product had five flat lists (links, chats, repositories, tasks, memory)
 * and left the owner to hold the joins in their head. A project is that join,
 * made addressable: the work, the repositories it touches, the links it keeps
 * reaching for, what is known about it, and the conversations had about it.
 *
 * **A project points at things; it does not own them.** Deleting one unregisters
 * no repository and destroys no transcript. "I no longer want this workspace"
 * and "throw the work away" are different sentences and only one gets typed.
 * Repos detach, links and conversations become unfiled — recoverable by anyone
 * who looks at the general list, which is what an undo looks like when there is
 * no undo.
 *
 * The facts table is the "project DB". Rows are typed and bounded like every
 * other place a model writes into this product: an unbounded free-text field is
 * the smuggling channel the extract boundary exists to refuse, and it is no more
 * acceptable here than it is there.
 */

export const FACT_KINDS = ['note', 'decision', 'spec', 'contact', 'metric', 'risk'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

const FactInput = z.object({
  kind: z.enum(FACT_KINDS),
  title: z.string().trim().min(1).max(120),
  body: z.string().max(4_000),
  source: z.enum(['owner', 'cleopatra']),
});
export type FactInput = z.infer<typeof FactInput>;

export interface RepoSummary {
  id: string;
  name: string;
  root: string;
}

/** Everything one project screen needs, assembled in a single call. */
export interface ProjectPage {
  project: ProjectRow;
  repos: RepoSummary[];
  links: LinkRecord[];
  facts: ProjectFactRow[];
  conversations: ConversationRow[];
}

export class ProjectBook {
  constructor(
    private readonly store: Store,
    private readonly links: LinkBook,
  ) {}

  list(): ProjectRow[] {
    return this.store.listProjects();
  }

  get(id: string): ProjectRow | null {
    return this.store.getProject(id);
  }

  create(input: { name: string; summary?: string }): ProjectRow {
    const name = input.name.trim();
    if (!name) throw new Error('A project needs a name — it is how you will refer to it.');
    if (name.length > 80) throw new Error('That name is too long to fit anywhere it needs to fit.');

    if (this.list().some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`There is already a project called "${name}".`);
    }

    const row: ProjectRow = {
      id: randomUUID(),
      name,
      summary: (input.summary ?? '').slice(0, 600),
      state: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.store.putProject(row);
    return row;
  }

  update(id: string, patch: { name?: string; summary?: string; state?: string }): ProjectRow {
    const existing = this.get(id);
    if (!existing) throw new Error('No such project.');

    const name = (patch.name ?? existing.name).trim();
    if (!name) throw new Error('A project needs a name.');
    if (name.toLowerCase() !== existing.name.toLowerCase()
      && this.list().some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`There is already a project called "${name}".`);
    }

    const next: ProjectRow = {
      ...existing,
      name,
      summary: (patch.summary ?? existing.summary).slice(0, 600),
      state: patch.state ?? existing.state,
    };
    this.store.putProject(next);
    return next;
  }

  /**
   * Removes the workspace and nothing else.
   *
   * The cascade in the schema takes the join rows and the facts, which exist
   * only as part of this project. Conversations are deliberately outside it —
   * `ON DELETE SET NULL`, so a transcript survives as an unfiled one.
   */
  remove(id: string): boolean {
    return this.store.deleteProject(id);
  }

  attachRepo(projectId: string, repoId: string): void {
    if (!this.get(projectId)) throw new Error('No such project.');
    if (!this.store.listRepos().some((r) => r.id === repoId)) {
      throw new Error('That repository is not registered. Register it under Repos first.');
    }
    this.store.linkRepoToProject(projectId, repoId);
  }

  detachRepo(projectId: string, repoId: string): boolean {
    return this.store.unlinkRepoFromProject(projectId, repoId);
  }

  /** Writes something down about the project. Typed and bounded, like an extract. */
  remember(projectId: string, input: FactInput): ProjectFactRow {
    if (!this.get(projectId)) throw new Error('No such project.');
    const parsed = FactInput.parse(input);

    const row: ProjectFactRow = {
      id: randomUUID(),
      projectId,
      ...parsed,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.store.putProjectFact(row);
    return row;
  }

  forget(factId: string): boolean {
    return this.store.deleteProjectFact(factId);
  }

  facts(projectId: string): ProjectFactRow[] {
    return this.store.listProjectFacts(projectId);
  }

  /** One call, because five round trips to draw one screen shows four of five things. */
  page(id: string): ProjectPage | null {
    const project = this.get(id);
    if (!project) return null;

    const attached = new Set(this.store.projectRepoIds(id));
    return {
      project,
      repos: this.store.listRepos()
        .filter((r) => attached.has(r.id))
        .map((r) => ({ id: r.id, name: r.name, root: r.root })),
      links: this.links.list({ projectId: id }),
      facts: this.facts(id),
      conversations: this.store.listConversations({ projectId: id }),
    };
  }
}
