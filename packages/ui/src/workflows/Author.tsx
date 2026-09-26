import { useEffect, useRef, useState, type ReactElement } from 'react';
import { workflows as api, endpoints as endpointsApi, type DraftView } from '../api.js';
import { Meta } from '../ui/controls.js';

/**
 * The workflow author on screen (D-151, spec §8): a box to describe a new
 * workflow or change the one on the canvas, and a note of what came back.
 * Nothing here saves. A draft goes to the editor; the editor's Save is the
 * one door, and it registers the endpoints a draft proposes first.
 */

const POLL_MS = 1_500;

export function DraftComposer({ mode, name, spec, onReady, onClose, onStarted }: {
  mode: 'create' | 'change';
  /** The workflow being changed. */
  name?: string;
  /** The editor's current draft, read when the box is submitted. */
  spec?: () => unknown;
  onReady: (draft: DraftView) => void;
  onClose?: () => void;
  /** A draft was asked for: it goes on if the box closes (round 3). */
  onStarted?: () => void;
}): ReactElement {
  const [prompt, setPrompt] = useState('');
  const [draft, setDraft] = useState<DraftView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // A draft made while this box was closed or the screen was elsewhere
  // (review, 2026-09-26): picked up if still going, offered if ready.
  const [waiting, setWaiting] = useState<DraftView | null>(null);
  const ready = useRef(onReady); ready.current = onReady;
  const working = draft?.status === 'working';

  useEffect(() => {
    let alive = true;
    void api.drafts.latest(mode === 'change' ? name : undefined).then(({ draft: found }) => {
      if (!alive || !found) return;
      if (found.status === 'working') setDraft(found);
      else if (found.status === 'ready') setWaiting(found);
    }, () => {});
    return () => { alive = false; };
  }, [mode, name]);

  async function openWaiting(): Promise<void> {
    if (!waiting) return;
    try {
      const { draft: taken } = await api.drafts.get(waiting.id);
      setWaiting(null);
      ready.current(taken);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); setWaiting(null); }
  }

  // Look again while it is being made; a minute or three on the local model.
  useEffect(() => {
    if (!draft || draft.status !== 'working') return;
    let alive = true;
    const timer = setTimeout(() => {
      void api.drafts.get(draft.id).then(({ draft: next }) => {
        if (!alive) return;
        setDraft(next);
        if (next.status === 'ready') ready.current(next);
        else if (next.status === 'failed') setError(next.error ?? 'It could not draft that.');
      }, (err: unknown) => { if (alive) { setError(err instanceof Error ? err.message : String(err)); setDraft(null); } });
    }, POLL_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [draft]);

  useEffect(() => {
    if (!working) return;
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(tick);
  }, [working]);

  async function submit(): Promise<void> {
    if (!prompt.trim() || working) return;
    setError(null);
    try {
      const { draft: started } = await api.drafts.start({ prompt: prompt.trim(), ...(mode === 'change' ? { name, spec: spec?.() } : {}) });
      setNow(Date.now());
      setDraft(started);
      onStarted?.();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }

  async function stop(): Promise<void> {
    if (!draft) return;
    await api.drafts.stop(draft.id).catch(() => {});
    setDraft(null);
    setError('Stopped. Nothing changed.');
  }

  const question = mode === 'create' ? 'What should it do?' : 'What should change?';
  const seconds = draft ? Math.max(0, Math.round((now - Date.parse(draft.startedAt)) / 1000)) : 0;
  return (
    <div className="wf-author" role="group" aria-label={mode === 'create' ? 'Describe a workflow' : 'Change with AI'}>
      <label className="clp-field">
        <span className="clp-field__label">{question}</span>
        <textarea className="clp-input" rows={3} maxLength={2_000} value={prompt} aria-label={question} disabled={working}
                  placeholder={mode === 'create'
                    ? 'Check the music charts every morning and send me the top 10 songs'
                    : 'This runs too often, make it once a week'}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } }} />
        <span className="clp-field__hint">
          {mode === 'create'
            ? 'Cleo drafts it and opens it for you to look over; nothing is saved until you save. What you leave open gets a sensible default, listed on the draft.'
            : 'Cleo changes what is on the canvas as one step you can undo; nothing is saved until you save.'}
        </span>
      </label>
      <div className="wf-author__acts">
        {working ? (
          <>
            <span className="clp-field__hint" role="status">{draft.steps.at(-1) ?? 'Starting'} · {seconds}s</span>
            <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => void stop()}>Stop</button>
          </>
        ) : (
          <>
            <button type="button" className="clp-btn clp-btn--primary clp-btn--sm" disabled={!prompt.trim()} onClick={() => void submit()}>
              {mode === 'create' ? 'Draft it' : 'Change it'}
            </button>
            {onClose && <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={onClose}>Cancel</button>}
          </>
        )}
      </div>
      {waiting && (
        <div className="wf-author__acts" role="status">
          <span className="clp-field__hint">A draft you asked for ("{waiting.prompt.slice(0, 80)}{waiting.prompt.length > 80 ? '…' : ''}") is ready.</span>
          <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" onClick={() => void openWaiting()}>Open it</button>
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => { void api.drafts.get(waiting.id).catch(() => {}); setWaiting(null); }}>Dismiss</button>
        </div>
      )}
      {error && <p className="clp-field__error" role="alert">{error}</p>}
    </div>
  );
}

function TryAddress({ url }: { url: string }): ReactElement {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm" onClick={() => {
        setSaid('Trying…');
        void endpointsApi.try(url).then(
          (r) => setSaid(r.answered ? (r.moved ? `It answered ${r.status ?? ''}, pointing elsewhere` : `It answered ${r.status ?? ''}`) : `No answer: ${r.reason ?? 'nothing came back'}`),
          (err: unknown) => setSaid(err instanceof Error ? err.message : String(err)),
        );
      }}>Try</button>
      {said && <span className="clp-field__hint" role="status">{said}</span>}
    </>
  );
}

/** What the author said, beside the canvas it changed. */
export function DraftedNote({ draft, onDismiss }: { draft: DraftView; onDismiss: () => void }): ReactElement {
  const r = draft.result;
  if (!r) return <></>;
  return (
    <section className="wf-drafted" aria-label="Drafted by Cleo">
      <div className="wf-drafted__head">
        <strong>Drafted by Cleo</strong>
        <Meta tone="quiet">{r.engine === 'claude' ? 'Claude' : 'the local model'} · {r.rounds} round{r.rounds === 1 ? '' : 's'}</Meta>
        {!r.ok && <Meta tone="warn">not ready to save</Meta>}
        <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm wf-drafted__close" aria-label="Dismiss" onClick={onDismiss}>×</button>
      </div>
      {draft.kind === 'change' && (
        <div className="wf-drafted__group">
          <span className="clp-field__label">What changed</span>
          {r.changes.length === 0 ? <p className="clp-field__hint">Nothing changed.</p> : <ul>{r.changes.map((c) => <li key={c}>{c}</li>)}</ul>}
        </div>
      )}
      {r.assumptions.length > 0 && (
        <div className="wf-drafted__group">
          <span className="clp-field__label">Assumed</span>
          <ul>{r.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      )}
      {r.endpoints.length > 0 && (
        <div className="wf-drafted__group">
          <span className="clp-field__label">Endpoints it will register when you save</span>
          <ul>
            {r.endpoints.map((e) => (
              <li key={e.name} className="wf-drafted__endpoint">
                <span className="clp-num">{e.name}</span> <span className="wf-mono wf-drafted__url">GET {e.url}</span>
                <TryAddress url={e.url} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {!r.ok && r.problems.length > 0 && (
        <div className="wf-drafted__group">
          <span className="clp-field__label">Still to fix</span>
          <ul>{r.problems.map((p) => <li key={`${p.node ?? '-'}:${p.message}`} className="clp-field__error">{p.node ? `${p.node}: ` : ''}{p.message}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
