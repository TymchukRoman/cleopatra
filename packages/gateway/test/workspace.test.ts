import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { WORKSPACE_DIR } from '../src/runner/run.js';

describe('WORKSPACE_DIR', () => {
  it('lives outside the project repository', () => {
    // Phase S finding: CLAUDE.md discovery walks UP the directory tree. A workspace
    // nested at state/workspace still found the repo's CLAUDE.md two levels above
    // and recited it back verbatim. Nesting is not isolation.
    //
    // If this test fails because someone moved the workspace "somewhere tidier",
    // that change re-opens the leak. Move it back.
    const repoRoot = resolve(process.cwd());
    expect(WORKSPACE_DIR.startsWith(repoRoot)).toBe(false);
  });

  it('is absolute, so it survives the runner changing cwd', () => {
    expect(resolve(WORKSPACE_DIR)).toBe(WORKSPACE_DIR);
  });
});
