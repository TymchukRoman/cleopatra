import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workflowFiles } from '../src/workflows/files.js';

/**
 * What a workflow saved to the Library, listed on its page (owner report,
 * round 3), newest first, by the path the Library knows them by.
 */
describe('the files a workflow made', () => {
  it('lists its folder newest first, as Library paths', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'cleo-wf-files-'));
    const dir = join(workspace, 'workflows', 'top-songs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'top-songs-2026-09-25-0800.md'), '1. A\n2. B\n');
    writeFileSync(join(dir, 'top-songs-2026-09-26-0800.md'), '1. C\n');
    utimesSync(join(dir, 'top-songs-2026-09-25-0800.md'), new Date('2026-09-25T08:00:00Z'), new Date('2026-09-25T08:00:00Z'));
    utimesSync(join(dir, 'top-songs-2026-09-26-0800.md'), new Date('2026-09-26T08:00:00Z'), new Date('2026-09-26T08:00:00Z'));
    mkdirSync(join(workspace, 'workflows', 'other'), { recursive: true });
    writeFileSync(join(workspace, 'workflows', 'other', 'x.md'), 'not this one');

    const files = workflowFiles(workspace, 'top-songs');
    expect(files.map((f) => f.path)).toEqual(['workflows/top-songs/top-songs-2026-09-26-0800.md', 'workflows/top-songs/top-songs-2026-09-25-0800.md']);
    expect(files[0]).toMatchObject({ name: 'top-songs-2026-09-26-0800.md', source: 'workspace', kind: 'document' });
  });

  it('is empty for a workflow that made none, and for a name that is not one', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'cleo-wf-files-'));
    expect(workflowFiles(workspace, 'nothing-yet')).toEqual([]);
    expect(workflowFiles(workspace, '../../etc')).toEqual([]);
  });
});
