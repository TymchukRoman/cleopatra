import { useState, type ReactElement } from 'react';
import { links as api, type LinkRecord } from '../api.js';
import { Loading, Empty, Failed, useResource } from '../views.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';

/**
 * Quick links (`ideas.md` §8).
 *
 * Grouped by category so the list stays scannable as it grows — a flat,
 * chronological pile of bookmarks is exactly the thing people stop opening.
 *
 * Icons are named glyphs drawn here, never images fetched from the link itself.
 * The schema makes anything else impossible upstream; this is where that becomes
 * visible.
 *
 * Filing happens in the background and is narrated (issues 7 and 8): opening a
 * page in a container and asking a model about it is seconds on a good day, and
 * before this the form simply sat there with a disabled button.
 */

const GLYPH: Record<string, string> = {
  code: '⌘', book: '▤', palette: '◈', server: '▦', spark: '✦', chart: '◫',
  people: '◉', play: '▷', cart: '▣', bookmark: '❖', briefcase: '▥',
  home: '⌂', globe: '◍',
};

/** Most-used first, `unsorted` last — it is a to-do, not a category. */
const CATEGORY_ORDER = [
  'dev', 'docs', 'ai', 'infra', 'design', 'work', 'reference',
  'finance', 'media', 'social', 'shopping', 'personal', 'unsorted',
];

function group(all: LinkRecord[]): [string, LinkRecord[]][] {
  const byCategory = new Map<string, LinkRecord[]>();
  for (const link of all) {
    const list = byCategory.get(link.category) ?? [];
    list.push(link);
    byCategory.set(link.category, list);
  }
  return CATEGORY_ORDER
    .filter((c) => byCategory.has(c))
    .map((c) => [c, byCategory.get(c)!] as [string, LinkRecord[]]);
}

export function LinksView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const { runningOfKind, byId } = useActivities();
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // The list refreshes when the filing finishes, wherever it was started from.
  useActivityOutcome(pending, () => reload());

  async function add(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!url.trim()) return;

    setProblem(null);
    try {
      const { activity } = await api.add(url.trim(), label.trim() || undefined);
      setPending(activity.id);
      setUrl('');
      setLabel('');
    } catch (err) {
      // A bad URL is refused synchronously — a typo deserves an answer now.
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove(id: string): Promise<void> {
    await api.remove(id).catch(() => { /* already gone */ });
    reload();
  }

  return (
    <>
      <form className="link-add" onSubmit={(e) => void add(e)}>
        <input className="clp-input" type="url" value={url} placeholder="Paste a link"
          onChange={(e) => setUrl(e.target.value)} aria-label="Link URL"
        />
        <input className="clp-input" type="text" value={label} placeholder="Label (optional)"
          onChange={(e) => setLabel(e.target.value)} aria-label="Label"
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!url.trim()}>
          Add
        </button>
      </form>
      {problem && <p className="clp-field__error">{problem}</p>}

      {/* What is being filed right now — plus the outcome of the one this page
          asked for, which is the only finished card worth keeping on screen. */}
      {runningOfKind('link.add').map((a) => <ActivityLine activity={a} key={a.id} />)}
      {pending && byId(pending)?.state !== 'running' && <ActivityLine activity={byId(pending)} />}

      {loading && <Loading />}
      {error && <Failed reason={error} />}

      {data && data.links.length === 0 && !loading && (
        <Empty title="Nothing saved yet">
          Paste a link and I will work out what it is and file it. If I cannot
          reach it, I will keep it anyway under “unsorted”.
        </Empty>
      )}

      {data && group(data.links).map(([category, items]) => (
        <section key={category} style={{ marginBottom: 'var(--sp-5)' }}>
          <h3 className="clp-caps section-title">{category}</h3>
          <ul className="link-list">
            {items.map((link) => (
              <li key={link.id}>
                <span className="link-icon" aria-hidden="true">{GLYPH[link.icon] ?? GLYPH['globe']}</span>
                <a href={link.url} target="_blank" rel="noreferrer noopener">
                  {link.label ?? link.title}
                </a>
                <span className="link-service">{link.service}</span>
                {/* Says it plainly rather than pretending the guess was good. */}
                {!link.classified && <span className="clp-badge clp-badge--soft clp-badge--warn">unfiled</span>}
                <button
                  type="button" className="link-remove" aria-label={`Remove ${link.title}`}
                  onClick={() => void remove(link.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
