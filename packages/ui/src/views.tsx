import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { api, agenda, Unauthorized, type CapabilityReport, type TaskRow, type AuditEntry } from './api.js';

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
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton" key={i} style={{ width: `${100 - i * 8}%` }} />
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="state">
      <div className="state-title">{title}</div>
      <div>{children}</div>
    </div>
  );
}

export function Failed({ reason }: { reason: string }): ReactElement {
  return (
    <div className="state state-error">
      <div className="state-title">That did not load</div>
      <div>{reason}</div>
      <details style={{ marginTop: 'var(--space-3)' }}>
        <summary className="mono">Details</summary>
        <p className="mono">{reason}</p>
      </details>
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

export function TasksView(): ReactElement {
  const { data, error, loading } = useResource(() => api.tasks());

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
    <table className="rows">
      <thead>
        <tr><th>State</th><th>Source</th><th>Started</th><th>Attempts</th><th>Id</th></tr>
      </thead>
      <tbody>
        {data.tasks.map((t: TaskRow) => (
          <tr key={t.id}>
            <td><span className="pill" data-state={t.state}>{t.state.replace(/_/g, ' ')}</span></td>
            <td>{t.source}</td>
            <td className="mono">{relative(t.createdAt)}</td>
            <td className="mono">{t.attempts}</td>
            <td className="mono">{t.id.slice(0, 8)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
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
    <table className="rows">
      <thead><tr><th>When</th><th>Action</th><th>Detail</th></tr></thead>
      <tbody>
        {data.entries.map((e: AuditEntry, i: number) => (
          <tr key={i}>
            <td className="mono">{relative(e.at)}</td>
            <td className="mono">{e.action}</td>
            <td className="mono" style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {JSON.stringify(e.detail)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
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
export function JobsView(): ReactElement {
  const { data, error, loading } = useResource(() => agenda.jobs());

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;
  if (!data) return <Failed reason="No answer from the gateway." />;

  return (
    <>
      {data.paused && (
        <div className="state state-error" style={{ marginBottom: 'var(--space-4)' }}>
          <div className="state-title">Background work is paused</div>
          <div>Nothing scheduled will run until you say resume.</div>
        </div>
      )}

      <h3 className="section-title">Schedule</h3>
      {data.jobs.length === 0 ? (
        <Empty title="Nothing is scheduled">
          The clock is not running. That is a bug rather than a setting — Cleopatra
          schedules her own upkeep at boot.
        </Empty>
      ) : (
        <table className="rows">
          <thead>
            <tr><th>Job</th><th>What it does</th><th>Next</th></tr>
          </thead>
          <tbody>
            {data.jobs.map((j) => (
              <tr key={j.name}>
                <td className="mono">{j.name}</td>
                <td>{j.description}</td>
                <td className="mono">{when(j.nextRun)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 className="section-title" style={{ marginTop: 'var(--space-6)' }}>Waiting on</h3>
      {data.trackers.length === 0 ? (
        <Empty title="Nothing outstanding">
          Ask me to remind you about something, follow up if you have not heard back,
          or watch a page for changes.
        </Empty>
      ) : (
        <table className="rows">
          <thead>
            <tr><th>Kind</th><th>What</th><th>Due</th></tr>
          </thead>
          <tbody>
            {data.trackers.map((t) => (
              <tr key={t.id}>
                <td><span className="pill" data-state={t.kind}>{t.kind}</span></td>
                <td>{t.what}</td>
                <td className="mono">{when(t.dueAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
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
          <h3 className="section-title">Waiting on your review</h3>
          {pending.map((p) => (
            <div className="cartouche" key={p.id}>
              <div className="cartouche-title">
                She wants to remember something in <span className="mono">{p.namespace}/{p.name}</span>
              </div>
              <pre className="cartouche-payload">{p.diff}</pre>
              <details>
                <summary>Why</summary>
                <p>{p.rationale}</p>
              </details>
              <div className="cartouche-actions">
                {/* Equal weight, like the tier-3 card. Keeping is not the default. */}
                <button className="cartouche-btn" type="button" disabled={busy === p.id}
                  onClick={() => void decide(p.id, 'approve')}>
                  Keep it
                </button>
                <button className="cartouche-btn" type="button" disabled={busy === p.id}
                  onClick={() => void decide(p.id, 'reject')}>
                  Discard
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {documents.length === 0 && pending.length === 0 ? (
        <Empty title="Nothing remembered yet">
          Your standing profile is yours to write; anything she learns about you she
          proposes first and only keeps once you have approved the diff.
        </Empty>
      ) : (
        memory.data.namespaces.map((ns) => (
          <section key={ns.name} style={{ marginBottom: 'var(--space-6)' }}>
            <h3 className="section-title">{ns.name}</h3>
            <p className="muted">{NAMESPACE_NOTE[ns.name]}</p>
            {ns.documents.length === 0
              ? <p className="muted">Empty.</p>
              : ns.documents.map((doc) => (
                <details key={doc.name}>
                  <summary className="mono">{doc.name}</summary>
                  {doc.ok
                    ? <pre className="cartouche-payload">{doc.content}</pre>
                    : <p className="state-error">{doc.reason}</p>}
                </details>
              ))}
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
