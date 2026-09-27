import { useState, type ReactElement } from 'react';
import { library, type Artifact } from '../api.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';
import { PinButton } from '../pins.js';
import { highlights as highlightsApi, notes } from '../api.js';
import { IconAction, PageHead } from '../ui/controls.js';
import { Icon } from '../design/icons.js';

/**
 * The Library — everything she has made or kept that you can open (D-49).
 *
 * Files lived in the workspace and in `tool-runs/` and were listed in neither.
 * The only way to find something she had produced was to know the path and open
 * a file manager, which makes a workspace that produces write-only work.
 *
 * ## It opens in your editor, not in here
 *
 * Clicking a row hands the file to the operating system. Rendering documents in
 * the dashboard would mean a viewer per format — and every one of those viewers
 * is a place where file content reaches a page holding a live session. What the
 * row carries instead is enough to decide *whether* to open it: how big, how
 * many rows or lines, and when it last changed.
 */

const KIND_LABEL: Record<Artifact['kind'], string> = {
  document: 'Document',
  table: 'Table',
  data: 'Data',
  image: 'Image',
  archive: 'Archive',
  other: 'File',
};

/** Marks drawn here, never an icon fetched from anywhere. */
const KIND_MARK: Record<Artifact['kind'], string> = {
  document: '▤', table: '▦', data: '◫', image: '◈', archive: '▣', other: '▪',
};

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Passages waiting to be seen again (ledger #117).
 *
 * At the top of the Library, and gone the moment the queue is empty — which is
 * most days. A review panel that is always present, usually saying "nothing
 * today", is the one people stop looking at.
 *
 * Two answers only. "Still worth having" moves it up a box so the next wait is
 * longer; "done with this" stops the queue without deleting what was written.
 * A five-point difficulty grade would be asking the owner to score a recall
 * they were not attempting.
 */
function Resurfaced(): ReactElement | null {
  const { data, reload } = useResource(() => highlightsApi.due());
  const [busy, setBusy] = useState<string | null>(null);
  /** Which answer has been revealed. Revealing is a separate press (D-112). */
  const [shown, setShown] = useState<string | null>(null);

  const waiting = data?.due ?? [];
  if (waiting.length === 0) return null;

  async function answer(id: string, verb: 'keep' | 'retire' | 'knew' | 'forgot'): Promise<void> {
    setBusy(id);
    try {
      await highlightsApi.answer(id, verb);
      reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="resurfaced">
      <span className="clp-caps">
        Kept a while ago{data && data.waiting > waiting.length ? ` · ${data.waiting} waiting` : ''}
      </span>
      {waiting.map((h) => (
        <blockquote className="resurfaced__item" key={h.id}>
          {/**
            * Asked, when there is a fair question in it (D-112).
            *
            * The box used to advance on having been *looked at*, so a passage
            * forgotten completely climbed to the sixty-day interval by being
            * scrolled past six times. Revealing is a separate press from
            * answering, because a blank you have already seen the answer to is
            * not a recall.
            */}
          {h.asked && shown !== h.id ? (
            <>
              <p className="resurfaced__text">{h.asked.shown}</p>
              <div className="resurfaced__actions">
                <span className="resurfaced__from clp-num">{h.sourceRef.split(/[\/]/).at(-1)}</span>
                <button
                  type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  onClick={() => setShown(h.id)}
                >
                  Show me
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="resurfaced__text">{h.text}</p>
              {h.note && <p className="resurfaced__note">{h.note}</p>}
              <div className="resurfaced__actions">
                <span className="resurfaced__from clp-num">{h.sourceRef.split(/[\/]/).at(-1)}</span>
                {h.asked && shown === h.id ? (
                  <>
                    <button
                      type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                      disabled={busy === h.id} onClick={() => void answer(h.id, 'knew')}
                    >
                      I knew it
                    </button>
                    <button
                      type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                      disabled={busy === h.id} onClick={() => void answer(h.id, 'forgot')}
                    >
                      I did not
                    </button>
                  </>
                ) : (
                  <button
                    type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                    disabled={busy === h.id} onClick={() => void answer(h.id, 'keep')}
                  >
                    Still worth having
                  </button>
                )}
                <button
                  type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  disabled={busy === h.id} onClick={() => void answer(h.id, 'retire')}
                >
                  Done with this
                </button>
              </div>
            </>
          )}
        </blockquote>
      ))}
    </section>
  );
}

/**
 * The shape of what is written down, and a way to walk it (D-97).
 *
 * `[[wiki links]]` have been parsed since ledger #113, the graph has been
 * derived on every request since, and it has been rendered nowhere — the
 * backlink, the thing the parser exists for, was never once on a screen.
 *
 * ## Not a hairball
 *
 * The obvious build is a force-directed cloud of dots. At forty notes it is
 * pretty and tells you nothing; at four hundred it is a grey disc. What the
 * survey actually asked for is *navigate by connection rather than by search* —
 * and that is a neighbourhood: one note in the middle, what points at it, what
 * it points at, every name a button that re-centres. Two clicks of that answers
 * questions a picture of the whole graph never does.
 *
 * ## The broken links are the point
 *
 * A link written before its note is how these tools are used, so a dangling
 * `[[…]]` is usually an intention. There is no other way to find the ones you
 * never got back to, and unlike the rest of this panel it is a list you can act
 * on.
 *
 * Loaded only when the panel is opened: the graph reads up to 500 files off
 * disk, and the Library list should not pay for it on every visit.
 */
function Connections(): ReactElement | null {
  const [open, setOpen] = useState(false);
  const { data, error, loading } = useResource(
    () => (open ? notes.graph() : Promise.resolve(null)),
    [open],
  );
  const [at, setAt] = useState<string | null>(null);

  const all = data?.notes ?? [];
  const centre = at ?? data?.hubs[0]?.name ?? all[0]?.name ?? null;
  const here = all.find((n) => n.name === centre) ?? null;

  /** Unique and sorted: a note linked three times is one neighbour, not three. */
  const unique = (names: string[]): string[] => [...new Set(names)].sort();

  const walk = (name: string): ReactElement => (
    <button
      type="button" key={name} className="clp-chip note-web__step"
      onClick={() => setAt(name)}
      // A name nothing exists for is still walkable — its neighbourhood is the
      // list of notes waiting on it, which is exactly what you want to see.
      aria-label={`Show what connects to ${name}`}
    >
      {name}
      {!all.find((n) => n.name === name)?.exists && (
        <span className="note-web__ghost" aria-hidden="true"> ?</span>
      )}
    </button>
  );

  return (
    <section className="clp-card note-web">
      <details onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="note-web__open">How the notes connect</summary>

        {loading && <Loading rows={2} />}
        {error && <Failed reason={error} />}

        {data && all.length === 0 && (
          <p className="note-web__none">
            Nothing refers to anything yet. Write <code>[[the name of a note]]</code>
            {' '}in one and it becomes a connection — and this shows you the reverse,
            which is the direction nobody writes by hand.
          </p>
        )}

        {data && all.length > 0 && (
          <>
            <p className="note-web__count clp-num">
              {all.length} of {data.files} connected
              {data.orphans.length > 0 && ` · ${data.orphans.length} on their own`}
            </p>

            {here && (
              <div className="note-web__here">
                <div className="note-web__side">
                  <span className="clp-caps">Points here</span>
                  {here.incoming.length === 0
                    ? <span className="note-web__empty">Nothing yet</span>
                    : unique(here.incoming).map(walk)}
                </div>

                <div className="note-web__centre">
                  <span className="note-web__name">{here.name}</span>
                  {!here.exists && (
                    <span className="note-web__unwritten">not written yet</span>
                  )}
                </div>

                <div className="note-web__side">
                  <span className="clp-caps">Points at</span>
                  {here.outgoing.length === 0
                    ? <span className="note-web__empty">Nothing yet</span>
                    : unique(here.outgoing).map(walk)}
                </div>
              </div>
            )}

            {data.hubs.length > 0 && (
              <div className="note-web__row">
                <span className="clp-caps">Most referred to</span>
                <div className="note-web__chips">{data.hubs.map((h) => walk(h.name))}</div>
              </div>
            )}

            {data.broken.length > 0 && (
              <div className="note-web__row">
                <span className="clp-caps">Linked but never written</span>
                <ul className="note-web__broken">
                  {data.broken.map((b) => (
                    <li key={b.name}>
                      <span className="note-web__broken-name">{b.name}</span>
                      <span className="note-web__broken-from clp-num">
                        wanted by {b.from.join(', ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </details>
    </section>
  );
}

/**
 * Tidying: the same thing twice, and pictures worth reading again
 * (D-114, D-115).
 *
 * **It proposes and never removes.** A file wrongly called a duplicate and
 * deleted is unrecoverable, and the whole argument for the Library is that it
 * is where things are safe — so this lists candidates and the existing armed
 * delete (D-58) stays the only way anything goes.
 *
 * `certain` means identical text, which several thousand characters do not
 * coincide into. Everything else is worth a look and says so.
 */
function Tidy({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement | null {
  const { data, loading } = useResource(
    () => (open ? library.duplicates() : Promise.resolve({ duplicates: [] })),
    [open],
  );

  // Asked for from the header now (owner report, round 3): a lone button
  // above the list sat out of line with everything round it.
  if (!open) return null;

  const found = data?.duplicates ?? [];

  return (
    <section className="clp-card tidy">
      <div className="tidy__head">
        <span className="clp-caps">Kept more than once</span>
        <IconAction label="Close" icon={Icon.close({ size: 15 })} onSelect={onClose} />
      </div>

      {loading && <Loading rows={2} />}

      {!loading && found.length === 0 && (
        <p className="tidy__none">Nothing looks like a copy of anything else.</p>
      )}

      {found.map((group) => (
        <div className="tidy__group" key={group.paths.join('|')}>
          <span className={`clp-badge tidy__sure tidy__sure--${group.sure}`}>
            {group.sure === 'certain' ? 'the same' : 'worth a look'}
          </span>
          <span className="tidy__why">{group.why}</span>
          <ul className="tidy__paths">
            {group.paths.map((p) => <li key={p} className="clp-num">{p}</li>)}
          </ul>
        </div>
      ))}

      {found.length > 0 && (
        // Said out loud: a tidying tool that offers a delete-all is one that
        // eventually takes somebody's only copy of something.
        <p className="tidy__none">
          Nothing is removed from here. Delete the one you do not want from its
          own row above.
        </p>
      )}
    </section>
  );
}

export function LibraryView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => library.list());
  const [filter, setFilter] = useState('');
  // Looking for things kept twice, asked for from the header (round 3).
  const [tidying, setTidying] = useState(false);
  const [kind, setKind] = useState<Artifact['kind'] | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  /** Which row is one click from being removed, and which is going (D-58). */
  const [armed, setArmed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  /** Source and path together: two roots can hold the same relative path. */
  function key(a: { source: string; path: string }): string {
    return `${a.source}/${a.path}`;
  }

  async function remove(artifact: { source: string; path: string }): Promise<void> {
    if (armed !== key(artifact)) { setArmed(key(artifact)); return; }
    setArmed(null);
    setRemoving(key(artifact));
    try {
      await library.remove(artifact.source, artifact.path);
      reload();
    } finally {
      setRemoving(null);
    }
  }
  const [problem, setProblem] = useState<string | null>(null);

  const all = data?.artifacts ?? [];
  const kinds = [...new Set(all.map((a) => a.kind))];

  const needle = filter.trim().toLowerCase();
  const shown = all.filter((a) => {
    if (kind && a.kind !== kind) return false;
    if (!needle) return true;
    return `${a.name} ${a.path} ${a.extension}`.toLowerCase().includes(needle);
  });

  async function open(artifact: Artifact): Promise<void> {
    setOpening(artifact.path);
    setProblem(null);
    try {
      await library.open({ path: artifact.path, source: artifact.source });
    } catch (err) {
      /**
       * Said out loud rather than swallowed. "I clicked and nothing happened"
       * is the one outcome a launcher must never produce silently — the file
       * may be locked, gone, or have no handler registered.
       */
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(null);
    }
  }

  if (loading) return <Loading rows={5} />;
  if (error) return <Failed reason={error} />;

  return (
    <section className="stack">
      {/* The title first, like every other screen (screen review,
          2026-09-26): the three sections below sat above it. */}
      <PageHead
        title="Library"
        info={
          <>
            Everything Cleo has written or produced. Opens in whatever you
            normally use — it does not try to be a document viewer.
          </>
        }
      >
        <IconAction label="Look for things kept twice" icon={Icon.copy({ size: 16 })} below on={tidying} onSelect={() => setTidying((t) => !t)} />
        <IconAction label="Refresh" icon={Icon.refresh({ size: 16 })} below onSelect={reload} />
      </PageHead>
      {/* Above the list, and absent on the many days the queue is empty
          (ledger #117). */}
      <Resurfaced />
      <Connections />
      <Tidy open={tidying} onClose={() => setTidying(false)} />

      {problem && <p className="clp-field__error">{problem}</p>}

      {all.length > 0 && (
        <div className="link-filters">
          <input
            className="clp-input link-filters__text" type="search" value={filter}
            placeholder="Filter by name or extension" aria-label="Filter artifacts"
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="link-filters__tags" role="group" aria-label="Filter by kind">
            {kinds.map((k) => (
              <button key={k} type="button"
                      className={`clp-chip ${kind === k ? 'clp-chip--on' : ''}`}
                      aria-pressed={kind === k}
                      onClick={() => setKind(kind === k ? null : k)}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {(needle || kind) && (
            <span className="link-filters__count clp-num">{shown.length} of {all.length}</span>
          )}
        </div>
      )}

      {all.length === 0 ? (
        <Empty title="Nothing here yet">
          Anything Cleo writes to the workspace, and anything a tool produces,
          appears here. Ask for something to be written down, or run a tool that makes
          a file.
        </Empty>
      ) : shown.length === 0 ? (
        <Empty
          title="Nothing matches that"
          action={{ label: 'Clear the filter', onSelect: () => { setFilter(''); setKind(null); } }}
        >
          No artifact matches the current filter.
        </Empty>
      ) : (
        <ul className="stack artifact-list">
          {shown.map((artifact) => (
            <li className="artifact-row" key={`${artifact.source}/${artifact.path}`}>
              {/* One row: the file, where it is kept, and its two actions,
                  all inside one border and on one line (owner report, round
                  3); the pin and the × sat outside the card, out of line. */}
              <button
                type="button"
                className="artifact"
                disabled={opening === artifact.path}
                onClick={() => void open(artifact)}
                title={`Open ${artifact.name}`}
              >
                <span className="artifact__mark" aria-hidden="true">{KIND_MARK[artifact.kind]}</span>

                <span className="artifact__body">
                  <span className="artifact__name">{artifact.name}</span>
                  <span className="artifact__facts clp-num">
                    {size(artifact.bytes)}
                    {artifact.describes && <> · {artifact.describes}</>}
                    {' · '}{relative(artifact.modifiedAt)}
                  </span>
                  {/* The folder it is in, when it is in one — a bare filename is
                      ambiguous the moment two tools write `out.csv`. */}
                  {artifact.path !== artifact.name && (
                    <span className="artifact__path clp-num">{artifact.path}</span>
                  )}
                </span>

                <span className="artifact__source">
                  {artifact.source === 'tool-runs' ? 'tool' : 'workspace'}
                </span>
              </button>
              <span className="artifact__acts">

              {/*
                * Removing one (D-58).
                *
                * Two steps rather than a confirm dialog: a modal would block the
                * page, and this is a file the owner can see the name of. The
                * armed state falls back on its own if they look away, so a
                * half-pressed delete does not sit there waiting to catch them.
                */}
              {/* The Library is one of the three places things are kept, and
                  was one of the three you could not pin from (D-72). */}
              <PinButton pin={{ kind: 'artifact', label: artifact.name, href: '#/library' }} />
              <button
                type="button"
                className={`clp-iconbtn clp-iconbtn--sm clp-iconbtn--ghost artifact__remove${armed === key(artifact) ? ' is-armed' : ''}`}
                aria-label={armed === key(artifact)
                  ? `Confirm removing ${artifact.name}`
                  : `Remove ${artifact.name}`}
                disabled={removing === key(artifact)}
                onClick={() => void remove(artifact)}
                onBlur={() => setArmed(null)}
              >
                {armed === key(artifact) ? 'Remove?' : Icon.trash({ size: 15 })}
              </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
