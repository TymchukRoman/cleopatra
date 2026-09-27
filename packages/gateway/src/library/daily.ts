import { existsSync, mkdirSync, readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A page for today (ledger #115).
 *
 * Capture filed every thought as its own slug-named file. That works and it
 * does not accumulate into anything: forty notes is forty files, and none of
 * them is "what I was thinking about on Tuesday". The capture-first habit needs
 * one page per day that later gets linked up, which is the shape Logseq and
 * Obsidian both built their whole workflow on.
 *
 * ## Ordinary markdown in the workspace
 *
 * `workspace/daily/YYYY-MM-DD.md`, so the folder sorts into a diary by itself
 * and every day is an artifact like any other — searchable, openable in
 * whatever the owner already uses, and backed up by the same sync (D-58). No
 * new store, no new format, nothing that needs this product to read it.
 *
 * This supersedes the one-file-per-thought that D-72 shipped; that decision
 * records the change rather than being quietly diverged from.
 */

const FOLDER = 'daily';

/** `YYYY-MM-DD`, which is also how the files sort. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function dailyPath(workspace: string, day: string): string {
  return join(workspace, FOLDER, `${day}.md`);
}

/**
 * Adds a thought to a day, creating the page if it is the first one.
 *
 * Appends rather than rewrites: the file is an ordinary document the owner may
 * have open, and reading-then-writing would lose whatever they typed into it
 * between the two. Returns false when there was nothing to write, so a caller
 * can tell "captured" from "ignored".
 */
export function appendToDaily(
  workspace: string,
  day: string,
  text: string,
  atHHMM: string,
): boolean {
  const body = text.trim();
  if (!body) return false;

  const path = dailyPath(workspace, day);
  mkdirSync(join(workspace, FOLDER), { recursive: true });

  // The heading goes in once, when the page is made. One per entry would turn
  // a day into a stack of unrelated documents.
  const opening = existsSync(path) ? '' : `# ${day}\n`;
  appendFileSync(path, `${opening}\n## ${atHHMM}\n\n${body}\n`, 'utf8');
  return true;
}

/** The page for a day, or null when nothing was captured on it. */
export function readDaily(workspace: string, day: string): string | null {
  const path = dailyPath(workspace, day);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/**
 * The days that have a page, newest first.
 *
 * Filtered by the filename shape rather than listed blindly: the folder is
 * inside the workspace, which the owner is free to put other things in, and a
 * diary index that lists `notes.md` as a date is worse than one that misses it.
 */
export function recentDays(workspace: string, limit = 60): string[] {
  const dir = join(workspace, FOLDER);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.replace(/\.md$/, ''))
    .filter((d) => DAY.test(d))
    .sort()
    .reverse()
    .slice(0, limit);
}
