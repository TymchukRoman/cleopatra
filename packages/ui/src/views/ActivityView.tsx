import { useState, type ReactElement } from 'react';
import { api, activities as activityApi, type TaskRow, type Activity } from '../api.js';
import { Loading, Empty, Failed, useResource, badgeTone, relative } from './shared.js';

/**
 * Activity — everything she has done, and what it cost (D-49).
 *
 * This screen used to be called **Tasks**, and the owner asked what that meant.
 * The honest answer was: almost nothing.
 *
 * A `task` is a row in the durable queue — retryable, survives a crash, runs
 * again afterwards. An `activity` is a narration — not retryable, and after a
 * crash it is over and says so. The distinction is real and `activity/activity.ts`
 * argues it well. The problem was that **only channel messages ever became
 * tasks**: `TaskQueue.enqueue` is never called from anywhere, so web chat, tool
 * runs, link filing, repo work and every scheduled job produced activities and
 * no task at all.
 *
 * So the page listed one Telegram message from yesterday next to a heading that
 * implied it was the record of her work, while the actual record — 49 rows of it
 * — was reachable only as five lines on Home.
 *
 * The fix is to show what is there. Activities lead, with the receipt that says
 * which model ran and what it cost; queued tasks appear underneath *only when
 * there are any*, because that is the honest weight to give a table that is
 * usually empty.
 */

const STATE_LABEL: Record<string, string> = {
  running: 'working',
  done: 'done',
  failed: 'failed',
};

function Row({ item }: { item: Activity }): ReactElement {
  const [open, setOpen] = useState(false);
  const receipt = item.receipt;

  return (
    <li className={`clp-card act act--${item.state}`}>
      <div className="act__head">
        <span className={`clp-badge ${badgeTone(item.state)}`}>
          {STATE_LABEL[item.state] ?? item.state}
        </span>
        <span className="act__label">{item.label}</span>
        <span className="act__when clp-num">{relative(item.updatedAt)}</span>
      </div>

      {/* The live narration while it runs, the outcome once it is over. */}
      {item.state === 'running' && item.steps.length > 0 && (
        <p className="act__step">{item.steps.at(-1)?.text}</p>
      )}
      {/*
        * The detail, unless the receipt below already says it.
        *
        * A finished chat's detail *is* `describeReceipt(...)`, so both lines
        * read "claude-opus-5 · 3 turns · 32,630 tokens" one under the other. A
        * failure is the exception: there the detail carries the reason, which
        * the receipt line does not.
        */}
      {item.state !== 'running' && item.detail && (!receipt || item.state === 'failed') && (
        <p className="act__detail">{item.detail}</p>
      )}

      {/*
        * Why this model, and what it cost.
        *
        * The router's own sentence — "judged complex", "short message" — used to
        * be discarded a millisecond after it was produced, and `total_cost_usd`
        * was parsed and shown to nobody.
        */}
      {receipt && (
        <button type="button" className="act__receipt" aria-expanded={open}
                onClick={() => setOpen((v) => !v)}>
          <span className="clp-num">
            {receipt.model}
            {receipt.engine !== 'claude-subscription' && ` on ${receipt.engine}`}
            {' · '}{receipt.turns} turns
            {receipt.tokens > 0 && ` · ${receipt.tokens.toLocaleString()} tokens`}
          </span>
        </button>
      )}
      {open && receipt && (
        <dl className="act__why">
          <div><dt>Chosen because</dt><dd>{receipt.why || 'no reason recorded'}</dd></div>
          <div><dt>Effort</dt><dd>{receipt.effort}</dd></div>
          <div>
            <dt>Cost</dt>
            <dd>
              {receipt.costUsd === null
                // A local run reports one and it is fiction (D-08).
                ? 'nothing — it ran locally'
                : receipt.costUsd < 0.01 ? 'under a cent' : `$${receipt.costUsd.toFixed(2)}`}
            </dd>
          </div>
          <div><dt>Ended</dt><dd>{receipt.stoppedBy}</dd></div>
        </dl>
      )}
    </li>
  );
}

export function ActivityView(): ReactElement {
  const feed = useResource(() => activityApi.list());
  const queued = useResource(() => api.tasks());
  const [busy, setBusy] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>(null);

  async function stop(id: string): Promise<void> {
    setBusy(id);
    try {
      await api.stopTask(id);
      queued.reload();
    } finally {
      setBusy(null);
    }
  }

  if (feed.loading) return <Loading rows={6} />;
  if (feed.error) return <Failed reason={feed.error} />;

  const all = feed.data?.activities ?? [];
  const kinds = [...new Set(all.map((a) => a.kind))].sort();
  const shown = kind ? all.filter((a) => a.kind === kind) : all;

  /**
   * The durable queue, shown only when it has something in it.
   *
   * It is a real mechanism with a real purpose and it is almost always empty,
   * because only channel messages go through it. A permanently visible empty
   * table is how a screen ends up meaning nothing.
   */
  const tasks = (queued.data?.tasks ?? []).filter((t: TaskRow) => t.state !== 'done');

  return (
    <section className="stack">
      <header className="view__head">
        <div>
          <h2 className="view__title">Activity</h2>
          <p className="view__lede">
            Everything she has done — chats, jobs, watches, tools — with which
            model ran it and what it cost.
          </p>
        </div>
      </header>

      {kinds.length > 1 && (
        <div className="link-filters">
          <div className="link-filters__tags" role="group" aria-label="Filter by kind">
            {kinds.map((k) => (
              <button key={k} type="button"
                      className={`clp-chip ${kind === k ? 'clp-chip--on' : ''}`}
                      aria-pressed={kind === k}
                      onClick={() => setKind(kind === k ? null : k)}>
                {k}
              </button>
            ))}
          </div>
        </div>
      )}

      {tasks.length > 0 && (
        <div className="stack act-queue">
          <h3 className="clp-caps section-title">In the queue</h3>
          <table className="clp-table">
            <thead><tr><th>State</th><th>From</th><th>Started</th><th /></tr></thead>
            <tbody>
              {tasks.map((task: TaskRow) => (
                <tr key={task.id}>
                  <td><span className={`clp-badge ${badgeTone(task.state)}`}>{task.state}</span></td>
                  <td className="clp-num">{task.source}</td>
                  <td className="clp-num">{relative(task.createdAt)}</td>
                  <td>
                    {/* The only honest action on a task: the rest already
                        happened, and a "retry" would send a second message. */}
                    <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
                            disabled={busy === task.id}
                            onClick={() => void stop(task.id)}>
                      Stop
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {shown.length === 0 ? (
        <Empty title={kind ? `Nothing of kind “${kind}”` : 'Nothing yet'}>
          Every chat, scheduled job, watch sweep and tool run lands here, with
          what it cost and exactly what it did.
        </Empty>
      ) : (
        <ul className="stack act-list">
          {shown.map((item) => <Row item={item} key={item.id} />)}
        </ul>
      )}
    </section>
  );
}
