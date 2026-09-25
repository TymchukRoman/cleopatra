/**
 * Finding kept links from anywhere (round 2): ⌘K matches them as you type,
 * and `#tag` offers every link with that tag to open at once.
 */
export interface Findable {
  id: string; url: string; title: string; label: string | null; service: string;
  tags?: string[]; opens?: number;
}

/** Every word must appear somewhere in the link; the most used come first. Not for an address being pasted. */
export function findLinks<T extends Findable>(links: T[], query: string, limit = 6): T[] {
  const q = query.trim().toLowerCase();
  if (!q || q.startsWith('#') || /^https?:\/\//.test(q)) return [];
  const words = q.split(/\s+/);
  return links
    .filter((l) => {
      const hay = `${l.title} ${l.label ?? ''} ${l.service} ${l.url} ${(l.tags ?? []).join(' ')}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => (b.opens ?? 0) - (a.opens ?? 0) || a.title.localeCompare(b.title))
    .slice(0, limit);
}

/** `#work` as a tag and the links carrying it, or null when it is not a tag query or nothing has the tag. */
export function tagQuery<T extends Findable>(links: T[], query: string): { tag: string; ids: string[] } | null {
  const m = /^#([^\s#]+)$/.exec(query.trim());
  if (!m) return null;
  const tag = m[1]!.toLowerCase();
  const ids = links.filter((l) => (l.tags ?? []).some((t) => t.toLowerCase() === tag)).map((l) => l.id);
  return ids.length > 0 ? { tag, ids } : null;
}
