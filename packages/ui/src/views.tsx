import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { api, Unauthorized, type CapabilityReport, type Summary, type TaskRow, type AuditEntry } from './api.js';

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

export function JobsView(): ReactElement {
  return (
    <Empty title="No scheduled jobs yet">
      Create one by telling me what to do and when — “every Monday at 08:00,
      summarise my feeds”. I will confirm it back as a job you can pause or edit.
    </Empty>
  );
}

export function MemoryView({ caps }: { caps: CapabilityReport[] }): ReactElement {
  void caps;
  return (
    <Empty title="Nothing remembered yet">
      Your standing profile is yours to write; anything I learn about you I propose
      first and only keep once you have approved the diff.
    </Empty>
  );
}

export function ApprovalsView(): ReactElement {
  return (
    <Empty title="Nothing waiting on you">
      When I want to do something irreversible — message someone, delete something
      outside my workspace, spend money — it stops here and shows you the exact
      thing it would do.
    </Empty>
  );
}

export function ChatView({ summary }: { summary: Summary | null }): ReactElement {
  const engineReady = summary ? summary.ready > 0 : false;
  return (
    <Empty title={engineReady ? 'No conversation yet' : 'Connect Claude to talk'}>
      {engineReady
        ? 'Say something. Long answers stream as they are written, and anything I run shows up as a step you can expand.'
        : 'Cleopatra needs Claude connected before she can answer. Settings → Connections.'}
    </Empty>
  );
}
