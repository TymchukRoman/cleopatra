import { useState, type ReactElement } from 'react';
import { library, type Artifact } from '../api.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';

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

export function LibraryView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => library.list());
  const [filter, setFilter] = useState('');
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
      <header className="view__head">
        <div>
          <h2 className="view__title">Library</h2>
          <p className="view__lede">
            Everything she has written or produced. Opens in whatever you normally
            use — she does not try to be a document viewer.
          </p>
        </div>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={reload}>
          Refresh
        </button>
      </header>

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
          Anything she writes to her workspace, and anything a tool produces,
          appears here. Ask her to write something down, or run a tool that makes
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
              <button
                type="button"
                className="clp-card artifact"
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

                <span className="artifact__source clp-caps">
                  {artifact.source === 'tool-runs' ? 'tool' : 'workspace'}
                </span>
              </button>

              {/*
                * Removing one (D-58).
                *
                * Two steps rather than a confirm dialog: a modal would block the
                * page, and this is a file the owner can see the name of. The
                * armed state falls back on its own if they look away, so a
                * half-pressed delete does not sit there waiting to catch them.
                */}
              <button
                type="button"
                className={`link-remove artifact__remove${armed === key(artifact) ? ' is-armed' : ''}`}
                aria-label={armed === key(artifact)
                  ? `Confirm removing ${artifact.name}`
                  : `Remove ${artifact.name}`}
                disabled={removing === key(artifact)}
                onClick={() => void remove(artifact)}
                onBlur={() => setArmed(null)}
              >
                {armed === key(artifact) ? 'Remove?' : '×'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
