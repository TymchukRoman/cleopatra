import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { HIDDEN_DETACHED } from '../util/hidden.js';
import { CATEGORY_ICON } from './link-extract.js';
import { normaliseTags } from './tags.js';
import type { Store } from '../store/store.js';

/**
 * The navigation hub (round 2): opening links from the gateway, and reading
 * the owner's existing bookmarks in.
 *
 * Opening happens here rather than in the page because a browser lets one
 * click open one window: "open all eight" from the dashboard opened one and
 * blocked seven. The gateway runs on the owner's machine and hands each
 * address to the default browser.
 */

export interface ImportItem { url: string; title: string | null; folders: string[] }
export type Launch = (command: string, args: string[]) => void;

/** A web address in its canonical form, or null for anything else (javascript:, file:, junk). */
export function webUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
}

/**
 * Hands one address to the default browser, with no shell in between.
 *
 * Not `cmd /c start`: cmd reads `&` as "and then run", so a kept address with
 * a query string (`?a=1&b=2`) would run its tail as a command. rundll32's URL
 * handler takes the address as one argument and starts whatever browser the
 * owner chose. Only http and https are ever handed over.
 */
export function openInBrowser(url: string, launch: Launch = defaultLaunch): boolean {
  const target = webUrl(url);
  if (!target) return false;
  launch('rundll32.exe', ['url.dll,FileProtocolHandler', target]);
  return true;
}

function defaultLaunch(command: string, args: string[]): void {
  const [cmd, argv] = process.platform === 'win32' ? [command, args]
    : process.platform === 'darwin' ? ['open', [args.at(-1)!]] : ['xdg-open', [args.at(-1)!]];
  const child = spawn(cmd, argv, { ...HIDDEN_DETACHED, stdio: 'ignore' });
  // A browser that fails to start arrives as an 'error' event; unheard, it
  // would be thrown into the gateway.
  child.on('error', () => { /* the owner sees no tab and can open it by hand */ });
  child.unref();
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function unique(items: ImportItem[]): ImportItem[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)));
}

/**
 * A browser's bookmark export (the Netscape format every browser writes):
 * each web link, its title, and the folders it sat in. Folders become tags on
 * import, so "Work / Docs" is still findable as work and docs.
 */
export function parseBookmarks(html: string): ImportItem[] {
  const out: ImportItem[] = [];
  const stack: (string | null)[] = [];
  let pending: string | null = null;
  const lower = html.toLowerCase();
  const tag = /<\s*(\/)?\s*(dl|h3|a)\b([^>]*)>/gi;
  for (let m = tag.exec(html); m !== null; m = tag.exec(html)) {
    const closing = m[1] === '/';
    const name = m[2]!.toLowerCase();
    if (name === 'dl') {
      if (closing) stack.pop(); else { stack.push(pending); pending = null; }
      continue;
    }
    if (closing) continue;
    const start = tag.lastIndex;
    const end = lower.indexOf(`</${name}`, start);
    const text = decode(html.slice(start, end < 0 ? start : end).replace(/<[^>]*>/g, '')).trim();
    if (name === 'h3') { pending = text || null; continue; }
    const href = /href\s*=\s*"([^"]*)"/i.exec(m[3] ?? '')?.[1] ?? /href\s*=\s*'([^']*)'/i.exec(m[3] ?? '')?.[1];
    const url = href ? webUrl(decode(href)) : null;
    if (url) out.push({ url, title: text || null, folders: stack.filter((s): s is string => s !== null) });
  }
  return unique(out);
}

/** Addresses pasted as text: one per line or among words, each once. */
export function parseUrlList(text: string): ImportItem[] {
  const out: ImportItem[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const url = webUrl(m[0].replace(/[).,;:!?\]]+$/, ''));
    if (url) out.push({ url, title: null, folders: [] });
  }
  return unique(out);
}

/** A folder name as a tag: "Docs & Specs" is `docs-specs`. */
function folderTag(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

/**
 * Keeps what is new, unclassified and quickly: a bookmark file can hold two
 * thousand links, and fetching and classifying each would take hours of
 * containers. They land under "unsorted" with the title the browser had, and
 * the owner can file them from the hub. A link kept already is left alone,
 * tags and all.
 */
export function importLinks(store: Store, items: ImportItem[], tags: string | string[] = []): { added: number; skipped: number } {
  const kept = new Set(store.listLinks().map((l) => l.url));
  const extra = normaliseTags(tags);
  let added = 0; let skipped = 0;
  for (const item of items) {
    if (kept.has(item.url)) { skipped += 1; continue; }
    const host = new URL(item.url).host.replace(/^www\./, '');
    store.upsertLink({
      id: randomUUID(), url: item.url, label: null, title: (item.title ?? host).slice(0, 200),
      category: 'unsorted', service: host, icon: CATEGORY_ICON.unsorted, classified: false,
      tags: normaliseTags([...item.folders.map(folderTag).filter(Boolean), ...extra]),
    });
    kept.add(item.url);
    added += 1;
  }
  return { added, skipped };
}
