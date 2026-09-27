import { readdirSync, readFileSync, renameSync, mkdirSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { readDocument } from '../mcp/documents.js';
import { IMAGE_KINDS, type Seeing } from '../capabilities/seeing.js';
import { fileIt, type Filed } from './filing.js';

/**
 * The pile, sorted (D-86, ledger #239).
 *
 * Drop a scan into `inbox/` and it is read, dated, typed and put where it
 * belongs in the Library.
 *
 * ## What crosses, and what does not
 *
 * The extracted text is OCR of arbitrary paper — untrusted content by any
 * reading of Concerns §2 — so it decides only where the file goes: a date,
 * one of eight kinds, and a correspondent bounded to sixty characters. The
 * text itself is not kept, and nothing is composed by a model.
 *
 * ## It moves the file rather than copying it
 *
 * An inbox that leaves what it has processed behind is an inbox that processes
 * everything twice and is never empty — and "is this pile done?" becomes a
 * question again, which is the question the feature exists to abolish.
 */

export interface Sorted {
  from: string;
  to: string;
  filed: Filed;
}

export interface SweepResult {
  sorted: Sorted[];
  /** Files it could not read at all — not a failure, and not silent. */
  unreadable: string[];
}

/** Enough of a document to guess from. Bounded: a novel is not a letter. */
const MAX_TEXT = 20_000;

/**
 * The text inside one file, or null.
 *
 * Null covers every reason equally — no vision model, an encrypted PDF, a
 * format nothing here parses. All of them mean the same thing to the caller:
 * leave it in the inbox and say so, rather than filing a document nobody read.
 */
async function textOf(path: string, seeing: Seeing | null): Promise<string | null> {
  const ext = extname(path).slice(1).toLowerCase();

  if (IMAGE_KINDS.has(ext)) {
    if (!seeing) return null;
    const seen = await seeing.look(readFileSync(path)).catch(() => null);
    if (!seen) return null;
    // The caption first: it is the one line a letterhead often is not.
    return `${seen.caption}\n${seen.text}`.slice(0, MAX_TEXT);
  }

  try {
    const read = readDocument(readFileSync(path), basename(path));
    return read.text ? read.text.slice(0, MAX_TEXT) : null;
  } catch {
    return null;
  }
}

/**
 * A name that cannot escape the folder it is meant for.
 *
 * The inbox holds files the owner dropped in, and a filename is the one part of
 * this whole path that somebody else may have chosen — an attachment saved
 * straight from a download.
 */
function safeName(name: string): string {
  return basename(name).replace(/[^\w.-]+/g, '-').slice(0, 120) || 'document';
}

/** Never overwrite: two January invoices are two documents, not one. */
function freeName(dir: string, name: string): string {
  const stem = name.replace(/\.[^.]+$/, '');
  const ext = extname(name);
  for (let n = 0; n < 100; n += 1) {
    const candidate = n === 0 ? name : `${stem}-${n}${ext}`;
    try {
      statSync(join(dir, candidate));
    } catch {
      return candidate;
    }
  }
  return `${stem}-${Date.now()}${ext}`;
}

export async function sweepInbox(deps: {
  workspace: string;
  seeing: Seeing | null;
  report?: (line: string) => void;
}): Promise<SweepResult> {
  const inbox = join(deps.workspace, 'inbox');
  let entries: string[];
  try {
    entries = readdirSync(inbox, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name);
  } catch {
    // No inbox yet. Not a fault — it is created the first time somebody uses it.
    return { sorted: [], unreadable: [] };
  }

  const sorted: Sorted[] = [];
  const unreadable: string[] = [];

  for (const name of entries) {
    const from = join(inbox, name);
    const text = await textOf(from, deps.seeing);
    if (text === null || text.trim() === '') {
      unreadable.push(name);
      continue;
    }

    const filed = fileIt(text);
    const target = join(deps.workspace, filed.folder);
    mkdirSync(target, { recursive: true });

    const safe = safeName(name);
    const to = join(filed.folder, freeName(target, safe));
    renameSync(from, join(deps.workspace, to));

    deps.report?.(`Filed ${name} to ${filed.folder}`);
    sorted.push({ from: name, to, filed });
  }

  return { sorted, unreadable };
}

/** One line for a notification, or null when nothing happened. */
export function sayInbox(result: SweepResult): string | null {
  if (result.sorted.length === 0 && result.unreadable.length === 0) return null;

  const parts: string[] = [];
  const clear = result.sorted.filter((s) => s.filed.sorted).length;
  const pile = result.sorted.length - clear;

  if (clear > 0) parts.push(`Filed ${clear} document${clear === 1 ? '' : 's'}`);
  // Said separately: "filed 4" when three went in a pile is a lie of omission,
  // and the pile is the half that needs a person.
  if (pile > 0) parts.push(`${pile} went to unsorted — I could not place them`);
  if (result.unreadable.length > 0) {
    parts.push(`${result.unreadable.length} I could not read at all`);
  }
  return `${parts.join('. ')}.`;
}
