import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join, parse } from 'node:path';
import { confineToRoot } from '../fs/confine.js';
import type { Store } from '../store/store.js';

/**
 * Registered repositories (D-44).
 *
 * Called *repos* rather than *projects* since 2026-08-24. A project is now the
 * workspace built around a piece of work; this is the narrower thing it points
 * at — a folder on disk that agents may read and write in.
 *
 * Everything else Cleopatra does is confined to her own workspace. A repo is the
 * deliberate exception, and two rules make that exception safe. Both are refusals
 * rather than conventions:
 *
 *   **Nothing becomes reachable by being on disk.** A path is in scope because
 *   the owner named it, not because an agent found it. There is no discovery.
 *
 *   **Registration requires a repository.** Not a taste preference — a whole
 *   drive registered by accident is D-44 with the safety removed, and `C:\` is
 *   exactly what gets typed when someone is in a hurry. A `.git` directory is a
 *   good proxy for "a thing with a boundary and an undo".
 *
 * The second rule used to be a dead end: a plain folder was simply refused, which
 * read as "Cleopatra only works with GitHub" and is not what it meant. It now
 * offers the fix instead — `git init` right there, so the undo exists rather than
 * the folder being turned away for lacking one.
 */

export interface Repo {
  id: string;
  name: string;
  /** Absolute, normalised. */
  root: string;
  addedAt: string;
}

export class PathEscapesRepo extends Error {
  constructor(path: string, repo: string) {
    super(`"${path}" escapes the "${repo}" repository. Agents work inside a registered repo and nowhere else.`);
    this.name = 'PathEscapesRepo';
  }
}

export class NotARepository extends Error {
  /** Set so a caller can offer the fix rather than only reporting the refusal. */
  readonly canInitialise: boolean;

  constructor(root: string, canInitialise: boolean) {
    super(
      canInitialise
        ? `"${root}" is a folder but not a git repository. Cleopatra registers repositories, ` +
          `so there is always a boundary around what she changes and a way to undo it — ` +
          `initialise one here and it can be registered.`
        : `"${root}" is not a git repository, and is too close to the root of the disk ` +
          `to make one. Point me at a project folder instead.`,
    );
    this.name = 'NotARepository';
    this.canInitialise = canInitialise;
  }
}

/**
 * Is this somewhere a repository could sensibly be created?
 *
 * `git init C:\` succeeds, and would hand agents the whole disk with a straight
 * face. So the offer to initialise is withheld exactly where accepting it would
 * be the accident the `.git` rule exists to prevent: a drive root, a home
 * directory, or anything directly inside one of them.
 */
function safeToInitialise(root: string): boolean {
  const { root: driveRoot } = parse(root);
  const home = resolve(homedir());
  if (root === driveRoot || root === home) return false;

  const relativeToDrive = root.slice(driveRoot.length).split(/[\\/]/).filter(Boolean);
  // "C:\Users" is one segment deep and holds every account on the machine.
  return relativeToDrive.length >= 2 || root.startsWith(`${home}\\`) || root.startsWith(`${home}/`);
}

export class RepoBook {
  constructor(private readonly store: Store) {}

  list(): Repo[] {
    return this.store.listRepos();
  }

  get(id: string): Repo | null {
    return this.list().find((r) => r.id === id) ?? null;
  }

  /**
   * Registers a folder.
   *
   * `initialise` is the owner answering the question the refusal asks. It is
   * never inferred: turning a folder into a git repository behind someone's back
   * writes to their disk on a guess.
   */
  add(input: { name?: string; root: string; initialise?: boolean }): Repo {
    const root = resolve(input.root);

    if (!existsSync(root) || !statSync(root).isDirectory()) {
      throw new Error(`"${root}" is not a directory I can see.`);
    }

    if (!existsSync(join(root, '.git'))) {
      const canInitialise = safeToInitialise(root);
      if (!input.initialise || !canInitialise) throw new NotARepository(root, canInitialise);
      execFileSync('git', ['init', '--initial-branch=main'], {
        cwd: root, encoding: 'utf8', timeout: 60_000, windowsHide: true,
      });
    }

    const repo: Repo = {
      id: randomUUID(),
      name: (input.name ?? '').trim() || root.split(/[\\/]/).filter(Boolean).pop() || 'repo',
      root,
      addedAt: new Date().toISOString(),
    };
    this.store.putRepo(repo);
    return repo;
  }

  remove(id: string): boolean {
    return this.store.deleteRepo(id);
  }

  /**
   * Resolves a path inside a repo, or refuses.
   *
   * Confinement is checked against the **real** path, not the textual one. A
   * lexical check passes a junction pointing at the owner's home directory,
   * because `path.resolve` never touches the filesystem — and an agent can
   * create one, since `mklink` is neither destructive nor an installer.
   */
  resolve(repoId: string, path: string): string {
    const repo = this.get(repoId);
    if (!repo) throw new Error(`No repository with id ${repoId}.`);

    try {
      return confineToRoot(repo.root, path, `the "${repo.name}" repository`);
    } catch {
      throw new PathEscapesRepo(path, repo.name);
    }
  }
}
