import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeArtifact, resolveArtifact, NotAnArtifact } from '../src/library/library.js';

/**
 * Removing something she wrote (D-58).
 *
 * The Library only ever grew: `/api/library` was a list and an open, there was
 * no delete anywhere, and an automation set to `deliver: 'artifact'` writes a
 * file every single run. Neither the owner nor Cleopatra could tidy up.
 *
 * The path handling is the whole risk. `resolveArtifact` already confines to
 * the two roots and is reused rather than reimplemented — the build record has
 * *twice* recorded a path resolved against the wrong base silently disabling a
 * control, and a delete is the one operation where that is unrecoverable.
 */

let root: string;
let roots: { workspace: string; toolRuns: string };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cleo-lib-'));
  roots = { workspace: join(root, 'workspace'), toolRuns: join(root, 'tool-runs') };
  mkdirSync(join(roots.workspace, 'automations'), { recursive: true });
  mkdirSync(roots.toolRuns, { recursive: true });
  writeFileSync(join(roots.workspace, 'automations', 'weekly.md'), 'a summary');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('an artifact can be removed', () => {
  it('deletes a file inside the workspace root', () => {
    const path = join('automations', 'weekly.md');
    expect(existsSync(resolveArtifact(roots, 'workspace', path))).toBe(true);

    removeArtifact(roots, 'workspace', path);
    expect(existsSync(join(roots.workspace, 'automations', 'weekly.md'))).toBe(false);
  });

  it('refuses a path that climbs out of its root', () => {
    writeFileSync(join(root, 'secret.txt'), 'not yours');
    expect(() => removeArtifact(roots, 'workspace', '../secret.txt')).toThrow(NotAnArtifact);
    expect(existsSync(join(root, 'secret.txt'))).toBe(true);
  });

  it('refuses an absolute path', () => {
    writeFileSync(join(root, 'other.txt'), 'not yours');
    expect(() => removeArtifact(roots, 'workspace', join(root, 'other.txt'))).toThrow(NotAnArtifact);
    expect(existsSync(join(root, 'other.txt'))).toBe(true);
  });

  it('refuses a source that is not one of the two roots', () => {
    expect(() => removeArtifact(roots, 'anywhere', 'automations/weekly.md')).toThrow(NotAnArtifact);
    expect(existsSync(join(roots.workspace, 'automations', 'weekly.md'))).toBe(true);
  });

  it('refuses a symlink pointing out of the root, rather than following it', () => {
    /**
     * The flaw a security review already found twice in this tree: `resolve`
     * never consults the filesystem, so a lexical check passes any symlink.
     * Skipped where the platform will not create one without elevation.
     */
    const outside = join(root, 'outside.txt');
    writeFileSync(outside, 'not yours');
    try {
      symlinkSync(outside, join(roots.workspace, 'link.txt'));
    } catch {
      return; // no symlink privilege here; the lexical cases above still hold
    }
    expect(() => removeArtifact(roots, 'workspace', 'link.txt')).toThrow(NotAnArtifact);
    expect(existsSync(outside)).toBe(true);
  });

  it('says so rather than pretending, when the file is not there', () => {
    expect(() => removeArtifact(roots, 'workspace', 'automations/never.md')).toThrow();
  });

  it('does not remove a directory', () => {
    // A recursive delete behind a one-click button is not a tidy-up.
    expect(() => removeArtifact(roots, 'workspace', 'automations')).toThrow();
    expect(existsSync(join(roots.workspace, 'automations'))).toBe(true);
  });
});
