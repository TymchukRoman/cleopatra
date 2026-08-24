import type { ReactElement } from 'react';
import { go } from './nav.js';
import { Capabilities } from './Capabilities.js';
import { Sun } from './design/motifs.js';
import { ORB_WORDS, orbState } from './design/Orb.js';
import { Brain } from './design/Brain.js';
import { useActivities } from './activity.js';
import { useResource } from './views.js';
import { agenda } from './api.js';
import type { CapabilityReport, Health, Summary, Activity } from './api.js';

/**
 * Home.
 *
 * The brief was to stop it looking like a default dashboard. What made it one
 * was not the tiles — it was that everything had equal weight: four cards, a
 * meter and a list, none of them answering the question you actually open it
 * with, which is *does anything need me*.
 *
 * So it opens with an answer, twice over: the orb says it from across the room
 * and the sentence beside it says it in words. The gold-filled button is the
 * design system's one per view, spent on whatever is genuinely next — reviewing
 * an approval when one is waiting, finishing setup when nothing is configured,
 * and otherwise simply talking to her.
 *
 * The orb came back here (roadmap 5.3). D-45 deleted it with the neon system and
 * recorded that nothing had replaced what it encoded; this pays that back, in
 * the new system's vocabulary rather than the old one's.
 *
 * Everything here is measured. No tile invents a value to fill the row.
 */

function greeting(at: Date): string {
  const hour = at.getHours();
  if (hour < 5) return 'Good evening';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

interface NextAction {
  label: string;
  onSelect: () => void;
}

/**
 * The one gold element, spent on whatever is actually next.
 *
 * Decisions outrank information — the same rule the morning digest sorts by.
 */
function nextAction(pendingApprovals: number, health: Health | null): NextAction {
  if (pendingApprovals > 0) return { label: 'Review approvals', onSelect: () => go('approvals') };
  if (health?.setupRequired) return { label: 'Finish setup', onSelect: () => go('settings') };
  return { label: 'Start a chat', onSelect: () => go('chat') };
}

/**
 * Seven days of activity, word-sized.
 *
 * A sparkline is a graphic the size of a word — that is the whole idea. Stretched
 * to the full 1120px measure it became a wobbling rule with seven points spread
 * across a metre of screen, which reads as a divider rather than a shape, and
 * put its own labels a thousand pixels apart.
 *
 * So it sits inline beside the heading it belongs to, at 132×28, with the number
 * next to it. Area under the line rather than a bare stroke: at this size a 2px
 * line alone is too thin to read a trend from.
 */
function Sparkline({ history }: { history: { day: string; count: number }[] }): ReactElement | null {
  const peak = Math.max(...history.map((d) => d.count), 0);

  /**
   * Nothing to plot is not a flat line at zero.
   *
   * It rendered as a gold rule straight across the card — the boldest mark on
   * the screen, drawing the eye to the absence of information. A week with no
   * activity is a sentence, not a chart.
   */
  if (history.length < 2 || peak === 0) {
    return <span className="sparkline__none">nothing in the last seven days</span>;
  }

  const step = 100 / (history.length - 1);
  const points = history.map((d, i) => `${i * step},${26 - (d.count / peak) * 22}`);
  const total = history.reduce((sum, d) => sum + d.count, 0);

  return (
    <span className="sparkline">
      <svg className="sparkline__svg" viewBox="0 0 100 28" preserveAspectRatio="none"
        role="img" aria-label={`${total} things over seven days, ${history.at(-1)!.count} of them today.`}
      >
        {/* Closed back to the baseline so the shape has weight at this size. */}
        <polygon className="sparkline__area" points={`0,28 ${points.join(' ')} 100,28`} />
        <polyline className="sparkline__line" points={points.join(' ')} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="sparkline__total clp-num">{total} in 7 days</span>
    </span>
  );
}

function when(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/**
 * The live activity rail: what she has been doing, most recent first.
 *
 * Renders nothing when there is nothing. The line above already says the week
 * was quiet, and two sentences in a row both reporting an absence reads as a
 * card apologising for itself.
 */
function Rail({ activities }: { activities: Activity[] }): ReactElement | null {
  if (activities.length === 0) return null;

  return (
    <div className="rail">
      {activities.slice(0, 7).map((activity) => (
        <div className="rail__row" key={activity.id}>
          <span className="clp-badge clp-badge--soft" data-state={activity.state}>{activity.state}</span>
          <span className="rail__what">{activity.label}</span>
          {/* The detail is the tail of the sentence the label starts, so it
              stays beside it rather than being flung to the far margin. */}
          <span className="rail__detail">
            {activity.state === 'running'
              ? activity.steps.at(-1)?.text ?? 'starting'
              : activity.detail ?? ''}
          </span>
          <span className="rail__when clp-num">{when(activity.updatedAt)}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * The left rail: the verbs (D-49).
 *
 * Automate, monitor, reach — written as things you do rather than places you
 * go, because a dashboard whose controls are all nouns makes you translate
 * "I want to be reminded" into "Jobs" before you can act.
 *
 * Four, not eight. A rail of every destination is the sidebar again, and the
 * sidebar is already there.
 */
const DO_ACTIONS: { label: string; hint: string; onSelect: () => void }[] = [
  { label: 'Ask her something', hint: 'chat, with tools', onSelect: () => go('chat') },
  { label: 'Automate something', hint: 'runs on a schedule', onSelect: () => go('jobs') },
  { label: 'Watch something', hint: 'tell me when it changes', onSelect: () => go('jobs') },
  { label: 'Keep a link', hint: 'filed for you', onSelect: () => go('links') },
];

/** When a scheduled job is next due, in words. */
function until(iso: string | null): string {
  if (!iso) return 'not scheduled';
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60_000);
  if (Number.isNaN(minutes)) return 'not scheduled';
  if (minutes <= 0) return 'due now';
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `in ${hours}h` : `in ${Math.round(hours / 24)}d`;
}

/**
 * The right rail: what is happening and what is next.
 *
 * Deliberately not the stat tiles again. Those count things; this says what is
 * *moving* — the running work, the decision that is blocking, and the next
 * unattended thing that will happen without anyone asking. That last line is the
 * one that makes the product feel like a workspace rather than a tool: something
 * is going to happen at 07:30 whether or not you open this.
 */
function Now({ running, pendingApprovals }: {
  running: Activity[];
  pendingApprovals: number;
}): ReactElement {
  const { data } = useResource(() => agenda.jobs());

  const next = (data?.jobs ?? [])
    .filter((j) => j.nextRun)
    .sort((a, b) => Date.parse(a.nextRun!) - Date.parse(b.nextRun!))[0];
  const watching = data?.trackers.length ?? 0;

  return (
    <>
      {pendingApprovals > 0 && (
        <button type="button" className="home__now home__now--urgent" onClick={() => go('approvals')}>
          <span className="home__now-what">
            {pendingApprovals} waiting on you
          </span>
          <span className="home__now-detail">nothing proceeds until you answer</span>
        </button>
      )}

      {running.length > 0 ? (
        running.slice(0, 3).map((activity) => (
          <div className="home__now" key={activity.id}>
            <span className="home__now-what">{activity.label}</span>
            <span className="home__now-detail">{activity.steps.at(-1)?.text ?? 'starting'}</span>
          </div>
        ))
      ) : (
        <div className="home__now home__now--quiet">
          <span className="home__now-what">Nothing running</span>
          <span className="home__now-detail">she is watching</span>
        </div>
      )}

      {/* The unattended half. Without this the workspace looks like it only
          does things when asked, which is the opposite of the point. */}
      {next && (
        <button type="button" className="home__now" onClick={() => go('jobs')}>
          <span className="home__now-what">Next: {next.name}</span>
          <span className="home__now-detail">{until(next.nextRun)} · {next.description}</span>
        </button>
      )}

      {watching > 0 && (
        <button type="button" className="home__now" onClick={() => go('jobs')}>
          <span className="home__now-what">Watching {watching}</span>
          <span className="home__now-detail">reminders, follow-ups and pages</span>
        </button>
      )}
    </>
  );
}

export interface HomeProps {
  health: Health | null;
  summary: Summary | null;
  caps: CapabilityReport[];
  taskCount: number;
  pendingApprovals: number;
  history: { day: string; count: number }[];
  onChanged: () => void;
}

export function Home(props: HomeProps): ReactElement {
  const { health, summary, caps, taskCount, pendingApprovals, history, onChanged } = props;
  const { all, running } = useActivities();
  const action = nextAction(pendingApprovals, health);
  const now = new Date();

  const state = orbState({
    online: health?.ok ?? false,
    pendingApprovals,
    running: running.length,
    failed: summary?.failed ?? 0,
  });
  const words = ORB_WORDS[state];

  const stats: { label: string; value: string; hint?: string; to: () => void }[] = [
    { label: 'Ready', value: String(summary?.ready ?? 0), hint: 'capabilities', to: () => go('settings') },
    { label: 'Not set up', value: String(summary?.unconfigured ?? 0), to: () => go('settings') },
    { label: 'Tasks', value: String(taskCount), hint: 'all time', to: () => go('tasks') },
    { label: 'Waiting', value: String(pendingApprovals), hint: 'on you', to: () => go('approvals') },
  ];

  return (
    <div className="home">
      <header className="home__head">
        <div>
          <h1>{greeting(now)}</h1>
          <p className="home__sub">
            {/* One wink per screen, and this is it. */}
            Alexandria ·{' '}
            <span className="clp-num">
              {now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })},{' '}
              {now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}
            </span>
          </p>
        </div>

        <button type="button" className="clp-btn clp-btn--primary clp-btn--md" onClick={action.onSelect}>
          {action.label}
        </button>
      </header>

      <div className="clp-frame home__frame">
        <div className="clp-frame__inner home__stage">
          {/* Three columns: what you can start, the brain, what is happening.
              The verbs on the left and the state on the right are D-49's two
              halves — reach and monitor — with the thing doing both between
              them. Below 1100px they stack and the brain stays first. */}
          <nav className="home__side home__side--do" aria-label="Start something">
            <span className="clp-caps home__side-title">Start</span>
            {DO_ACTIONS.map((item) => (
              <button
                type="button" key={item.label}
                className="home__act"
                onClick={item.onSelect}
              >
                <span className="home__act-label">{item.label}</span>
                <span className="home__act-hint">{item.hint}</span>
              </button>
            ))}
          </nav>

          <div className="home__hero">
            <Brain state={state} running={running.length} size={340} />
            {/* Colour and motion are never the only channel (D-19 §4). */}
            <div className="orb-state">
              <span className="orb-state__label">{words.label}</span>
              <span className="orb-state__detail">
                {state === 'thinking'
                  ? `${running.length} thing${running.length === 1 ? '' : 's'} running right now.`
                  : words.detail}
              </span>

              {/* Where she is reachable from. Short, because the hero is not the
                  place for a paragraph — the whole sentence is in Settings under
                  Remote access, which is where you would go to change it. */}
              {health && (
                <span className="orb-state__bind clp-num">
                  {health.bind.tailscaleRefused || health.bind.restartPending
                    ? 'loopback only · remote access pending'
                    : 'loopback only'}
                </span>
              )}
            </div>
          </div>

          <aside className="home__side home__side--now" aria-label="What is happening">
            <span className="clp-caps home__side-title">Now</span>
            <Now running={running} pendingApprovals={pendingApprovals} />
          </aside>
        </div>
      </div>

      <div className="home__stats">
        {stats.map((stat) => (
          <button type="button" key={stat.label} className="clp-card clp-card--hover home__stat" onClick={stat.to}>
            <div className="clp-stat">
              <span className="clp-caps">{stat.label}</span>
              <span className="clp-stat__value">{stat.value}</span>
              {stat.hint && <span className="home__stat-hint">{stat.hint}</span>}
            </div>
          </button>
        ))}
      </div>

      <section className="clp-card home__rail-card">
        <div className="home__frame-head">
          <span className="home__motif"><Sun size={22} /></span>
          <span className="home__frame-title">Lately</span>
          {/* Beside the title, where a word-sized graphic belongs. */}
          <Sparkline history={history} />
        </div>
        <Rail activities={all} />
      </section>

      {summary && <Capabilities caps={caps} summary={summary} onChanged={onChanged} />}
    </div>
  );
}
