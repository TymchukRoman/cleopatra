import { useEffect, useState, type ReactElement } from 'react';
import { find, type SearchKind, type SearchResult } from '../api.js';
import { Icon } from '../design/icons.js';
import { Loading, Empty, Failed, relative } from './shared.js';

/**
 * One query across everything the owner keeps (D-49).
 *
 * There was no search anywhere. Every screen was reverse-chronological-or-
 * nothing, and ⌘K filtered the same twelve destinations already listed down the
 * side. A workspace whose answer to "where did I put that" is "scroll" quietly
 * stops being used for anything you might need back — which is most of what a
 * workspace is for.
 *
 * ## Substring, not a query language
 *
 * "How do I search for a phrase" is a question a personal workspace should never
 * make anyone ask, and every operator is a thing to learn before the box works.
 * Two characters minimum, case-insensitive, everything else is the server's
 * problem.
 *
 * ## Ranked by recency, deliberately
 *
 * Relevance scoring over one person's own record would be ceremony. What you are
 * looking for is nearly always something you touched recently, and a result list
 * that reorders itself on a scoring function nobody can see is one you stop
 * trusting to be complete.
 */

const KINDS: { id: SearchKind; label: string }[] = [
  { id: 'link', label: 'Links' },
  { id: 'memory', label: 'Memory' },
  { id: 'conversation', label: 'Chats' },
  { id: 'activity', label: 'Activity' },
  { id: 'tool', label: 'Tools' },
  { id: 'automation', label: 'Automations' },
  { id: 'watch', label: 'Watches' },
  { id: 'audit', label: 'Ledger' },
  // The places things are kept, now that the box actually reaches them (D-55).
  { id: 'artifact', label: 'Library' },
  { id: 'digest', label: 'Mornings' },
  { id: 'project', label: 'Project' },
  { id: 'repo', label: 'Repo' },
  { id: 'endpoint', label: 'Endpoint' },
];

const KIND_LABEL: Record<SearchKind, string> = {
  link: 'Link', memory: 'Memory', conversation: 'Chat', activity: 'Activity',
  tool: 'Tool', automation: 'Automation', watch: 'Watch', audit: 'Ledger', task: 'Reminder',
  artifact: 'Library', digest: 'Morning', project: 'Project', repo: 'Repo', endpoint: 'Endpoint',
};

/** The query in the hash, so a search survives a reload and can be linked to. */
function queryFromHash(): string {
  const [, tail] = window.location.hash.replace(/^#\/?/, '').split('/');
  return tail ? decodeURIComponent(tail) : '';
}

export function SearchView(): ReactElement {
  const [query, setQuery] = useState(queryFromHash);
  const [kinds, setKinds] = useState<SearchKind[]>([]);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  /**
   * Debounced, because this fans out over eight tables on every keystroke.
   *
   * 180ms is under the threshold where typing feels like it is waiting and well
   * above the rate at which a fast typist would fire a request per character.
   */
  useEffect(() => {
    const trimmed = query.trim();
    window.location.hash = trimmed ? `#/search/${encodeURIComponent(trimmed)}` : '#/search';

    if (trimmed.length < 2) {
      setResults(null);
      setError(null);
      return;
    }

    let live = true;
    setLoading(true);
    const timer = setTimeout(() => {
      find.search(trimmed, kinds.length ? kinds : undefined)
        .then((r) => { if (live) { setResults(r.results); setError(null); } })
        .catch((e: unknown) => {
          if (live) setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => { if (live) setLoading(false); });
    }, 180);

    return () => { live = false; clearTimeout(timer); };
  }, [query, kinds]);

  function toggleKind(kind: SearchKind): void {
    setKinds((current) => current.includes(kind)
      ? current.filter((k) => k !== kind)
      : [...current, kind]);
  }

  return (
    <section className="stack">
      <header className="view__head">
        <div>
          <h2 className="view__title">Search</h2>
          <p className="view__lede">
            Everything she keeps, in one query — links, memory, chats, tools,
            automations, watches and the ledger.
          </p>
        </div>
      </header>

      <div className="clp-card search">
        <label className="clp-field">
          <span className="clp-field__label">What are you looking for?</span>
          <input className="clp-input search__input" type="search" autoFocus
                 value={query} placeholder="A word, a name, part of a URL…"
                 onChange={(e) => setQuery(e.target.value)} />
        </label>

        {/*
          * Filters that narrow rather than switch. Nothing selected means
          * everything, which is what someone who has just typed a word wants —
          * making them pick a drawer first is making them already know the answer.
          */}
        <div className="search__kinds" role="group" aria-label="Narrow by kind">
          {KINDS.map((kind) => (
            <button key={kind.id} type="button"
                    className={`clp-chip ${kinds.includes(kind.id) ? 'clp-chip--on' : ''}`}
                    aria-pressed={kinds.includes(kind.id)}
                    onClick={() => toggleKind(kind.id)}>
              {kind.label}
            </button>
          ))}
          {kinds.length > 0 && (
            <button type="button" className="clp-btn clp-btn--ghost search__clear"
                    onClick={() => setKinds([])}>
              Clear
            </button>
          )}
        </div>
      </div>

      {error && <Failed reason={error} />}
      {loading && !results && <Loading rows={4} />}

      {query.trim().length < 2 ? (
        <Empty title="Type at least two characters">
          One box over every drawer. Try a service name, part of an address, or a
          word you remember writing down.
        </Empty>
      ) : results && results.length === 0 && !loading ? (
        <Empty title={`Nothing matches “${query.trim()}”`}>
          Quarantined memory is never searched — it is derived from pages she did
          not write, and showing it here would give a hostile page a second
          audience.
        </Empty>
      ) : results ? (
        <ul className="stack search__results">
          {results.map((result, i) => (
            <li key={i} className="clp-card search__result">
              <div className="search__result-head">
                <span className="clp-badge">{KIND_LABEL[result.kind]}</span>
                {result.href ? (
                  <a className="search__result-title" href={result.href}>{result.title}</a>
                ) : (
                  // Honest about having nowhere to go. A dead link that looks
                  // live is worse than plain text.
                  <span className="search__result-title search__result-title--flat">
                    {result.title}
                  </span>
                )}
                <span className="search__result-when">{relative(result.at)}</span>
              </div>
              <p className="search__result-snippet">{result.snippet}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
