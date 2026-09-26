import { useState, type ReactElement } from 'react';
import { links as api, type LinkRecord } from '../api.js';

/**
 * The navigation hub on the Links screen (round 2): the owner's first ask
 * was "links filtering, automated creation, open all". Filtering was there;
 * this is the rest. Opening goes through the gateway, because a page may
 * open only one window per click and "open all" opened one and blocked the rest.
 */

export type LinkSort = 'kept' | 'used' | 'recent' | 'name';

/** The same list in another order; `kept` leaves it as the gateway sent it. */
export function sortLinks<T extends Pick<LinkRecord, 'title' | 'label'> & { opens?: number; lastOpenedAt?: string | null }>(links: T[], sort: LinkSort): T[] {
  const byName = (a: T, b: T): number => (a.label ?? a.title).localeCompare(b.label ?? b.title);
  switch (sort) {
    case 'kept': return links;
    case 'used': return [...links].sort((a, b) => (b.opens ?? 0) - (a.opens ?? 0) || byName(a, b));
    case 'recent': return [...links].sort((a, b) => (b.lastOpenedAt ?? '').localeCompare(a.lastOpenedAt ?? '') || byName(a, b));
    case 'name': return [...links].sort(byName);
  }
}

/** The categories a link may be filed under; the gateway refuses any other. */
export const LINK_CATEGORIES = [
  'dev', 'docs', 'ai', 'infra', 'design', 'work', 'reference',
  'finance', 'media', 'social', 'shopping', 'personal', 'unsorted',
] as const;

/** Most in one press; the gateway refuses more. */
export const OPEN_AT_ONCE = 30;

async function openAll(ids: string[], onProblem: (text: string) => void): Promise<void> {
  try {
    const out = await api.open(ids);
    if (out.missing.length > 0) onProblem(`${out.missing.length} of them could not be opened.`);
  } catch (err) {
    onProblem(err instanceof Error ? err.message : String(err));
  }
}

export function GroupOpen({ ids, onProblem }: { ids: string[]; onProblem: (text: string) => void }): ReactElement | null {
  if (ids.length < 2 || ids.length > OPEN_AT_ONCE) return null;
  return (
    <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm links-group__open"
            title="Opens each in your default browser" onClick={() => void openAll(ids, onProblem)}>
      {`Open all ${ids.length}`}
    </button>
  );
}

/** File a link, or correct the category the model guessed. */
export function CategoryPicker({ id, category, onChanged, onProblem }: {
  id: string; category: string; onChanged: () => void; onProblem: (text: string) => void;
}): ReactElement {
  return (
    <select className="clp-input clp-input--sm hub-category" aria-label="File under" value={category}
            onChange={(e) => {
              api.setCategory(id, e.target.value).then(onChanged, (err: unknown) => onProblem(err instanceof Error ? err.message : String(err)));
            }}>
      {LINK_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}

export function LinkHubBar({ shown, sort, onSort, onChanged, onProblem }: {
  shown: { id: string }[];
  sort: LinkSort;
  onSort: (sort: LinkSort) => void;
  onChanged: () => void;
  onProblem: (text: string) => void;
}): ReactElement {
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function importNow(): Promise<void> {
    if (!text.trim() || busy) return;
    setBusy(true); setNote(null);
    try {
      const out = await api.import(text, tags.trim() || undefined);
      setNote(`Kept ${out.added} new${out.skipped > 0 ? `; ${out.skipped} you had already` : ''}. They are under "unsorted" until you file them.`);
      setText('');
      onChanged();
    } catch (err) {
      onProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="links-hub" role="toolbar" aria-label="Links">
        <select className="clp-input clp-input--sm links-hub__sort" aria-label="Sort links" value={sort} onChange={(e) => onSort(e.target.value as LinkSort)}>
          <option value="kept">By category</option>
          <option value="used">Most used first</option>
          <option value="recent">Opened lately first</option>
          <option value="name">By name</option>
        </select>
        {shown.length >= 2 && shown.length <= OPEN_AT_ONCE && (
          <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" title="Opens each in your default browser"
                  onClick={() => void openAll(shown.map((l) => l.id), onProblem)}>
            {`Open all ${shown.length} shown`}
          </button>
        )}
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" aria-expanded={importing} onClick={() => setImporting((v) => !v)}>
          Import
        </button>
        {note && <span className="clp-field__hint" role="status">{note}</span>}
      </div>
      {importing && (
        <div className="links-hub__import">
          <label className="clp-field">
            <span className="clp-field__label">Bookmarks or addresses</span>
            <textarea className="clp-input wf-mono" value={text} aria-label="Bookmarks or addresses"
                      placeholder="Paste a list of addresses, or choose your browser's bookmark export below"
                      onChange={(e) => setText(e.target.value)} />
          </label>
          <input className="clp-input" type="file" accept=".html,.htm,.txt" aria-label="A bookmark file"
                 onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then(setText); }} />
          <label className="clp-field">
            <span className="clp-field__label">Tags for all of them</span>
            <input className="clp-input" value={tags} placeholder="optional, comma separated" onChange={(e) => setTags(e.target.value)} />
          </label>
          <div>
            <button type="button" className="clp-btn clp-btn--primary clp-btn--sm" disabled={busy || !text.trim()} onClick={() => void importNow()}>
              {busy ? 'Keeping…' : 'Keep them'}
            </button>
            <span className="clp-field__hint"> Folders become tags. Nothing is fetched now; they are kept unsorted.</span>
          </div>
        </div>
      )}
    </>
  );
}
