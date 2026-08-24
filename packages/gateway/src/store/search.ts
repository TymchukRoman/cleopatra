import type { Store } from './store.js';

/**
 * One query across everything the owner keeps (D-49).
 *
 * There was no search anywhere. ⌘K filtered destinations and captured new
 * things; memory, links, activities, conversations, tools, automations, watches
 * and the audit ledger were all reverse-chronological-or-nothing. A workspace
 * whose answer to "where did I put that" is "scroll" is a workspace that quietly
 * stops being used for anything you might need back.
 *
 * ## Why this is a fan-out and not an index
 *
 * SQLite has FTS5 and this deliberately does not use it. An index means a schema
 * that has to stay in step with eight tables, a rebuild path for existing rows,
 * and a whole second thing that can be subtly stale — for a single-user database
 * where the largest table is a few thousand rows and `LIKE` over all of them is
 * a millisecond. The moment that stops being true, this file is the one place to
 * change.
 *
 * ## What is deliberately not searched
 *
 * **Quarantined memory.** The namespace exists precisely because its contents
 * are derived from untrusted text, and `/api/memory` already refuses to list it:
 * rendering it in the owner's own dashboard is how a hostile page gets a second
 * audience. A search box that surfaced it would be a hole in exactly the control
 * that namespace *is*.
 *
 * **The audit ledger's detail blobs.** They are searched by action name only.
 * Details carry payloads and lengths, and matching inside them would turn the
 * one place secrets are most carefully kept out of into a way to go looking.
 */

export type ResultKind =
  | 'link' | 'memory' | 'conversation' | 'activity'
  | 'tool' | 'automation' | 'watch' | 'audit' | 'task';

export interface SearchResult {
  kind: ResultKind;
  /** What the owner reads. */
  title: string;
  /** Where the match was, in context. Never the whole record. */
  snippet: string;
  /** Hash route to open it, or null when the kind has no page of its own. */
  href: string | null;
  /** ISO. Ties are broken by recency, because recency is usually what is wanted. */
  at: string;
}

export interface SearchOptions {
  kinds?: ResultKind[];
  limit?: number;
}

/** Enough context to recognise a match, never the whole document. */
function snippet(haystack: string, needle: string, width = 110): string {
  const flat = haystack.replace(/\s+/g, ' ').trim();
  const at = flat.toLowerCase().indexOf(needle.toLowerCase());
  if (at === -1) return flat.slice(0, width);

  // Centred on the match, so the word you searched for is visible rather than
  // just past the end of the excerpt.
  const start = Math.max(0, at - Math.floor((width - needle.length) / 2));
  const text = flat.slice(start, start + width);
  return `${start > 0 ? '…' : ''}${text}${start + width < flat.length ? '…' : ''}`;
}

const has = (haystack: string | null | undefined, needle: string): boolean =>
  typeof haystack === 'string' && haystack.toLowerCase().includes(needle);

/**
 * Everything matching, newest first.
 *
 * Case-insensitive substring, not a query language. "How do I search for a
 * phrase" is a question a personal workspace should never make anyone ask, and
 * every operator is a thing to learn before the box works.
 */
export function search(store: Store, query: string, options: SearchOptions = {}): SearchResult[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];

  const limit = options.limit ?? 40;
  const want = (kind: ResultKind): boolean => !options.kinds || options.kinds.includes(kind);
  const out: SearchResult[] = [];

  if (want('link')) {
    for (const link of store.listLinks()) {
      if (!has(link.title, needle) && !has(link.url, needle)
        && !link.tags.some((t) => has(t, needle))) continue;
      out.push({
        kind: 'link',
        title: link.title || link.url,
        snippet: [link.url, ...link.tags].join(' · '),
        href: '#/links',
        at: link.addedAt,
      });
    }
  }

  if (want('conversation')) {
    for (const c of store.listConversations({ limit: 300 })) {
      if (!has(c.title, needle)) continue;
      out.push({
        kind: 'conversation',
        title: c.title,
        snippet: `${c.messages} message${c.messages === 1 ? '' : 's'} · ${c.surface}`,
        href: `#/chat/${c.id}`,
        at: c.updatedAt,
      });
    }
  }

  if (want('activity')) {
    for (const a of store.listActivities(400)) {
      if (!has(a.label, needle) && !has(a.detail, needle)) continue;
      out.push({
        kind: 'activity',
        title: a.label,
        snippet: a.detail ? snippet(a.detail, needle) : a.kind,
        href: null,
        at: a.updatedAt,
      });
    }
  }

  if (want('tool')) {
    for (const tool of store.listGeneratedTools()) {
      if (!has(tool.name, needle) && !has(tool.description, needle)) continue;
      out.push({
        kind: 'tool',
        title: tool.name,
        snippet: snippet(tool.description, needle),
        href: `#/tools/${tool.name}`,
        at: tool.createdAt,
      });
    }
  }

  if (want('automation')) {
    for (const job of store.listCustomJobs()) {
      if (!has(job.name, needle) && !has(job.prompt, needle)) continue;
      out.push({
        kind: 'automation',
        title: job.name,
        snippet: snippet(job.prompt, needle),
        href: '#/jobs',
        at: job.createdAt,
      });
    }
  }

  if (want('watch')) {
    for (const t of store.listTrackers()) {
      if (!has(t.what, needle)) continue;
      out.push({
        kind: t.kind === 'watch' ? 'watch' : 'task',
        title: t.what,
        snippet: t.kind === 'watch' ? 'A watched page' : `A ${t.kind}`,
        href: t.kind === 'watch' ? '#/watches' : '#/jobs',
        at: t.createdAt,
      });
    }
  }

  if (want('audit')) {
    for (const entry of store.readAudit(500)) {
      // The action name only. Details carry payloads, and matching inside them
      // would turn the ledger into a way to go looking for what it protects.
      if (!has(entry.action, needle)) continue;
      out.push({
        kind: 'audit',
        title: entry.action,
        snippet: entry.taskId ? `task ${entry.taskId.slice(0, 8)}` : 'system',
        href: '#/logs',
        at: entry.at,
      });
    }
  }

  // Newest first. Relevance ranking over a few hundred substring hits would be
  // ceremony — for one person's own record, recency is the ranking.
  out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return out.slice(0, limit);
}

/**
 * Memory, searched separately because it needs the filesystem.
 *
 * Kept out of `search` so that function stays a pure fan-out over the database
 * and can be tested without a memory directory. The caller merges the two.
 */
export function searchMemory(
  documents: { namespace: string; name: string; content: string; updatedAt: string }[],
  query: string,
): SearchResult[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];

  return documents
    // Never quarantine. `/api/memory` already refuses to list it, and a search
    // box that surfaced it would be a hole in exactly the control it is.
    .filter((doc) => doc.namespace !== 'quarantine')
    .filter((doc) => has(doc.name, needle) || has(doc.content, needle))
    .map((doc) => ({
      kind: 'memory' as const,
      title: `${doc.namespace}/${doc.name}`,
      snippet: snippet(doc.content, needle),
      href: '#/memory',
      at: doc.updatedAt,
    }));
}
