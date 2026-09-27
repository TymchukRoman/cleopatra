import { useState, type ReactElement, useEffect } from 'react';
import { links as api, type LinkRecord } from '../api.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';
import { Icon } from '../design/icons.js';
import { useCreate } from '../create/CreationManager.js';
import { Clip, IconAction, Meta, PageHead, RowMenu } from '../ui/controls.js';
import { TagPicker, parseTags } from '../ui/TagPicker.js';
import { useActivities, useActivityOutcome, ActivityLine } from '../activity.js';
import { LinkHubBar, GroupOpen, CategoryPicker, sortLinks, OPEN_AT_ONCE, type LinkSort } from '../links/Hub.js';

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

/**
 * A copy of a page, as it was when Cleo last reached it (D-109).
 *
 * **This is text a stranger wrote.** It is shown, never acted on: no tool reads
 * this table, it is absent from search, and nothing composes it into a prompt.
 * Presented as a quotation with the date it was taken, so it can never be
 * mistaken for the live page or for something Cleo is saying.
 */
function KeptCopy({ id, onClose }: { id: string; onClose: () => void }): ReactElement {
  const { data, error, loading } = useResource(() => api.copy(id), [id]);

  return (
    <section className="clp-card kept-copy">
      <header className="kept-copy__head">
        <div>
          <div className="clp-card__title">{data?.copy.title || 'A kept copy'}</div>
          <div className="clp-card__sub">
            {data ? `Taken ${relative(data.copy.at)} · ${data.copy.words} words` : ''}
          </div>
        </div>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={onClose}>
          Close
        </button>
      </header>

      {loading && <Loading rows={3} />}
      {error && <Failed reason={error} />}
      {data && (
        <>
          <p className="kept-copy__warn">
            This is the page as it was, kept by Cleo. It is text somebody else
            wrote — read it as you would the site.
          </p>
          <blockquote className="kept-copy__text">{data.copy.text}</blockquote>
        </>
      )}
    </section>
  );
}

export function LinksView(): ReactElement {
  const create = useCreate();
  const { data, error, loading, reload } = useResource(() => api.list(), [create.created]);
  const { runningOfKind, byId } = useActivities();
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [tags, setTags] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Which kept copy is open, if any (D-109). */
  const [reading, setReading] = useState<string | null>(null);
  /** Which link is being re-checked right now (D-62). */
  const [checking, setChecking] = useState<string | null>(null);
  /** Which link's address is being corrected, and the draft for it (D-65). */
  const [fixing, setFixing] = useState<string | null>(null);
  const [draftUrl, setDraftUrl] = useState('');

  /**
   * Check one link now.
   *
   * The weekly sweep gets to it eventually; this is for the moment you are
   * looking at a row and wondering. The route has existed since D-60 with no
   * button — the shape D-55 was written to stop.
   */
  /**
   * Correct the address in place (D-65).
   *
   * Inline, like the chat rename and the schedule cell — a native `prompt`
   * blocks the page and looks nothing like the rest of the product.
   */
  async function retarget(id: string): Promise<void> {
    const next = draftUrl.trim();
    setFixing(null);
    if (!next) return;
    try {
      await api.retarget(id, next);
      reload();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  async function checkOne(id: string): Promise<void> {
    setChecking(id);
    try {
      await api.check(id);
      reload();
    } finally {
      setChecking(null);
    }
  }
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
  // Filed from ⌘K or the Make modal, a link finishes after the page stopped
  // looking, so it only appeared on the next visit (UI audit C1). Any filing
  // that ends while this screen is open reloads it.
  const filing = runningOfKind('link.add').length;
  const [wasFiling, setWasFiling] = useState(filing);
  useEffect(() => {
    if (filing < wasFiling) reload();
    setWasFiling(filing);
  }, [filing]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** The hub's order (round 2): as filed, most used, opened lately, or by name. */
  const [sort, setSort] = useState<LinkSort>('kept');

  async function add(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!url.trim()) return;

    setProblem(null);
    try {
      const { activity } = await api.add(
        url.trim(), label.trim() || undefined, tags.trim() || undefined,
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
      <PageHead
        title="Links"
        info={
          <>
            Everything worth keeping, filed by what it is. Tags are yours; the
            category is Cleo's guess. Kept links are checked from time to time
            that they still answer.
          </>
        }
      >
        <IconAction
          label="Keep a link" icon={Icon.plus({ size: 16 })} below
          onSelect={() => create.open({ entity: 'link' })}
        />
      </PageHead>
      {problem && <p className="clp-field__error">{problem}</p>}

      <LinkHubBar shown={shown} sort={sort} onSort={setSort} onChanged={reload} onProblem={setProblem} />

      {reading && <KeptCopy id={reading} onClose={() => setReading(null)} />}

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
          {selected.size <= OPEN_AT_ONCE && (
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" disabled={busy}
                    onClick={() => { api.open([...selected]).catch((err: unknown) => setProblem(err instanceof Error ? err.message : String(err))); }}>
              Open
            </button>
          )}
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

      {data && group(sortLinks(shown, sort)).map(([category, items]) => (
        <section key={category} style={{ marginBottom: 'var(--sp-5)' }}>
          <div className="links-group__head">
            <h3 className="clp-caps section-title">{category}</h3>
            <GroupOpen ids={items.map((l) => l.id)} onProblem={setProblem} />
          </div>
          <ul className="rows link-list">
            {items.map((link) => (
              <li key={link.id} className={`row link-row${selected.has(link.id) ? ' is-selected' : ''}`}>
                <span className="row__lead">
                  <input
                    className="link-select" type="checkbox" checked={selected.has(link.id)}
                    aria-label={`Select ${link.label ?? link.title}`}
                    onChange={() => toggle(link.id)}
                  />
                  <span className="link-icon" aria-hidden="true">
                    {GLYPH[link.icon] ?? GLYPH['globe']}
                  </span>
                </span>

                <div className="row__main">
                  <a className="row__title link-row__a" href={link.url}
                     target="_blank" rel="noreferrer noopener"
                     onClick={() => { void api.opened(link.id).catch(() => { /* the count is a nicety */ }); }}>
                    <Clip>{link.label ?? link.title}</Clip>
                  </a>
                  {/* The address itself, quiet and truncated. It was absent
                      entirely before, so two links to the same service with the
                      same label were indistinguishable. */}
                  <span className="row__sub"><Clip>{link.url}</Clip></span>
                </div>

                <div className="row__meta">
                  {/* The owner's words, beside the model's one guess. Two of
                      them, then a count — a row that shows nine tags is a row
                      with no title left. */}
                  {(link.tags ?? []).slice(0, 2).map((tag) => (
                    <Meta key={tag}>{tag}</Meta>
                  ))}
                  {(link.tags ?? []).length > 2 && (
                    <Meta tone="quiet" title={(link.tags ?? []).join(', ')}>
                      +{(link.tags ?? []).length - 2}
                    </Meta>
                  )}
                  <Meta tone="quiet">{link.service}</Meta>
                  {/* Says it plainly rather than pretending the guess was good. */}
                  {!link.classified && <Meta tone="warn">unfiled</Meta>}
                  {/* An unsorted link could only be deleted (UI audit C2); now it can be filed. */}
                  {link.category === 'unsorted' && <CategoryPicker id={link.id} category={link.category} onChanged={reload} onProblem={setProblem} />}
                  {/*
                    * Whether it still goes anywhere (D-60).
                    *
                    * Only shown when the answer is no. `null` means never
                    * checked — every link older than the weekly sweep — and a
                    * badge on those would mark most of the list as suspect for
                    * no reason. Never colour alone: the word is the signal
                    * (D-19 §4).
                    */}
                  {link.reachable === false && (
                    <Meta tone="danger" title={link.lastCheckedAt
                      ? `Last checked ${relative(link.lastCheckedAt)}` : undefined}>
                      does not resolve
                    </Meta>
                  )}
                  {/**
                    * The payoff (D-109). Detecting rot and keeping nothing meant
                    * the moment an archive would earn its keep — the page is
                    * gone — was the moment there was nothing to show. On a dead
                    * link this is the only useful thing on the row.
                    */}
                  {/* How long it takes, where the words were actually counted
                      (D-143). Never a guess — see the note on the field. */}
                  {link.minutes && (
                    <Meta tone="quiet" num>{link.minutes} min</Meta>
                  )}
                  {link.copy && (
                    <button
                      type="button"
                      className={`clp-btn clp-btn--ghost clp-btn--sm${link.reachable === false ? ' link-copy--saves' : ''}`}
                      onClick={() => setReading(link.id)}
                    >
                      {link.reachable === false ? 'Read the copy' : 'copy kept'}
                    </button>
                  )}
                </div>

                <div className="row__acts">
                  <RowMenu
                    label={`Actions for ${link.label ?? link.title}`}
                    items={[
                      {
                        /*
                         * Watch something you already keep (D-65). The address
                         * was already here and had to be retyped into the Jobs
                         * form — the join between two of the three nouns.
                         */
                        label: 'Watch it for changes', icon: Icon.eye({ size: 15 }),
                        onSelect: () => create.open({ entity: 'watch', seed: { url: link.url } }),
                      },
                      {
                        /*
                         * Check this one now (D-62). The weekly sweep gets to it
                         * eventually and the route has existed since D-60 — with
                         * no button, which is the shape D-55 was written to stop.
                         */
                        label: checking === link.id ? 'Checking…' : 'Check it now',
                        icon: Icon.refresh({ size: 15 }),
                        disabled: checking === link.id,
                        onSelect: () => void checkOne(link.id),
                      },
                      {
                        label: (link.tags ?? []).length === 0 ? 'Add tags' : 'Edit tags',
                        icon: Icon.edit({ size: 15 }),
                        onSelect: () => {
                          setEditing(editing === link.id ? null : link.id);
                          setDraftTags((link.tags ?? []).join(', '));
                        },
                      },
                      {
                        /*
                         * Correct it, rather than delete and re-add (D-65).
                         * Disabled rather than hidden on a link that has not
                         * failed: a menu whose items move about between rows is
                         * a menu you have to read every time.
                         */
                        label: 'Fix the address', icon: Icon.link({ size: 15 }),
                        disabled: link.reachable !== false,
                        onSelect: () => { setFixing(link.id); setDraftUrl(link.url); },
                      },
                      {
                        label: 'Remove', icon: Icon.trash({ size: 15 }),
                        danger: true, separated: true,
                        onSelect: () => void remove(link.id),
                      },
                    ]}
                  />
                </div>

                {fixing === link.id && (
                  <input
                    className="clp-input clp-input--sm link-row__fix" type="url"
                    value={draftUrl} autoFocus
                    aria-label={`New address for ${link.label ?? link.title}`}
                    onChange={(e) => setDraftUrl(e.target.value)}
                    onBlur={() => void retarget(link.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void retarget(link.id);
                      if (e.key === 'Escape') setFixing(null);
                    }}
                  />
                )}

                {editing === link.id && (
                  <form
                    className="link-tag-form"
                    onSubmit={(e) => { e.preventDefault(); void saveTags(link.id); }}
                  >
                    {/* The vocabulary is right there in `allTags`, and the old
                        text box could not show it — which is how one idea ends
                        up filed under `infra`, `Infra` and `infrastructure`. */}
                    <TagPicker
                      label={`Tags for ${link.title}`}
                      value={parseTags(draftTags)}
                      known={allTags}
                      onChange={(tags) => setDraftTags(tags.join(', '))}
                    />
                    <div className="link-tag-form__acts">
                      <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
                        onClick={() => setEditing(null)}>Cancel</button>
                      <button className="clp-btn clp-btn--secondary clp-btn--sm" type="submit">Save</button>
                    </div>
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
