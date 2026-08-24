import { useState, type ReactElement } from 'react';
import { go } from '../nav.js';
import { api, type TaskRow } from '../api.js';
import { Loading, Empty, Failed, useResource, badgeTone, relative } from './shared.js';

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
      <Empty title="No tasks yet" action={{ label: 'Say something to her', onSelect: () => go('chat') }}>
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
