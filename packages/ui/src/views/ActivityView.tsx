import { useState, type ReactElement } from 'react';
import { api, activities as activityApi, agenda, type TaskRow, type Activity } from '../api.js';
import { Loading, Empty, Failed, useResource, badgeTone, relative } from './shared.js';
import { Journal } from '../Journal.js';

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
        * Only where it is real. `steer` addresses a task, so a run without one
        * — a backup, a link being filed — gets no box rather than one that
        * answers 409 (the same rule the Stop button follows on Home).
        */}
      {item.state === 'running' && item.taskId && <Steer taskId={item.taskId} />}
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

      {/*
        * What it did, for the ones where the outcome is not enough (D-50).
        *
        * Offered on anything settled, not only on failures: "it finished, but
        * what did it actually touch" is the same question with a happier
        * ending, and a control that appears only when something went wrong is
        * one nobody knows exists until the bad morning.
        */}
      {item.state !== 'running' && <Journal activityId={item.id} />}
    </li>
  );
}

/**
 * Undo, on a screen (D-03, D-55).
 *
 * D-03 makes tier 2 "runs-then-reports, with Revert". The Revert half existed
 * as `/api/reverts` and a `/undo` chat command that undoes exactly one thing —
 * so the affordance the tier model is built on was reachable from Telegram and
 * not from the dashboard where the action was most likely taken.
 *
 * Renders nothing when there is nothing to undo, which is most of the time.
 */
function Reversible(): ReactElement | null {
  const handles = useResource(() => agenda.reverts());
  const [busy, setBusy] = useState<string | null>(null);

  const available = (handles.data?.reverts ?? []).filter((r) => r.state === 'available');
  if (available.length === 0) return null;

  async function undo(id: string): Promise<void> {
    setBusy(id);
    try {
      await agenda.revert(id);
      handles.reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="act-reversible">
      <span className="clp-caps act-reversible__title">Can be undone</span>
      <ul className="settings-list">
        {available.map((handle) => (
          <li className="settings-row" key={handle.id}>
            <span className="settings-row__what">{handle.describes}</span>
            <span className="settings-row__when">{relative(handle.createdAt)}</span>
            <button
              type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
              disabled={busy === handle.id}
              onClick={() => void undo(handle.id)}
            >
              {busy === handle.id ? 'Undoing…' : 'Undo'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A note to a running task (D-55).
 *
 * `steer` means "leave a message for the next turn", not "interrupt now" —
 * `POST /api/tasks/:id/steer` and a websocket frame both existed and no screen
 * used either. Stopping was the only control, which makes every correction a
 * restart.
 */
function Steer({ taskId }: { taskId: string }): ReactElement {
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    try {
      await api.steerTask(taskId, note.trim());
      setNote('');
      setSent(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="act-steer" onSubmit={(e) => void send(e)}>
      <input
        className="clp-input clp-input--sm" value={note} aria-label="Steer this run"
        placeholder="Say something to the run — it lands on the next turn"
        onChange={(e) => { setNote(e.target.value); setSent(false); }}
      />
      <button type="submit" className="clp-btn clp-btn--ghost clp-btn--sm"
              disabled={busy || !note.trim()}>
        {busy ? 'Sending…' : 'Steer'}
      </button>
      {sent && <span className="act-steer__sent">It will see that on its next turn.</span>}
    </form>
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

      <Reversible />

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
