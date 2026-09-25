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
  | 'tool' | 'automation' | 'watch' | 'audit' | 'task'
  // The five places things were kept that the box did not reach (D-55). The
  // screen said "everything the owner keeps" and meant nine kinds of fourteen.
  | 'digest' | 'project' | 'repo' | 'endpoint' | 'artifact';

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
  /**
   * Library artifacts, which live on disk rather than in the database.
   *
   * Passed in rather than read here so this function stays a fan-out over the
   * store and can still be tested without a filesystem — the same reason
   * `searchMemory` is a separate function. The gateway supplies it; a caller
   * that does not simply gets no artifacts.
   */
  library?: {
    name: string; path: string; source: string; modifiedAt: string; describes?: string;
  }[];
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

  if (want('digest')) {
    for (const digest of store.listDigests(60)) {
      const text = [digest.footer, ...digest.items.map((i) => i.text)].join(' ');
      if (!has(text, needle)) continue;
      out.push({
        kind: 'digest',
        title: digest.quiet ? 'A quiet morning' : 'Morning digest',
        snippet: snippet(text, needle),
        href: '#/digest',
        at: digest.at,
      });
    }
  }

  if (want('project')) {
    for (const project of store.listProjects()) {
      if (!has(project.name, needle) && !has(project.summary, needle)) continue;
      out.push({
        kind: 'project',
        title: project.name,
        snippet: project.summary || project.state,
        href: `#/projects/${project.id}`,
        at: project.updatedAt,
      });
    }
  }

  if (want('repo')) {
    for (const repo of store.listRepos()) {
      // The path as well as the name: "where did I put that checkout" is the
      // question this answers, and the answer is the path.
      if (!has(repo.name, needle) && !has(repo.root, needle)) continue;
      out.push({
        kind: 'repo',
        title: repo.name,
        snippet: repo.root,
        href: '#/repos',
        at: repo.addedAt,
      });
    }
  }

  if (want('endpoint')) {
    for (const endpoint of store.listEndpoints()) {
      /**
       * Name and description, never the URL.
       *
       * `http_request` reaches an endpoint by name and never by URL, which is
       * the whole control (D-49). A search box that matched on the URL would
       * teach the owner to think of them as addresses again.
       */
      if (!has(endpoint.name, needle) && !has(endpoint.description, needle)) continue;
      out.push({
        kind: 'endpoint',
        title: endpoint.name,
        snippet: `${endpoint.method} · ${endpoint.description}`,
        href: '#/tools',
        at: endpoint.createdAt,
      });
    }
  }

  if (want('artifact')) {
    for (const artifact of options.library ?? []) {
      if (!has(artifact.name, needle) && !has(artifact.path, needle)
        && !has(artifact.describes, needle)) continue;
      out.push({
        kind: 'artifact',
        title: artifact.name,
        snippet: artifact.describes ?? artifact.path,
        href: '#/library',
        at: artifact.modifiedAt,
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
