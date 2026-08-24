import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute, join } from 'node:path';
import type { Store } from '../store/store.js';

/**
 * Projects (D-44).
 *
 * Everything Cleopatra does today is confined to her own workspace. A project is
 * the deliberate exception: a repository the owner **explicitly registered**, in
 * which agents may read and write.
 *
 * Two rules, and both are refusals rather than conventions:
 *
 *   **Nothing becomes reachable by being on disk.** A path is in scope because
 *   the owner named it, not because an agent found it. There is no discovery.
 *
 *   **Registration requires a repository.** Not a taste preference — a whole
 *   drive registered by accident is D-44 with the safety removed, and `C:\` is
 *   exactly what gets typed when someone is in a hurry. A `.git` directory is a
 *   good proxy for "a thing with a boundary and an undo".
 */

export interface Project {
  id: string;
  name: string;
  /** Absolute, normalised. */
  root: string;
  addedAt: string;
}

export class PathEscapesProject extends Error {
  constructor(path: string, project: string) {
    super(`"${path}" escapes the "${project}" project. Agents work inside a project and nowhere else.`);
    this.name = 'PathEscapesProject';
  }
}

export class NotARepository extends Error {
  constructor(root: string) {
    super(
      `"${root}" is not a git repository. Cleopatra registers repositories, ` +
        `so there is always a boundary around what she changes and a way to undo it.`,
    );
    this.name = 'NotARepository';
  }
}

export class ProjectBook {
  constructor(private readonly store: Store) {}

  list(): Project[] {
    return this.store.listProjects();
  }

  get(id: string): Project | null {
    return this.list().find((p) => p.id === id) ?? null;
  }

  add(input: { name: string; root: string }): Project {
    const root = resolve(input.root);

    if (!existsSync(root) || !statSync(root).isDirectory()) {
      throw new Error(`"${root}" is not a directory I can see.`);
    }
    if (!existsSync(join(root, '.git'))) throw new NotARepository(root);

    const project: Project = {
      id: randomUUID(),
      name: input.name.trim() || root.split(/[\\/]/).filter(Boolean).pop() || 'project',
      root,
      addedAt: new Date().toISOString(),
    };
    this.store.putProject(project);
    return project;
  }

  remove(id: string): boolean {
    return this.store.deleteProject(id);
  }

  /**
   * Resolves a path inside a project, or refuses.
   *
   * Validates rather than clamps — the same choice `mcp/register.ts` makes about
   * the workspace. Silently rewriting `../../../Windows` into something harmless
   * hides that it was attempted, and the attempt is the interesting part.
   */
  resolve(projectId: string, path: string): string {
    const project = this.get(projectId);
    if (!project) throw new Error(`No project with id ${projectId}.`);

    const target = resolve(isAbsolute(path) ? path : join(project.root, path));
    const rel = relative(project.root, target);

    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new PathEscapesProject(path, project.name);
    }
    return target;
  }
}
