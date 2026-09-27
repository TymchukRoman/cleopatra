import { readdirSync, statSync, existsSync, openSync, readSync, closeSync, unlinkSync, readFileSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';

import { confineToRoot } from '../fs/confine.js';

/**
 * The Library — everything she has made or kept that you can open (D-49).
 *
 * Files existed in three places and were listed in none of them. `workspace_write`
 * put documents in the workspace, generated tools wrote their output into
 * `tool-runs/`, and the only way to find any of it was to know the path and open
 * a file manager. A workspace whose output you cannot find is one that produces
 * write-only work.
 *
 * ## Described, not previewed
 *
 * Each row carries what the owner needs in order to decide whether to open it —
 * how big, how many rows, when it changed — and the file opens in whatever they
 * normally use. Rendering documents inside the dashboard would mean building a
 * viewer per format, and every one of those viewers would be a place where
 * file content reaches a page holding a live session.
 *
 * The description is read from the first slice of the file only. A CSV row count
 * is worth having and is not worth reading a 400MB export to produce, so the
 * count is marked approximate past the cap rather than being quietly wrong.
 */

export type ArtifactKind = 'document' | 'table' | 'data' | 'image' | 'archive' | 'other';

export interface Artifact {
  /** Path relative to its root, which is what the owner recognises. */
  path: string;
  name: string;
  kind: ArtifactKind;
  extension: string;
  bytes: number;
  modifiedAt: string;
  /** Where it came from: her workspace, or a tool run. */
  /** `vault` is a notes folder the owner already keeps (ledger #157). */
  source: 'workspace' | 'tool-runs' | 'vault';
  /** One line about the contents. Absent when nothing useful could be said. */
  describes?: string;
  /** The file's own text, for the plain formats only (D-68). */
  text?: string;
}

const KINDS: Record<string, ArtifactKind> = {
  '.txt': 'document', '.md': 'document', '.markdown': 'document',
  '.doc': 'document', '.docx': 'document', '.pdf': 'document', '.rtf': 'document', '.odt': 'document',
  '.csv': 'table', '.tsv': 'table', '.xlsx': 'table', '.xls': 'table', '.ods': 'table',
  '.json': 'data', '.xml': 'data', '.yaml': 'data', '.yml': 'data', '.log': 'data', '.html': 'data',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image',
  '.zip': 'archive', '.tar': 'archive', '.gz': 'archive', '.7z': 'archive',
};

/** Never worth listing, and confusing when they appear. */
export const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', '__pycache__']);
export const SKIP_FILES = new Set(['.gitkeep', '.DS_Store', 'Thumbs.db']);

/** How much of a file is read to describe it. */
const PEEK_BYTES = 64 * 1024;

export function kindOf(name: string): ArtifactKind {
  return KINDS[extname(name).toLowerCase()] ?? 'other';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The head of a file, as text. Never the whole thing.
 *
 * `complete` is decided by the file's size against the cap, not by how many
 * bytes came back — a short read is normal and says nothing about whether the
 * whole file was seen. Getting that backwards marked every small file
 * approximate, so a three-row CSV reported "2+ rows".
 */
function peek(path: string, bytes: number): { text: string; complete: boolean } {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(Math.max(bytes, 1), PEEK_BYTES));
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return { text: buffer.subarray(0, read).toString('utf8'), complete: bytes <= PEEK_BYTES };
  } finally {
    closeSync(fd);
  }
}

/**
 * One line about what is in it.
 *
 * Approximate is stated rather than implied: "1,000+ rows" is honest about
 * having stopped counting, and "1,000 rows" would not be.
 */
export function describeArtifact(path: string, name: string, bytes: number): string | undefined {
  const kind = kindOf(name);
  if (kind === 'image' || kind === 'archive') return undefined;
  if (bytes === 0) return 'empty';

  try {
    const { text, complete } = peek(path, bytes);
    if (!text.trim()) return undefined;
    // A NUL byte means binary (screen review, 2026-09-26): the morning
    // briefings are .wav files, and each was described as "502+ lines,
    // 2,349+ words" of audio read as text.
    if (text.includes('\u0000')) return undefined;

    const more = complete ? '' : '+';

    if (kind === 'table') {
      // Header included in the file, excluded from the count — a spreadsheet's
      // "1,000 rows" never means 999 rows and a header.
      const lines = text.split('\n').filter((l) => l.trim()).length;
      const rows = Math.max(0, lines - 1);
      const columns = (text.split('\n')[0] ?? '').split(extname(name) === '.tsv' ? '\t' : ',').length;
      return `${rows.toLocaleString()}${more} rows · ${columns} columns`;
    }

    if (extname(name).toLowerCase() === '.json' && complete) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) return `${parsed.length.toLocaleString()} items`;
        if (parsed && typeof parsed === 'object') {
          return `${Object.keys(parsed).length} keys`;
        }
      } catch { /* not valid JSON; fall through to the line count */ }
    }

    const lines = text.split('\n').length;
    const words = text.split(/\s+/).filter(Boolean).length;
    return `${lines.toLocaleString()}${more} lines · ${words.toLocaleString()}${more} words`;
  } catch {
    // Locked, gone between the scan and the read, or not text. Not worth failing.
    return undefined;
  }
}

function walk(root: string, dir: string, out: string[], limit: number): void {
  if (out.length >= limit) return;

  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;   // unreadable directory is not a reason to fail the whole listing
  }

  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.name.startsWith('.') && entry.isDirectory()) continue;
    if (SKIP_DIRS.has(entry.name) || SKIP_FILES.has(entry.name)) continue;

    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(root, full, out, limit);
    else out.push(full);
  }
}

export interface LibraryRoots {
  workspace: string;
  toolRuns: string;
  /**
   * A notes folder the owner already keeps (ledger #157).
   *
   * Notes taken elsewhere and notes she holds were two piles, and the tool that
   * solves this properly — a plugin inside the editor — is a second product.
   * Pointing her at the vault merges them without one: an Obsidian or Logseq
   * folder is markdown on disk, which is exactly what the Library already is.
   *
   * Read like every other root. Nothing writes here unless the owner asks:
   * a sync that edits someone's vault behind their back is the thing that
   * makes people delete a tool.
   */
  vault?: string | undefined;
}

/**
 * Everything openable, newest first.
 *
 * Newest first because an artifact is nearly always something that has just been
 * produced — the thing you came to the page for is the thing at the top.
 */
export function listArtifacts(roots: LibraryRoots, limit = 500): Artifact[] {
  const out: Artifact[] = [];

  for (const [source, root] of [
    ['workspace', roots.workspace],
    ['tool-runs', roots.toolRuns],
    // Absent for everyone who has not pointed her at one (ledger #157).
    ...(roots.vault ? [['vault', roots.vault] as const] : []),
  ] as const) {
    if (!existsSync(root)) continue;

    const files: string[] = [];
    walk(root, root, files, limit);

    for (const full of files) {
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;   // deleted between the walk and the stat
      }

      const name = full.slice(full.lastIndexOf(sep) + 1);
      const describes = describeArtifact(full, name, stat.size);

      out.push({
        path: relative(root, full).split(sep).join('/'),
        name,
        kind: kindOf(name),
        extension: extname(name).toLowerCase().replace('.', ''),
        bytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        source,
        ...(describes ? { describes } : {}),
      });
    }
  }

  return out
    .sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt))
    .slice(0, limit);
}

export class NotAnArtifact extends Error {
  constructor(path: string) {
    super(`"${path}" is not a file in the library.`);
    this.name = 'NotAnArtifact';
  }
}

/**
 * Turns a listed path back into an absolute one, or refuses.
 *
 * Validated against the real path, not lexically: this is the single input that
 * decides which file the operating system is asked to open, and a lexical check
 * passes any symlink pointing out of the root. Without this the Library would be
 * an open-any-file-on-the-machine endpoint wearing a list.
 */
/**
 * Removes one artifact (D-58).
 *
 * The Library only ever grew — an automation on `deliver: 'artifact'` writes a
 * file every run, and nothing anywhere could remove one. This is the owner's
 * own tidy-up, reachable from the Library screen and **deliberately not offered
 * as a tool**: a run that can delete the owner's files is a power with no
 * compensating benefit, and D-03 would make every deletion an approval
 * cartouche, which is absurd for housekeeping.
 *
 * Confinement is `resolveArtifact`'s, reused rather than reimplemented. That
 * function also refuses a directory and a path that is not there, both of which
 * matter more here: a recursive delete behind a one-click button is not a
 * tidy-up.
 *
 * The source is checked strictly, which `resolveArtifact` does not do — it maps
 * anything that is not `tool-runs` onto the workspace, which is forgiving for a
 * read and wrong for a delete. An unrecognised source here means a caller has
 * lost track of which root it is addressing, and that is the moment to stop.
 */
/**
 * How much of a plain-text artifact search may read (D-68).
 *
 * Enough for a note or a summary, small enough that a hundred files do not
 * become a hundred megabytes on one query. Anything longer is findable by its
 * beginning, which is where a document says what it is.
 */
const SEARCHABLE_BYTES = 64_000;

/** Extensions whose bytes are text and can simply be matched against. */
const SEARCHABLE = new Set(['.md', '.markdown', '.txt', '.csv', '.tsv', '.json', '.log', '.yaml', '.yml']);

/**
 * The text of the plain artifacts, for search (D-68).
 *
 * **Only the formats that are already text.** A PDF or a .docx would need a
 * parser, and `read_document` exists for that — behind a tool, in a profile,
 * where the cost and the failure modes are visible. Search quietly parsing
 * binaries on every keystroke is a different thing wearing the same name.
 *
 * Failures are skipped rather than thrown: a file deleted between the walk and
 * the read must not take the whole query down.
 */
export function readSearchableText(roots: LibraryRoots, artifacts: Artifact[]): Artifact[] {
  return artifacts.map((artifact) => {
    if (!SEARCHABLE.has(artifact.extension ? `.${artifact.extension}` : '')) return artifact;
    if (artifact.bytes > SEARCHABLE_BYTES * 4) return artifact;

    try {
      const full = resolveArtifact(roots, artifact.source, artifact.path);
      return { ...artifact, text: readFileSync(full, 'utf8').slice(0, SEARCHABLE_BYTES) };
    } catch {
      return artifact;
    }
  });
}

export function removeArtifact(roots: LibraryRoots, source: string, path: string): void {
  /**
   * Deleting is *not* extended to the vault (ledger #157).
   *
   * Reading someone's notes folder is a convenience; deleting out of it is a
   * tool that eats your work. She reads it and leaves it alone — the owner's
   * own editor is where a note in it gets removed.
   */
  if (source !== 'workspace' && source !== 'tool-runs') throw new NotAnArtifact(path);
  unlinkSync(resolveArtifact(roots, source, path));
}

export function resolveArtifact(roots: LibraryRoots, source: string, path: string): string {
  /**
   * Named explicitly rather than "tool-runs, else workspace" (ledger #157).
   *
   * The binary form silently resolved a vault file against the workspace root,
   * where `confineToRoot` then refused it — safe, and the file was simply
   * unopenable with nothing saying why.
   */
  const root = source === 'tool-runs' ? roots.toolRuns
    : source === 'vault' ? roots.vault
      : source === 'workspace' ? roots.workspace
        : undefined;
  if (!root) throw new NotAnArtifact(path);

  let full: string;
  try {
    full = confineToRoot(root, path, 'the library');
  } catch {
    throw new NotAnArtifact(path);
  }

  if (!existsSync(full) || !statSync(full).isFile()) throw new NotAnArtifact(path);
  return full;
}
