import { useState, type ReactElement } from 'react';
import { links as api, type LinkRecord } from '../api.js';
import { Loading, Empty, Failed, useResource } from './shared.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';

/**
 * Quick links (D-47).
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
 *
 * **Tags are the owner's, the category is the model's.** There is one category
 * and it is a guess; there can be several tags and they are the things a
 * classifier cannot know — "read-later", "for the boiler job". They can be typed
 * when the link is added and edited afterwards, because the useful tag is
 * usually the one you think of later. Nothing a fetched page says can ever
 * become one (Concerns §2).
 *
 * ## Filtering and acting in bulk (D-49)
 *
 * A grouped list is scannable at thirty links and a wall at three hundred. The
 * filter bar narrows by word, by category and by tag; selection turns the list
 * into something you can act on rather than only read.
 *
 * Bulk actions loop the single-item endpoints rather than adding batch ones. For
 * one person's bookmarks that is a handful of requests and no new API surface to
 * keep correct — and it fails honestly halfway, reporting what did land. A batch
 * endpoint here would be machinery bought against a scale this will not reach.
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
  const [tags, setTags] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Which link's tags are being edited, and the draft for it. */
  const [editing, setEditing] = useState<string | null>(null);
  const [draftTags, setDraftTags] = useState('');

  /** Narrowing, and what is selected for a bulk action (D-49). */
  const [filter, setFilter] = useState('');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkTags, setBulkTags] = useState('');
  const [busy, setBusy] = useState(false);

  // The list refreshes when the filing finishes, wherever it was started from.
  useActivityOutcome(pending, () => reload());

  async function add(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!url.trim()) return;

    setProblem(null);
    try {
      const { activity } = await api.add(
        url.trim(), label.trim() || undefined, undefined, tags.trim() || undefined,
      );
      setPending(activity.id);
      setUrl('');
      setLabel('');
      setTags('');
    } catch (err) {
      // A bad URL is refused synchronously — a typo deserves an answer now.
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove(id: string): Promise<void> {
    try {
      await api.remove(id);
    } catch (err) {
      // Never swallowed. This button did nothing at all for weeks because every
      // no-body DELETE came back 400 and the failure was caught and dropped.
      setProblem(err instanceof Error ? err.message : String(err));
      return;
    }
    reload();
  }

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  /**
   * Applies one change across the selection, one request at a time.
   *
   * Reports what actually landed rather than claiming the whole batch worked:
   * a partial failure that says "done" is how a list quietly diverges from what
   * the owner believes is in it.
   */
  async function applyToSelection(
    what: (id: string) => Promise<unknown>,
    describe: (n: number) => string,
  ): Promise<void> {
    setBusy(true);
    setProblem(null);

    let done = 0;
    let failure: string | null = null;
    for (const id of selected) {
      try {
        await what(id);
        done += 1;
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
      }
    }

    setBusy(false);
    setSelected(new Set());
    if (failure) setProblem(`${describe(done)} — then it stopped: ${failure}`);
    reload();
  }

  async function saveTags(id: string): Promise<void> {
    setProblem(null);
    try {
      await api.retag(id, draftTags);
      setEditing(null);
      reload();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  const all = data?.links ?? [];

  /** Every tag in use, so filtering is picking rather than remembering. */
  const allTags = [...new Set(all.flatMap((l) => l.tags ?? []))].sort();

  const needle = filter.trim().toLowerCase();
  const shown = all.filter((link) => {
    if (tagFilter && !(link.tags ?? []).includes(tagFilter)) return false;
    if (!needle) return true;
    return [link.url, link.title, link.label ?? '', link.category, link.service, ...(link.tags ?? [])]
      .some((field) => field.toLowerCase().includes(needle));
  });

  const narrowed = needle !== '' || tagFilter !== null;

  return (
    <>
      <header className="view__head">
        <div>
          <h2 className="view__title">Links</h2>
          <p className="view__lede">
            Everything worth keeping, filed by what it is. Tags are yours; the
            category is her guess.
          </p>
        </div>
      </header>

      <form className="link-add" onSubmit={(e) => void add(e)}>
        <input className="clp-input" type="url" value={url} placeholder="Paste a link"
          onChange={(e) => setUrl(e.target.value)} aria-label="Link URL"
        />
        <input className="clp-input" type="text" value={label} placeholder="Label (optional)"
          onChange={(e) => setLabel(e.target.value)} aria-label="Label"
        />
        <input className="clp-input" type="text" value={tags} placeholder="Tags, comma-separated"
          onChange={(e) => setTags(e.target.value)} aria-label="Tags"
        />
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!url.trim()}>
          Add
        </button>
      </form>
      {problem && <p className="clp-field__error">{problem}</p>}

      {all.length > 0 && (
        <div className="link-filters">
          <input
            className="clp-input link-filters__text" type="search" value={filter}
            placeholder="Filter by word, service or tag" aria-label="Filter links"
            onChange={(e) => setFilter(e.target.value)}
          />
          {allTags.length > 0 && (
            <div className="link-filters__tags" role="group" aria-label="Filter by tag">
              {allTags.map((tag) => (
                <button
                  key={tag} type="button"
                  className={`clp-chip ${tagFilter === tag ? 'clp-chip--on' : ''}`}
                  aria-pressed={tagFilter === tag}
                  onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
          {narrowed && (
            <span className="link-filters__count clp-num">
              {shown.length} of {all.length}
            </span>
          )}
        </div>
      )}

      {/*
        * The bulk bar appears only with a selection.
        *
        * A permanently visible toolbar of actions that need a selection is a row
        * of disabled buttons, which reads as broken rather than as unavailable.
        */}
      {selected.size > 0 && (
        <div className="link-bulk" role="region" aria-label="Actions for the selected links">
          <span className="link-bulk__count">{selected.size} selected</span>

          <form
            className="link-bulk__tag"
            onSubmit={(e) => {
              e.preventDefault();
              const tags = bulkTags.trim();
              if (!tags) return;
              void applyToSelection(
                (id) => {
                  // Added to what is there, never replacing it: a bulk retag
                  // that silently dropped everyone's existing tags would be
                  // unrecoverable from this screen.
                  const existing = all.find((l) => l.id === id)?.tags ?? [];
                  return api.retag(id, [...new Set([...existing, ...tags.split(',').map((t) => t.trim()).filter(Boolean)])].join(', '));
                },
                (n) => `Tagged ${n}`,
              ).then(() => setBulkTags(''));
            }}
          >
            <input
              className="clp-input" type="text" value={bulkTags}
              placeholder="Add a tag to all of them" aria-label="Tag the selection"
              onChange={(e) => setBulkTags(e.target.value)}
            />
            <button className="clp-btn clp-btn--secondary clp-btn--sm" type="submit"
                    disabled={busy || !bulkTags.trim()}>
              Add tag
            </button>
          </form>

          <button
            type="button" className="clp-btn clp-btn--ghost clp-btn--sm" disabled={busy}
            onClick={() => void applyToSelection((id) => api.remove(id), (n) => `Removed ${n}`)}
          >
            Remove
          </button>
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      {/* What is being filed right now — plus the outcome of the one this page
          asked for, which is the only finished card worth keeping on screen. */}
      {runningOfKind('link.add').map((a) => <ActivityLine activity={a} key={a.id} />)}
      {pending && byId(pending)?.state !== 'running' && <ActivityLine activity={byId(pending)} />}

      {loading && <Loading />}
      {error && <Failed reason={error} />}

      {data && all.length === 0 && !loading && (
        <Empty title="Nothing saved yet">
          Paste a link and I will work out what it is and file it. If I cannot
          reach it, I will keep it anyway under “unsorted”. ⌘K files one without
          coming here at all.
        </Empty>
      )}

      {/* Narrowed to nothing is a different fact from having nothing, and it has
          a different next action: widen the filter, not add a link. */}
      {data && all.length > 0 && shown.length === 0 && (
        <Empty title="Nothing matches that">
          {tagFilter ? `No links tagged “${tagFilter}”` : 'No links match'} the
          current filter.{' '}
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  onClick={() => { setFilter(''); setTagFilter(null); }}>
            Clear the filter
          </button>
        </Empty>
      )}

      {data && group(shown).map(([category, items]) => (
        <section key={category} style={{ marginBottom: 'var(--sp-5)' }}>
          <h3 className="clp-caps section-title">{category}</h3>
          <ul className="link-list">
            {items.map((link) => (
              <li key={link.id} className={selected.has(link.id) ? 'is-selected' : ''}>
                <input
                  className="link-select" type="checkbox" checked={selected.has(link.id)}
                  aria-label={`Select ${link.label ?? link.title}`}
                  onChange={() => toggle(link.id)}
                />
                <span className="link-icon" aria-hidden="true">{GLYPH[link.icon] ?? GLYPH['globe']}</span>
                <a href={link.url} target="_blank" rel="noreferrer noopener">
                  {link.label ?? link.title}
                </a>
                <span className="link-service">{link.service}</span>

                {/* The owner's words, beside the model's one guess. */}
                {(link.tags ?? []).map((tag) => (
                  <span className="link-tag" key={tag}>{tag}</span>
                ))}

                {/* Says it plainly rather than pretending the guess was good. */}
                {!link.classified && <span className="clp-badge clp-badge--soft clp-badge--warn">unfiled</span>}

                <button
                  type="button" className="link-tag-edit"
                  aria-label={`Edit tags for ${link.title}`}
                  onClick={() => {
                    setEditing(editing === link.id ? null : link.id);
                    setDraftTags((link.tags ?? []).join(', '));
                  }}
                >
                  {(link.tags ?? []).length === 0 ? '+ tag' : 'edit tags'}
                </button>

                <button
                  type="button" className="link-remove" aria-label={`Remove ${link.title}`}
                  onClick={() => void remove(link.id)}
                >
                  ×
                </button>

                {editing === link.id && (
                  <form
                    className="link-tag-form"
                    onSubmit={(e) => { e.preventDefault(); void saveTags(link.id); }}
                  >
                    <input
                      className="clp-input" type="text" value={draftTags} autoFocus
                      aria-label={`Tags for ${link.title}`}
                      placeholder="read-later, boiler"
                      onChange={(e) => setDraftTags(e.target.value)}
                    />
                    <button className="clp-btn clp-btn--secondary clp-btn--sm" type="submit">Save</button>
                    <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
                      onClick={() => setEditing(null)}>Cancel</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
