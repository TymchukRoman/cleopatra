import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listArtifacts, describeArtifact } from '../src/library/library.js';
import { LibraryListing } from '../src/library/listing.js';

/**
 * The Library listing, without holding the gateway (round 2, performance).
 *
 * The synchronous listing walked, stat-ed and read the head of every file in
 * every root, up to five hundred each, and only then kept the newest five
 * hundred. Measured on fifteen hundred notes it held the event loop for about
 * a quarter of a second, and a duplicates check doubled that: chat streams,
 * Telegram and the dashboard all stood still meanwhile. This one walks and
 * stats without blocking, describes only what it returns, and remembers a
 * description until the file changes.
 */

let root: string;
let roots: { workspace: string; toolRuns: string; vault?: string };

const write = (where: string, name: string, body: string, ageSeconds = 0): string => {
  const full = join(where, name);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, body, 'utf8');
  if (ageSeconds) {
    const at = new Date(Date.now() - ageSeconds * 1000);
    utimesSync(full, at, at);
  }
  return full;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cleo-listing-'));
  roots = { workspace: join(root, 'workspace'), toolRuns: join(root, 'tool-runs'), vault: join(root, 'vault') };
  for (const dir of [roots.workspace, roots.toolRuns, roots.vault as string]) mkdirSync(dir, { recursive: true });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('the listing', () => {
  it('gives the same answer as the synchronous one', async () => {
    write(roots.workspace, 'notes.md', 'hello there\nsecond line', 50);
    write(roots.workspace, 'empty.txt', '', 40);
    write(roots.workspace, 'node_modules/left-pad/index.js', 'x');
    write(roots.workspace, 'deep/a/b/table.csv', 'a,b\n1,2\n3,4\n', 30);
    write(roots.toolRuns, 'csv-strip/out.json', '[1,2,3]', 20);
    write(roots.toolRuns, 'img/pic.png', 'not really a png', 10);
    write(roots.vault as string, 'Daily/2026-09-26.md', '# today', 5);

    const listing = new LibraryListing();
    expect(await listing.list(roots)).toEqual(listArtifacts(roots));
  });

  it('keeps the newest, not the first files it walked past', async () => {
    // The synchronous walk stopped at the cap in directory order, so a big
    // vault showed its alphabetically first notes and hid today's.
    for (let i = 0; i < 6; i++) write(roots.workspace, `n${i}.md`, `note ${i}`, 100 - i * 10);
    const listing = new LibraryListing();
    expect((await listing.list(roots, 3)).map((a) => a.name)).toEqual(['n5.md', 'n4.md', 'n3.md']);
  });

  it('describes only the files it returns', async () => {
    for (let i = 0; i < 6; i++) write(roots.workspace, `n${i}.md`, `note ${i}`, 100 - i * 10);
    const described: string[] = [];
    const listing = new LibraryListing({
      describe: (full, name, bytes) => { described.push(name); return describeArtifact(full, name, bytes); },
    });
    const listed = await listing.list(roots, 2);
    expect(listed.map((a) => a.name)).toEqual(['n5.md', 'n4.md']);
    expect(described.sort()).toEqual(['n4.md', 'n5.md']);
  });

  it('does not read a file again until it changes', async () => {
    const note = write(roots.workspace, 'note.md', 'one two', 60);
    write(roots.workspace, 'other.md', 'three', 30);
    let reads = 0;
    const listing = new LibraryListing({
      describe: (full, name, bytes) => { reads += 1; return describeArtifact(full, name, bytes); },
    });

    await listing.list(roots);
    expect(reads).toBe(2);
    await listing.list(roots);
    expect(reads).toBe(2);

    writeFileSync(note, 'one two three four', 'utf8');
    const again = await listing.list(roots);
    expect(reads).toBe(3);
    expect(again.find((a) => a.name === 'note.md')?.describes).toContain('4 words');
  });

  it('answers with nothing rather than failing when a root is missing', async () => {
    rmSync(roots.toolRuns, { recursive: true, force: true });
    delete roots.vault;
    write(roots.workspace, 'kept.md', 'x');
    const listing = new LibraryListing();
    expect((await listing.list(roots)).map((a) => a.name)).toEqual(['kept.md']);
  });

  it('reads the searchable text the way the synchronous search does', async () => {
    write(roots.workspace, 'a.md', 'alpha beta', 20);
    write(roots.workspace, 'b.csv', 'x,y\n1,2', 10);
    write(roots.workspace, 'c.png', 'binary', 5);
    const listing = new LibraryListing();
    const listed = await listing.list(roots);
    const withText = await listing.withText(roots, listed);
    expect(withText.find((a) => a.name === 'a.md')?.text).toBe('alpha beta');
    expect(withText.find((a) => a.name === 'b.csv')?.text).toBe('x,y\n1,2');
    expect(withText.find((a) => a.name === 'c.png')?.text).toBeUndefined();
  });
});
