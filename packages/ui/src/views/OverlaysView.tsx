import { useState, type FormEvent, type ReactElement } from 'react';
import {
  DEFAULT_FRAME, OVERLAY_KINDS, OVERLAY_KIND_LABEL, OverlayContentSchema, contentFromLines, linesFromContent,
  type Overlay, type OverlayContent, type OverlayKind,
} from '@cleo/shared';
import { overlays as api } from '../api.js';
import { Icon } from '../design/icons.js';
import { Clip, IconAction, Meta, PageHead, RowMenu } from '../ui/controls.js';
import { Empty, Failed, Loading, useResource } from './shared.js';
import { useVisibleInterval } from '../visible-interval.js';
import '../overlays.css';

/**
 * Overlays (D-150): panels that sit over the owner's other windows.
 *
 * Made here or from chat ("create an overlay with a todo list…"), and kept:
 * this is where one is put back on the desktop, taken off it, edited, put
 * back in view after its monitor went away, or deleted. Moving, resizing and
 * transparency happen on the panel itself. The list refreshes while the
 * screen is visible, so a to-do ticked on the desktop is ticked here too.
 */

const PLACEHOLDER: Record<OverlayKind, string> = {
  todo: 'research tech\ntry to implement\n[x] something already done',
  list: 'One thing per line',
  metrics: 'CPU: 61 °C\nGPU: 55 °C',
  note: 'Anything; kept as typed.',
};

const HINT: Record<OverlayKind, string> = {
  todo: 'One to-do per line; "[x] " at the start marks one done. Ticked on the panel, it is ticked here.',
  list: 'One line each.',
  metrics: 'One "label: value" per line. A workflow can keep these up to date.',
  note: 'Shown as typed.',
};

function size(content: OverlayContent): string {
  switch (content.kind) {
    case 'todo': return `${content.items.length} item${content.items.length === 1 ? '' : 's'}`;
    case 'list': return `${content.items.length} item${content.items.length === 1 ? '' : 's'}`;
    case 'metrics': return `${content.rows.length} row${content.rows.length === 1 ? '' : 's'}`;
    case 'note': {
      const n = content.text ? content.text.split('\n').length : 0;
      return `${n} line${n === 1 ? '' : 's'}`;
    }
  }
}

/** Content from the box, or the sentence that says why it does not fit. */
function read(kind: OverlayKind, text: string): { content: OverlayContent } | { problem: string } {
  const parsed = OverlayContentSchema.safeParse(contentFromLines(kind, text));
  if (parsed.success) return { content: parsed.data };
  const issue = parsed.error.issues[0];
  return { problem: issue?.code === 'too_big' ? 'That is more than an overlay holds: fifty lines, two hundred characters each.' : `That does not fit: ${issue?.message ?? 'check the lines'}.` };
}

function Composer({ onMade, onCancel }: { onMade: (o: Overlay) => void; onCancel: () => void }): ReactElement {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<OverlayKind>('todo');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!title.trim()) { setProblem('Give it a title: it is the line along its top.'); return; }
    const got = read(kind, text);
    if ('problem' in got) { setProblem(got.problem); return; }
    setBusy(true);
    try {
      const { overlay } = await api.create({ title: title.trim(), content: got.content, open: true });
      onMade(overlay);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  }

  return (
    <form className="overlay-form" onSubmit={(e) => void make(e)} aria-label="New overlay">
      <div className="overlay-form__row">
        <label className="clp-field overlay-form__title"><span className="clp-field__label">Title</span>
          <input className="clp-input" aria-label="Title" value={title} maxLength={80} autoFocus
                 placeholder="Today" onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="clp-field"><span className="clp-field__label">Kind</span>
          <select className="clp-input" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as OverlayKind)}>
            {OVERLAY_KINDS.map((k) => <option key={k} value={k}>{OVERLAY_KIND_LABEL[k]}</option>)}
          </select></label>
      </div>
      <label className="clp-field"><span className="clp-field__label">What it shows</span>
        <textarea className="clp-input" aria-label="What it shows" rows={5} value={text}
                  placeholder={PLACEHOLDER[kind]} onChange={(e) => setText(e.target.value)} />
        <span className="clp-field__hint">{HINT[kind]}</span></label>
      {problem && <p className="clp-field__error" role="alert">{problem}</p>}
      <div className="overlay-form__actions">
        <button type="submit" className="clp-btn clp-btn--primary clp-btn--md" disabled={busy}>{busy ? 'Making…' : 'Make it'}</button>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--md" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Editor({ overlay, onSaved, onCancel }: { overlay: Overlay; onSaved: () => void; onCancel: () => void }): ReactElement {
  const kind = overlay.content.kind;
  const [title, setTitle] = useState(overlay.title);
  const [text, setText] = useState(linesFromContent(overlay.content));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!title.trim()) { setProblem('It needs a title.'); return; }
    const got = read(kind, text);
    if ('problem' in got) { setProblem(got.problem); return; }
    setBusy(true);
    try { await api.update(overlay.id, { title: title.trim(), content: got.content }); onSaved(); }
    catch (err) { setProblem(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }

  return (
    <form className="overlay-edit" onSubmit={(e) => void save(e)} aria-label={`Edit ${overlay.title}`}>
      <label className="clp-field"><span className="clp-field__label">Title</span>
        <input className="clp-input" aria-label="Title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="clp-field"><span className="clp-field__label">What it shows</span>
        <textarea className="clp-input" aria-label="What it shows" rows={Math.min(12, Math.max(4, text.split('\n').length + 1))}
                  value={text} onChange={(e) => setText(e.target.value)} />
        <span className="clp-field__hint">{HINT[kind]}</span></label>
      {problem && <p className="clp-field__error" role="alert">{problem}</p>}
      <div className="overlay-form__actions">
        <button type="submit" className="clp-btn clp-btn--primary clp-btn--md" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--md" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function OverlaysView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.list());
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // A to-do ticked on the desktop shows here without a reload.
  useVisibleInterval(() => { if (!editing && !composing) reload(); }, 4_000);

  async function act(what: () => Promise<unknown>, said?: string): Promise<void> {
    try { await what(); if (said) setNote(said); reload(); }
    catch (err) { setNote(err instanceof Error ? err.message : String(err)); }
  }

  const list = data?.overlays ?? [];

  return (
    <section className="page">
      <PageHead
        title="Overlays"
        info="Small panels over your other windows: a to-do list, a note, a list, or numbers a workflow keeps up to date. Drag one by its title, resize it from the corner, and make it see-through with the bar on its title or Ctrl and the wheel. Closing one keeps it here."
      >
        <IconAction label="New overlay" icon={Icon.plus({ size: 16 })} on={composing}
                    onSelect={() => { setComposing((c) => !c); setEditing(null); }} />
      </PageHead>

      {data && !data.available && (
        <p className="clp-field__hint">Overlays are drawn on Windows. Here they are kept, and shown on the PC that runs Cleopatra.</p>
      )}
      {note && <p className="clp-field__hint" role="status">{note}</p>}
      {composing && (
        <Composer
          onCancel={() => setComposing(false)}
          onMade={(o) => { setComposing(false); setNote(`${o.title} is on the desktop.`); reload(); }}
        />
      )}
      {loading && <Loading rows={3} />}
      {error && <Failed reason={error} />}
      {data && list.length === 0 && !composing && (
        <Empty title="No overlays yet" mark="lotus" action={{ label: 'Make one', onSelect: () => setComposing(true) }}>
          Say “create an overlay with a todo list: research tech, try to implement” in Chat, or make one here.
          It sits over your other windows until you close it, and waits here until you want it back.
        </Empty>
      )}
      {list.length > 0 && (
        <ul className="rows" aria-label="Overlays">
          {list.map((o) => (
            <li key={o.id} className="overlay-item">
              <div className="row">
                <button type="button" className="row__open row__main" aria-expanded={editing === o.id}
                        onClick={() => { setEditing(editing === o.id ? null : o.id); setComposing(false); }}>
                  <span className="row__title"><Clip>{o.title}</Clip></span>
                  <span className="row__sub">
                    {OVERLAY_KIND_LABEL[o.content.kind]} · {size(o.content)} · {o.open ? 'on the desktop' : 'closed'}
                  </span>
                </button>
                <div className="row__meta">
                  <Meta tone="quiet" num>{Math.round(o.frame.opacity * 100)}% opacity</Meta>
                  <Meta tone="quiet" num>{o.frame.width}×{o.frame.height}</Meta>
                </div>
                <div className="row__acts">
                  <IconAction label={o.open ? `Hide ${o.title}` : `Show ${o.title}`} icon={Icon.eye({ size: 15 })} on={o.open}
                              onSelect={() => void act(() => api.update(o.id, { open: !o.open }))} />
                  <RowMenu label={`Actions for ${o.title}`} items={[
                    { label: 'Edit', icon: Icon.edit({ size: 15 }), onSelect: () => { setEditing(o.id); setComposing(false); } },
                    { label: 'Put it back in view', icon: Icon.overlay({ size: 15 }),
                      onSelect: () => void act(() => api.update(o.id, { frame: { ...DEFAULT_FRAME, opacity: o.frame.opacity }, open: true }), `${o.title} is back at the top left of the main screen.`) },
                    { label: 'Delete', icon: Icon.trash({ size: 15 }), danger: true, separated: true,
                      onSelect: () => {
                        if (window.confirm(`Delete the overlay "${o.title}"? It leaves the desktop and this list.`)) {
                          void act(() => api.remove(o.id), `${o.title} deleted.`);
                        }
                      } },
                  ]} />
                </div>
              </div>
              {editing === o.id && (
                <Editor overlay={o} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
