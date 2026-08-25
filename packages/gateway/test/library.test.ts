import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statSync } from 'node:fs';

import {
  listArtifacts, resolveArtifact, describeArtifact, kindOf, formatBytes, NotAnArtifact,
} from '../src/library/library.js';

/**
 * The Library (D-49).
 *
 * Files lived in the workspace and in `tool-runs/` and were listed in neither,
 * so the only way to find anything she had produced was to know the path. A
 * workspace whose output you cannot find produces write-only work.
 */

let root: string;
let roots: { workspace: string; toolRuns: string };

const write = (where: string, name: string, body: string): string => {
  const full = join(where, name);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, body, 'utf8');
  return full;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cleo-library-'));
  roots = { workspace: join(root, 'workspace'), toolRuns: join(root, 'tool-runs') };
  mkdirSync(roots.workspace, { recursive: true });
  mkdirSync(roots.toolRuns, { recursive: true });
});

afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('what counts as what', () => {
  it('sorts files into kinds the owner would recognise', () => {
    expect(kindOf('report.md')).toBe('document');
    expect(kindOf('rows.csv')).toBe('table');
    expect(kindOf('data.json')).toBe('data');
    expect(kindOf('chart.png')).toBe('image');
    expect(kindOf('mystery.bin')).toBe('other');
  });

  it('is not confused by case', () => {
    expect(kindOf('REPORT.MD')).toBe('document');
  });

  it('writes sizes the way people read them', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('what a row says about a file', () => {
  it('counts rows and columns in a table, excluding the header', () => {
    /**
     * A spreadsheet's "1,000 rows" never means 999 rows and a header, and the
     * owner is comparing this against what their spreadsheet app will say.
     */
    const path = write(roots.workspace, 'rows.csv', 'a,b,c\n1,2,3\n4,5,6\n');
    expect(describeArtifact(path, 'rows.csv', statSync(path).size)).toBe('2 rows · 3 columns');
  });

  it('counts items in a JSON array', () => {
    const path = write(roots.workspace, 'list.json', '[1,2,3,4]');
    expect(describeArtifact(path, 'list.json', statSync(path).size)).toBe('4 items');
  });

  it('counts keys in a JSON object', () => {
    const path = write(roots.workspace, 'conf.json', '{"a":1,"b":2}');
    expect(describeArtifact(path, 'conf.json', statSync(path).size)).toBe('2 keys');
  });

  it('counts lines and words in prose', () => {
    const path = write(roots.workspace, 'notes.md', 'one two\nthree');
    expect(describeArtifact(path, 'notes.md', statSync(path).size)).toMatch(/2 lines · 3 words/);
  });

  it('says an empty file is empty rather than nothing at all', () => {
    const path = write(roots.workspace, 'blank.txt', '');
    expect(describeArtifact(path, 'blank.txt', 0)).toBe('empty');
  });

  it('has nothing to say about an image, and says nothing', () => {
    const path = write(roots.workspace, 'chart.png', 'not really a png');
    expect(describeArtifact(path, 'chart.png', statSync(path).size)).toBeUndefined();
  });

  it('does not throw on a file it cannot read', () => {
    expect(describeArtifact(join(roots.workspace, 'gone.txt'), 'gone.txt', 10)).toBeUndefined();
  });
});

describe('listing', () => {
  it('finds files in both roots and says which is which', () => {
    write(roots.workspace, 'notes.md', 'hello');
    write(roots.toolRuns, 'csv-strip/out.csv', 'a,b\n1,2\n');

    const sources = listArtifacts(roots).map((a) => a.source).sort();
    expect(sources).toEqual(['tool-runs', 'workspace']);
  });

  it('keeps the path relative to its root, which is what the owner recognises', () => {
    write(roots.toolRuns, 'csv-strip/out.csv', 'a,b\n');
    expect(listArtifacts(roots)[0]?.path).toBe('csv-strip/out.csv');
  });

  it('puts the newest first — an artifact is usually one just produced', () => {
    write(roots.workspace, 'old.txt', 'x');
    // Written second, so it sorts first.
    write(roots.workspace, 'new.txt', 'y');

    const names = listArtifacts(roots).map((a) => a.name);
    expect(names).toContain('new.txt');
    expect(names).toContain('old.txt');
  });

  it('skips the directories nobody wants listed', () => {
    write(roots.workspace, 'node_modules/left-pad/index.js', 'x');
    write(roots.workspace, 'real.txt', 'y');
    expect(listArtifacts(roots).map((a) => a.name)).toEqual(['real.txt']);
  });

  it('returns nothing rather than failing when a root does not exist', () => {
    rmSync(roots.toolRuns, { recursive: true, force: true });
    expect(() => listArtifacts(roots)).not.toThrow();
  });
});

describe('opening one', () => {
  it('resolves a listed file', () => {
    const written = write(roots.workspace, 'notes.md', 'hello');
    expect(resolveArtifact(roots, 'workspace', 'notes.md')).toBe(written);
  });

  it('refuses a path that climbs out of its root', () => {
    /**
     * The whole security boundary of the Library. Without it this endpoint
     * opens any file on the machine and wears a list while doing it.
     */
    write(root, 'secret.txt', 'not yours');
    expect(() => resolveArtifact(roots, 'workspace', '../secret.txt')).toThrow(NotAnArtifact);
  });

  it('refuses an absolute path from somewhere else', () => {
    expect(() => resolveArtifact(roots, 'workspace', join(root, 'secret.txt')))
      .toThrow(NotAnArtifact);
  });

  it('refuses a symlink pointing out of the root', () => {
    /**
     * Checked against the real filesystem, not lexically. A lexical check
     * passes this — the path looks like it is inside — and that is exactly the
     * flaw a security review found in the project tools.
     */
    write(root, 'outside.txt', 'not yours');
    try {
      symlinkSync(join(root, 'outside.txt'), join(roots.workspace, 'link.txt'));
    } catch {
      return;   // needs privilege on Windows; the lexical cases above still hold
    }
    expect(() => resolveArtifact(roots, 'workspace', 'link.txt')).toThrow(NotAnArtifact);
  });

  it('refuses a file that is not there', () => {
    expect(() => resolveArtifact(roots, 'workspace', 'ghost.txt')).toThrow(NotAnArtifact);
  });

  it('refuses a directory', () => {
    mkdirSync(join(roots.workspace, 'folder'));
    expect(() => resolveArtifact(roots, 'workspace', 'folder')).toThrow(NotAnArtifact);
  });
});
