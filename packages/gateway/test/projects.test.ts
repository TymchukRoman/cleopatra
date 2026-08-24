import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ProjectBook, PathEscapesProject, NotARepository } from '../src/projects/projects.js';
import { Store } from '../src/store/store.js';

/**
 * Projects (D-44).
 *
 * The blast radius decision. Everything else Cleopatra does is confined to her
 * own workspace; this is the deliberate exception, so its refusals matter more
 * than its features.
 */

let store: Store;
let projects: ProjectBook;
let repo: string;

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'cleo-project-'));
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'README.md'), '# a repo\n');
  return root;
}

beforeEach(() => {
  store = Store.open(':memory:');
  projects = new ProjectBook(store);
  repo = makeRepo();
});

describe('registering', () => {
  it('accepts a git repository', () => {
    expect(projects.add({ name: 'demo', root: repo }).name).toBe('demo');
  });

  it('refuses a directory that is not a repository', () => {
    /**
     * A whole drive registered by accident is D-44 with the safety removed, and
     * `C:\` is exactly what gets typed in a hurry. A `.git` directory is a decent
     * proxy for "a thing with a boundary and an undo".
     */
    const plain = mkdtempSync(join(tmpdir(), 'cleo-not-a-repo-'));
    expect(() => projects.add({ name: 'everything', root: plain })).toThrow(NotARepository);
  });

  it('refuses a path that does not exist', () => {
    expect(() => projects.add({ name: 'ghost', root: join(repo, 'nope') })).toThrow(/not a directory/i);
  });

  it('names itself after the folder when given no name', () => {
    expect(projects.add({ name: '  ', root: repo }).name).toBeTruthy();
  });

  it('updates rather than duplicating when the same root is registered twice', () => {
    projects.add({ name: 'first', root: repo });
    projects.add({ name: 'second', root: repo });

    expect(projects.list()).toHaveLength(1);
    expect(projects.list()[0]?.name).toBe('second');
  });
});

describe('confinement', () => {
  it('resolves a path inside the project', () => {
    const project = projects.add({ name: 'demo', root: repo });
    expect(projects.resolve(project.id, 'src/index.ts')).toContain('src');
  });

  it('refuses a traversal out of the project', () => {
    // Validated, never clamped — the same choice the workspace tools make.
    // Rewriting the attempt into something harmless hides that it happened.
    const project = projects.add({ name: 'demo', root: repo });
    expect(() => projects.resolve(project.id, '../../../Windows/System32'))
      .toThrow(PathEscapesProject);
  });

  it('refuses an absolute path outside the project', () => {
    const project = projects.add({ name: 'demo', root: repo });
    // Doubled deliberately: 'C:\Windows' in a TS literal is C:WindowsSystem32,
    // a drive-relative path that legitimately resolves *inside* the project and
    // would have made this assertion pass for the wrong reason.
    expect(() => projects.resolve(project.id, 'C:\\Windows\\System32')).toThrow(PathEscapesProject);
  });

  it('refuses a path in a different registered project', () => {
    // Two projects are two boundaries, not one bigger one.
    const a = projects.add({ name: 'a', root: repo });
    const b = projects.add({ name: 'b', root: makeRepo() });

    expect(() => projects.resolve(a.id, projects.get(b.id)!.root)).toThrow(PathEscapesProject);
  });

  it('refuses to resolve against a project that does not exist', () => {
    expect(() => projects.resolve('made-up', 'x')).toThrow(/no project/i);
  });
});

describe('removing', () => {
  it('forgets a project', () => {
    const project = projects.add({ name: 'demo', root: repo });
    expect(projects.remove(project.id)).toBe(true);
    expect(projects.list()).toHaveLength(0);
  });
});
