import { useState, type ReactElement } from 'react';
import { api, agenda, type CapabilityReport, type MemoryDocument } from '../api.js';
import { Loading, Empty, Failed, useResource } from './shared.js';

/**
 * The standing profile, editable (issue 5).
 *
 * The page said "yours to write" and offered nothing to write with. This is the
 * one namespace Cleopatra reads and cannot edit, so the owner is the only one
 * who can put anything in it — and until now the only way was a text editor and
 * knowing where the state directory lives.
 */
function ProfileEditor({ document: doc, onSaved }: {
  document: MemoryDocument; onSaved: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(doc.content ?? '');
  /**
   * Open when there is nothing in it.
   *
   * An empty document behind a disclosure triangle is an empty state that
   * hides the one action it exists to offer. Once there is something written,
   * the disclosure is right: it is a document to consult, not a form.
   */
  const [editing, setEditing] = useState(!(doc.content ?? '').trim());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await agenda.writeProfile(doc.name.replace(/\.md$/, ''), draft);
      setEditing(false);
      onSaved();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <details>
        <summary className="clp-num">{doc.name}</summary>
        {doc.ok
          ? <pre className="clp-code">{doc.content}</pre>
          : <p className="clp-field__error">{doc.reason}</p>}
        <button
          className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
          onClick={() => { setDraft(doc.content ?? ''); setEditing(true); }}
        >
          Edit
        </button>
      </details>
    );
  }

  return (
    <div className="profile-edit">
      <label className="clp-field">
        <span className="clp-field__label">{doc.name}</span>
        <textarea
          className="clp-input" rows={14} value={draft}
          placeholder={'Who you are, how you work, what you want her to assume. '
            + 'Written by you, read by her, and never edited by her.'}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {problem && <p className="clp-field__error">{problem}</p>}
      <div className="profile-edit__actions">
        <button className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
          disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
          disabled={busy} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const NAMESPACE_NOTE: Record<string, string> = {
  profile: 'Yours to write. Cleopatra reads this and cannot edit it.',
  preferences: 'Things she worked out and you approved.',
  episodic: 'What happened, kept so she can look it up.',
};

/**
 * Memory (Blueprint §4, Concerns §2).
 *
 * The quarantine namespace is counted and never rendered. It holds text derived
 * from pages Cleopatra did not author, and displaying it here would give a
 * hostile page a second audience — the owner, in their own dashboard, reading it
 * as though Cleopatra had said it.
 */
export function MemoryView({ caps }: { caps: CapabilityReport[] }): ReactElement {
  void caps;
  const memory = useResource(() => agenda.memory());
  const proposals = useResource(() => agenda.proposals());
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(id: string, decision: 'approve' | 'reject'): Promise<void> {
    setBusy(id);
    try {
      await agenda.decideProposal(id, decision);
      proposals.reload();
      memory.reload();
    } finally {
      setBusy(null);
    }
  }

  if (memory.loading) return <Loading />;
  if (memory.error) return <Failed reason={memory.error} />;
  if (!memory.data) return <Failed reason="No answer from the gateway." />;

  const documents = memory.data.namespaces.flatMap((n) => n.documents);
  const pending = proposals.data?.proposals ?? [];

  return (
    <>
      {pending.length > 0 && (
        <>
          <h3 className="clp-caps section-title">Waiting on your review</h3>
          {pending.map((p) => (
            <div className="clp-card review-card" key={p.id}>
              <div className="review-card__title">
                She wants to remember something in <span className="clp-num">{p.namespace}/{p.name}</span>
              </div>
              <pre className="clp-code">{p.diff}</pre>
              <details>
                <summary>Why</summary>
                <p>{p.rationale}</p>
              </details>
              <div className="review-card__actions">
                {/* Equal weight, like the tier-3 card. Keeping is not the default. */}
                <button className="clp-btn clp-btn--secondary clp-btn--sm" type="button" disabled={busy === p.id}
                  onClick={() => void decide(p.id, 'approve')}>
                  Keep it
                </button>
                <button className="clp-btn clp-btn--secondary clp-btn--sm" type="button" disabled={busy === p.id}
                  onClick={() => void decide(p.id, 'reject')}>
                  Discard
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {documents.length === 0 && pending.length === 0 && (
        <p className="muted">
          Nothing remembered yet. Your standing profile is yours to write — anything
          she works out about you she proposes first, and keeps only once you have
          approved the diff.
        </p>
      )}

      {(
        memory.data.namespaces.map((ns) => (
          <section key={ns.name} style={{ marginBottom: 'var(--sp-6)' }}>
            <h3 className="clp-caps section-title">{ns.name}</h3>
            <p className="muted">{NAMESPACE_NOTE[ns.name]}</p>
            {ns.documents.length === 0 && ns.name !== 'profile' && <p className="muted">Empty.</p>}

            {ns.documents.map((doc) => (
              ns.name === 'profile'
                ? <ProfileEditor key={doc.name} document={doc} onSaved={memory.reload} />
                : (
                  <details key={doc.name}>
                    <summary className="clp-num">{doc.name}</summary>
                    {doc.ok
                      ? <pre className="clp-code">{doc.content}</pre>
                      : <p className="clp-field__error">{doc.reason}</p>}
                  </details>
                )
            ))}

            {/* An empty profile namespace still needs somewhere to start. */}
            {ns.name === 'profile' && ns.documents.length === 0 && (
              <ProfileEditor
                document={{ name: 'about-you.md', ok: true, content: '', reason: null }}
                onSaved={memory.reload}
              />
            )}
          </section>
        ))
      )}

      {memory.data.quarantined > 0 && (
        <p className="muted">
          {memory.data.quarantined} quarantined note{memory.data.quarantined === 1 ? '' : 's'} —
          derived from pages she did not write, kept apart and never shown here.
        </p>
      )}
    </>
  );
}
