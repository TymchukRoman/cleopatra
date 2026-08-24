import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import {
  api, agenda, Unauthorized,
  type CapabilityReport, type TaskRow, type AuditEntry, type MemoryDocument,
} from './api.js';
import { Icon } from './design/icons.js';
import { takeHandoff } from './palette-actions.js';
import { Sun } from './design/motifs.js';

/**
 * A task or job state, in the design system's badge tones.
 *
 * Mapped rather than colour-coded ad hoc: `ok`, `warn` and `danger` are the
 * system's semantic tones, and anything unrecognised stays neutral instead of
 * guessing. A state that renders as "probably fine" is worse than one that
 * renders as plain.
 */
function badgeTone(state: string): string {
  if (['done', 'ready', 'approved'].includes(state)) return 'clp-badge--ok';
  if (['failed', 'expired', 'cancelled', 'denied'].includes(state)) return 'clp-badge--danger';
  if (['awaiting_approval', 'deferred_quota', 'paused', 'unsorted'].includes(state)) return 'clp-badge--warn';
  if (['running', 'routing', 'steering', 'queued'].includes(state)) return 'clp-badge--nile';
  return '';
}

/**
 * The Inspect views (Design §8).
 *
 * Every view here demonstrates all three designed states — loading, empty, error
 * — because Design §5 says none ships without them, and because the empty state
 * is the one people actually see first on a fresh install.
 *
 * The empty states are written as invitations rather than apologies. "No tasks
 * yet" with a next action beats "Nothing to display."
 */

export function Loading({ rows = 4 }: { rows?: number }): ReactElement {
  // Skeletons mirroring the final layout, not a spinner (Design §5).
  return (
    <div aria-busy="true" aria-label="Loading" className="stack">
      {Array.from({ length: rows }, (_, i) => (
        <div className="clp-skeleton" key={i} style={{ height: 18, width: `${100 - i * 8}%` }} />
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="clp-empty">
      {/* The sun over the Nile — a motif, decorative, never a control. */}
      <div className="clp-empty__icon"><Sun size={18} /></div>
      <div className="clp-empty__title">{title}</div>
      <div className="clp-empty__desc">{children}</div>
    </div>
  );
}

export function Failed({ reason }: { reason: string }): ReactElement {
  return (
    <div className="clp-alert clp-alert--danger" role="alert">
      <span className="clp-alert__icon">{Icon.alert()}</span>
      <div className="clp-alert__body">
        <div className="clp-alert__title">That did not load</div>
        <div>{reason}</div>
      </div>
    </div>
  );
}

/** Shared fetch-with-three-states hook. */
export function useResource<T>(load: () => Promise<T>, deps: unknown[] = []): {
  data: T | null; error: string | null; loading: boolean; reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    load()
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e: unknown) => {
        if (!live) return;
        setError(e instanceof Unauthorized ? 'Your session expired. Reload to sign in.'
          : e instanceof Error ? e.message : String(e));
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, ...deps]);

  return { data, error, loading, reload: () => setNonce((n) => n + 1) };
}

function relative(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/**
 * Tasks — the record, and the one thing you can do to it (issue 5).
 *
 * The page listed five columns and offered no action at all, which made it a
 * log rather than a screen. The only *honest* action on a task is stopping a
 * running one: the rest have already happened, and a "retry" that re-ran a
 * finished side-effect would be a second message sent, not a second attempt.
 */
export function TasksView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.tasks());
  const [busy, setBusy] = useState<string | null>(null);

  async function stop(id: string): Promise<void> {
    setBusy(id);
    try {
      await api.stopTask(id);
      reload();
    } catch { /* it finished between the render and the click */ }
    finally { setBusy(null); }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;
  if (!data || data.tasks.length === 0) {
    return (
      <Empty title="No tasks yet">
        Every message, scheduled job and trigger becomes a task here — with what it
        cost and exactly what it did. Send Cleopatra something to see the first one.
      </Empty>
    );
  }

  return (
    <div className="ledger">
    <table className="clp-table">
      <thead>
        <tr><th>State</th><th>Source</th><th>Started</th><th>Attempts</th><th>Id</th><th /></tr>
      </thead>
      <tbody>
        {data.tasks.map((t: TaskRow) => (
          <tr key={t.id}>
            <td><span className={`clp-badge clp-badge--soft ${badgeTone(t.state)}`} data-state={t.state}>{t.state.replace(/_/g, ' ')}</span></td>
            <td>{t.source}</td>
            <td className="clp-num">{relative(t.createdAt)}</td>
            <td className="clp-num">{t.attempts}</td>
            <td className="clp-num">{t.id.slice(0, 8)}</td>
            <td className="cell-action">
              {['running', 'routing', 'steering'].includes(t.state) && (
                <button
                  className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
                  disabled={busy === t.id} onClick={() => void stop(t.id)}
                >
                  Stop
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

/**
 * The audit detail, as something a person reads.
 *
 * It was `JSON.stringify` — braces, quotes and colons around four short values,
 * in the one place whose whole purpose is answering "what exactly did it do
 * overnight, and why?" at breakfast. Same information, one third the punctuation.
 */
function detailLine(detail: unknown): string {
  if (detail === null || typeof detail !== 'object') return String(detail ?? '');
  return Object.entries(detail as Record<string, unknown>)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('  ');
}

export function LogsView(): ReactElement {
  const { data, error, loading } = useResource(() => api.audit());

  if (loading) return <Loading rows={8} />;
  if (error) return <Failed reason={error} />;
  if (!data || data.entries.length === 0) {
    return (
      <Empty title="Nothing in the ledger yet">
        Every consequential action lands here, append-only. It is how you answer
        “what exactly did it do overnight, and why?” at breakfast.
      </Empty>
    );
  }

  return (
    <div className="ledger ledger--wide">
    <table className="clp-table">
      <thead><tr><th>When</th><th>Action</th><th>Detail</th></tr></thead>
      <tbody>
        {data.entries.map((e: AuditEntry, i: number) => (
          <tr key={i}>
            <td className="clp-num">{relative(e.at)}</td>
            <td className="clp-num">{e.action}</td>
            <td className="clp-num log-detail">{detailLine(e.detail)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

function when(iso: string | null): string {
  if (!iso) return 'never';
  return new Date(iso).toLocaleString('en-GB', {
    weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

/**
 * Jobs — what runs on its own, and what is waiting to.
 *
 * Two lists rather than one, because they answer different questions. The
 * schedule answers "what does she do without me"; the trackers answer "what is
 * she holding for me". Merging them would bury a reminder among five crons.
 */
/**
 * Writing an automation (D-49).
 *
 * Presets rather than a bare cron box. "0 9 * * 1" is not something most people
 * should have to produce, and the four shapes below cover almost everything a
 * personal automation actually wants — the expression is still shown, and still
 * editable, for the case they do not.
 *
 * The schedule comes back in words from the server before it is saved, because a
 * schedule you cannot read is one you cannot check.
 */
const SCHEDULE_PRESETS: { label: string; expression: string }[] = [
  { label: 'Every weekday at 09:00', expression: '0 9 * * 1-5' },
  { label: 'Every Monday at 09:00', expression: '0 9 * * 1' },
  { label: 'Every day at 18:00', expression: '0 18 * * *' },
  { label: 'Every hour', expression: '0 * * * *' },
];

function AutomationAdd({ onAdded }: { onAdded: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [expression, setExpression] = useState(SCHEDULE_PRESETS[0]!.expression);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await agenda.addAutomation({ name: name.trim(), prompt: prompt.trim(), expression });
      setName(''); setPrompt('');
      setOpen(false);
      onAdded();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className="clp-btn clp-btn--secondary clp-btn--sm" type="button" onClick={() => setOpen(true)}>
        New automation
      </button>
    );
  }

  return (
    <form className="automation-add" onSubmit={(e) => void submit(e)}>
      <label className="clp-field">
        <span className="clp-field__label">Called</span>
        <input className="clp-input" type="text" value={name} placeholder="week-ahead" autoFocus
          onChange={(e) => setName(e.target.value)} />
      </label>

      <label className="clp-field">
        <span className="clp-field__label">When</span>
        <select className="clp-input" value={expression} onChange={(e) => setExpression(e.target.value)}>
          {SCHEDULE_PRESETS.map((p) => (
            <option key={p.expression} value={p.expression}>{p.label}</option>
          ))}
          {/* Anything the presets do not cover stays reachable rather than
              impossible — the server validates whatever arrives. */}
          {!SCHEDULE_PRESETS.some((p) => p.expression === expression) && (
            <option value={expression}>{expression}</option>
          )}
        </select>
      </label>

      <label className="clp-field automation-add__wide">
        <span className="clp-field__label">Do this</span>
        <textarea className="clp-input" rows={2} value={prompt}
          placeholder="Summarise what is due this week and anything I have not replied to."
          onChange={(e) => setPrompt(e.target.value)} />
      </label>

      <div className="automation-add__actions">
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit"
          disabled={busy || !name.trim() || !prompt.trim()}>
          {busy ? 'Adding…' : 'Add automation'}
        </button>
        <button className="clp-btn clp-btn--ghost clp-btn--md" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>

      <p className="automation-add__note">
        It runs in the background, so it defers when quota is spent rather than
        failing. Ten active at once, and nothing may fire more often than every
        fifteen minutes.
      </p>
      {problem && <p className="clp-field__error automation-add__wide">{problem}</p>}
    </form>
  );
}

/**
 * Setting something to watch, by hand.
 *
 * Three kinds, and the difference is worth showing rather than explaining: a
 * reminder fires at a time, a follow-up fires at a time *unless* it has been
 * dealt with, and a watch never fires on a clock at all. Choosing the kind
 * changes whether the time field is even there, which teaches the distinction
 * better than a paragraph would.
 */
function TrackerAdd({ onAdded }: { onAdded: () => void }): ReactElement {
  const [kind, setKind] = useState<'reminder' | 'follow-up' | 'watch'>('reminder');
  // Prefilled when ⌘K sent something here. Read once, at mount, so typing over
  // it is not undone on the next render.
  const [what, setWhat] = useState(() => takeHandoff('remind') ?? '');
  const [dueAt, setDueAt] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const needsTime = kind !== 'watch';
  /**
   * A watch is a page that gets fetched, so it needs an address.
   *
   * Checked here as well as on the server so the button explains itself before
   * a round trip — nothing polls a sentence, and a watch on "the boiler
   * delivery" would sit in the list forever looking like it was doing something.
   */
  const watchableUrl = (() => {
    if (kind !== 'watch') return true;
    try {
      const u = new URL(what.trim());
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  })();

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!what.trim()) return;

    setBusy(true);
    setProblem(null);
    try {
      await agenda.addTracker({
        kind,
        what: what.trim(),
        // A local datetime string; the server reads it as a real time.
        ...(needsTime && dueAt ? { dueAt: new Date(dueAt).toISOString() } : {}),
      });
      setWhat('');
      setDueAt('');
      onAdded();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="tracker-add" onSubmit={(e) => void submit(e)}>
      <select className="clp-input" value={kind} aria-label="Kind"
        onChange={(e) => setKind(e.target.value as typeof kind)}>
        <option value="reminder">Remind me</option>
        <option value="follow-up">Follow up unless done</option>
        <option value="watch">Watch for a change</option>
      </select>

      <input className="clp-input" type={kind === 'watch' ? 'url' : 'text'} value={what} aria-label="What"
        placeholder={kind === 'watch'
          ? 'A page to check — https://…'
          : 'What should I remind you about?'}
        onChange={(e) => setWhat(e.target.value)}
      />

      {/* A watch has no time, because it fires on change and never on a clock.
          Showing a disabled field would imply it might. */}
      {needsTime && (
        <input className="clp-input" type="datetime-local" value={dueAt} aria-label="When"
          onChange={(e) => setDueAt(e.target.value)}
        />
      )}

      <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit"
        disabled={busy || !what.trim() || (needsTime && !dueAt) || !watchableUrl}>
        {busy ? 'Adding…' : 'Add'}
      </button>

      {kind === 'watch' && (
        <p className="tracker-add__note">
          Checked every fifteen minutes. She will say <em>that</em> it changed and
          where — never what it now says, because the page is written by someone else.
        </p>
      )}
      {what.trim() && !watchableUrl && (
        <p className="clp-field__error tracker-add__error">
          A watch needs a web address — that is what gets checked. For anything
          else, set a reminder or a follow-up.
        </p>
      )}
      {problem && <p className="clp-field__error tracker-add__error">{problem}</p>}
    </form>
  );
}

export function JobsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => agenda.jobs());
  const [busy, setBusy] = useState<string | null>(null);
  /**
   * What the last action did.
   *
   * "Run now" used to be a button that returned an activity nobody rendered and
   * threw its failures into an unhandled rejection — so when every no-body POST
   * was coming back 400, it looked exactly like a button that did nothing. A
   * control that starts unattended work has to say that it started it.
   */
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  async function act(key: string, run: () => Promise<unknown>, said: string): Promise<void> {
    setBusy(key);
    setNote(null);
    try {
      await run();
      setNote({ text: said, bad: false });
      reload();
    } catch (err) {
      // Said out loud rather than swallowed or thrown into the console.
      setNote({ text: err instanceof Error ? err.message : String(err), bad: true });
    } finally { setBusy(null); }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;
  if (!data) return <Failed reason="No answer from the gateway." />;

  return (
    <div className="stack">
      {data.paused && (
        <div className="clp-alert clp-alert--warn" style={{ marginBottom: 'var(--sp-4)' }}>
          <div className="clp-alert__title">Background work is paused</div>
          <div>Nothing scheduled will run until you resume it.</div>
        </div>
      )}

      {note && (
        <p className={note.bad ? 'clp-field__error' : 'jobs-note'} role="status">{note.text}</p>
      )}

      <div className="jobs-head">
        <h3 className="clp-caps section-title">Schedule</h3>
        {/* Pausing existed as a chat command and nowhere else, so the one screen
            listing what runs unattended offered no way to stop it. */}
        <button
          className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
          disabled={busy === 'pause'}
          onClick={() => void act(
            'pause',
            () => agenda.setPaused(!data.paused),
            data.paused ? 'Background work resumed.' : 'Background work paused.',
          )}
        >
          {data.paused ? 'Resume background work' : 'Pause background work'}
        </button>
      </div>
      {data.jobs.length === 0 ? (
        <Empty title="Nothing is scheduled">
          The clock is not running. That is a bug rather than a setting — Cleopatra
          schedules her own upkeep at boot.
        </Empty>
      ) : (
        <table className="clp-table">
          <thead>
            <tr><th>Job</th><th>What it does</th><th>Next</th><th /></tr>
          </thead>
          <tbody>
            {data.jobs.map((j) => (
              <tr key={j.name}>
                <td className="clp-num">{j.name}</td>
                <td>{j.description}</td>
                <td className="clp-num">{when(j.nextRun)}</td>
                <td>
                  {/* The moment you want this is right after configuring
                      something, rather than at seven tomorrow morning. */}
                  <button
                    className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
                    disabled={busy === j.name}
                    onClick={() => void act(
                      j.name,
                      () => agenda.runJob(j.name),
                      `${j.name} is running — it will show up on Home when it finishes.`,
                    )}
                  >
                    Run now
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="jobs-head" style={{ marginTop: 'var(--sp-6)' }}>
        <h3 className="clp-caps section-title">Yours</h3>
        <AutomationAdd onAdded={reload} />
      </div>

      {(data.automations ?? []).length === 0 ? (
        <Empty title="No automations of your own yet">
          The five above are hers. Write one that does what you would otherwise
          remember to do — a Monday summary, an evening tidy-up, a weekly check.
        </Empty>
      ) : (
        <table className="clp-table">
          <thead>
            <tr><th>Name</th><th>When</th><th>Does</th><th>Last run</th><th /></tr>
          </thead>
          <tbody>
            {(data.automations ?? []).map((a) => (
              <tr key={a.name} data-off={a.enabled ? undefined : 'true'}>
                <td className="clp-num">{a.name}</td>
                {/* In words, not cron. */}
                <td>{a.describes}</td>
                <td className="automation-does">{a.prompt}</td>
                <td className="clp-num">
                  {a.lastRunAt ? when(a.lastRunAt) : 'not yet'}
                </td>
                <td className="automation-actions">
                  <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
                    onClick={() => void act(a.name, () => agenda.setAutomationEnabled(a.name, !a.enabled),
                      a.enabled ? `${a.name} paused.` : `${a.name} resumed.`)}>
                    {a.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button className="link-remove" type="button" aria-label={`Delete ${a.name}`}
                    onClick={() => void act(a.name, () => agenda.removeAutomation(a.name), `${a.name} deleted.`)}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 className="clp-caps section-title" style={{ marginTop: 'var(--sp-6)' }}>Waiting on</h3>

      {/* Reminders could only be created by asking her in prose, through the
          `remind_me` tool. Monitoring is the primary surface (D-49); it gets a
          form. The time is a real datetime input rather than parsed text —
          "next Thursday" is a question with a wrong answer, and a reminder set
          for the wrong Thursday is indistinguishable from one that failed. */}
      <TrackerAdd onAdded={reload} />
      {data.trackers.length === 0 ? (
        <Empty title="Nothing outstanding">
          Ask me to remind you about something, follow up if you have not heard back,
          or watch a page for changes.
        </Empty>
      ) : (
        <table className="clp-table">
          <thead>
            <tr><th>Kind</th><th>What</th><th>Due</th><th /></tr>
          </thead>
          <tbody>
            {data.trackers.map((t) => (
              <tr key={t.id}>
                <td><span className={`clp-badge clp-badge--soft ${badgeTone(t.kind)}`} data-state={t.kind}>{t.kind}</span></td>
                <td>{t.what}</td>
                <td className="clp-num">{when(t.dueAt)}</td>
                <td>
                  <button
                    className="link-remove" type="button" aria-label={`Drop ${t.what}`}
                    disabled={busy === t.id}
                    onClick={() => void act(t.id, () => agenda.dropTracker(t.id), 'Dropped.')}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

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
