import { readdir, stat } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import { existsSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';

import {
  describeArtifact, kindOf, readSearchableText, SKIP_DIRS, SKIP_FILES,
  type Artifact, type LibraryRoots,
} from './library.js';

/**
 * The Library listing, without holding the gateway (round 2, performance).
 *
 * `listArtifacts` walks, stats and reads the head of every file in every
 * root, up to five hundred each, and only then keeps the newest five
 * hundred. Measured on fifteen hundred notes it held the event loop for a
 * quarter of a second, and the duplicates check added a third of a second
 * of reading on top: chat streams, Telegram and the dashboard all stood
 * still meanwhile.
 *
 * Same answer, three changes. The walk and the stats are asynchronous. Only
 * the files that make the cut are described, which is a third of the work
 * when every root is full. And a description is remembered until the file's
 * size or modification time changes, so opening the Library a second time
 * reads nothing at all. What is still synchronous (a description, a text
 * read) runs in small batches with a turn of the event loop between them.
 *
 * One answer differs, on purpose. The old walk stopped at five hundred files
 * per root in directory order and sorted what it had, so a vault of three
 * thousand notes showed the alphabetically first ones and could leave out
 * today's note altogether. A stat is cheap once it no longer blocks, so the
 * walk looks ten times further and the newest are kept.
 */

const BATCH = 16;
/** How much further than the answer the walk looks, per root. */
const WALK_FACTOR = 10;
/** Past this many remembered descriptions the memory starts over. */
const REMEMBERED = 20_000;

type Describe = (full: string, name: string, bytes: number) => string | undefined;

export interface LibraryListingOptions {
  /** How one file is summed up. Injectable so tests can count reads. */
  describe?: Describe;
}

interface Found {
  artifact: Artifact;
  full: string;
  mtimeMs: number;
}

const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Depth first, in directory order, with the synchronous walk's skip rules and cap. */
async function walk(dir: string, out: string[], limit: number): Promise<void> {
  if (out.length >= limit) return;

  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;   // an unreadable directory is not a reason to fail the listing
  }

  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.name.startsWith('.') && entry.isDirectory()) continue;
    if (SKIP_DIRS.has(entry.name) || SKIP_FILES.has(entry.name)) continue;

    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out, limit);
    else out.push(full);
  }
}

async function statAll(paths: string[]): Promise<(Stats | null)[]> {
  const out: (Stats | null)[] = [];
  for (let i = 0; i < paths.length; i += BATCH * 4) {
    const batch = paths.slice(i, i + BATCH * 4);
    out.push(...await Promise.all(batch.map((p) => stat(p).catch(() => null))));
  }
  return out;
}

export class LibraryListing {
  private readonly describe: Describe;
  private readonly described = new Map<string, { bytes: number; mtimeMs: number; describes: string | undefined }>();

  constructor(options: LibraryListingOptions = {}) {
    this.describe = options.describe ?? describeArtifact;
  }

  /** Everything openable, newest first: what `listArtifacts` answers. */
  async list(roots: LibraryRoots, limit = 500): Promise<Artifact[]> {
    const found: Found[] = [];

    for (const [source, root] of [
      ['workspace', roots.workspace],
      ['tool-runs', roots.toolRuns],
      ...(roots.vault ? [['vault', roots.vault] as const] : []),
    ] as const) {
      if (!existsSync(root)) continue;

      const files: string[] = [];
      await walk(root, files, limit * WALK_FACTOR);
      const stats = await statAll(files);

      files.forEach((full, i) => {
        const st = stats[i];
        if (!st) return;   // deleted between the walk and the stat
        const name = full.slice(full.lastIndexOf(sep) + 1);
        found.push({
          full,
          mtimeMs: st.mtimeMs,
          artifact: {
            path: relative(root, full).split(sep).join('/'),
            name,
            kind: kindOf(name),
            extension: extname(name).toLowerCase().replace('.', ''),
            bytes: st.size,
            modifiedAt: st.mtime.toISOString(),
            source,
          },
        });
      });
    }

    const kept = found
      .sort((a, b) => Date.parse(b.artifact.modifiedAt) - Date.parse(a.artifact.modifiedAt))
      .slice(0, limit);

    const out: Artifact[] = [];
    for (let i = 0; i < kept.length; i += BATCH) {
      if (i > 0) await breathe();
      for (const { artifact, full, mtimeMs } of kept.slice(i, i + BATCH)) {
        const describes = this.describeOnce(full, artifact.name, artifact.bytes, mtimeMs);
        out.push(describes ? { ...artifact, describes } : artifact);
      }
    }
    return out;
  }

  /** The plain formats' own text, for search: what `readSearchableText` answers. */
  async withText(roots: LibraryRoots, artifacts: Artifact[]): Promise<Artifact[]> {
    const out: Artifact[] = [];
    for (let i = 0; i < artifacts.length; i += BATCH) {
      if (i > 0) await breathe();
      out.push(...readSearchableText(roots, artifacts.slice(i, i + BATCH)));
    }
    return out;
  }

  private describeOnce(full: string, name: string, bytes: number, mtimeMs: number): string | undefined {
    const known = this.described.get(full);
    if (known && known.bytes === bytes && known.mtimeMs === mtimeMs) return known.describes;

    const describes = this.describe(full, name, bytes);
    if (this.described.size >= REMEMBERED) this.described.clear();
    this.described.set(full, { bytes, mtimeMs, describes });
    return describes;
  }
}
