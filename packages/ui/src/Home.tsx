import type { ReactElement } from 'react';
import { go } from './nav.js';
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

function when(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/**
 * What she has been doing, in the right-hand column.
 *
 * It used to be a full-width card below the fold, with a sparkline and four
 * stat tiles for company. None of that survived the rule that Home does not
 * scroll — and "5 capabilities ready" was never information anybody acted on,
 * it was a number that existed because it could be counted.
 *
 * Five rows, no detail column. What is *running* already has its own lines
 * above; this is the tail of the day, and its job is to be glanceable.
 */
function Lately({ activities }: { activities: Activity[] }): ReactElement | null {
  const recent = activities.filter((a) => a.state !== 'running').slice(0, 5);
  if (recent.length === 0) return null;

  return (
    <div className="home__lately">
      <span className="clp-caps home__side-title">Lately</span>
      {recent.map((activity) => (
        <button
          type="button" className="home__lately-row" key={activity.id}
          onClick={() => go(activity.kind === 'chat' ? 'chat' : 'tasks')}
        >
          <span className="home__lately-dot" data-state={activity.state} aria-hidden="true" />
          <span className="home__lately-what">{activity.label}</span>
          <span className="home__lately-when clp-num">{when(activity.updatedAt)}</span>
        </button>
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
 * Four, not eight. A rail of every destination is the sidebar again, and Home
 * no longer has one.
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
 * Deliberately not stat tiles. Those counted things — "5 capabilities ready"
 * was a number that existed because it could be counted, not because anybody
 * acted on it. This says what is *moving*: the running work, the decision that
 * is blocking, and the next unattended thing that will happen without anyone
 * asking. That last line is what makes it read as a workspace rather than a
 * tool.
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
          <span className="home__now-what">{pendingApprovals} waiting on you</span>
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

      {/* The unattended half. Without this the workspace looks like it only does
          things when asked, which is the opposite of the point. */}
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

      {/* No card. The brain is the page, not an object on it (D-49) — a frame
          around it turns a centrepiece into a widget, and the wash needs the
          background to bleed into. */}
      <section className="home__stage">
        <Brain state={state} running={running.length} />

        {/* The controls float over the field rather than sitting beside it, so
            the brain keeps the middle and the full width. */}
        <nav className="home__side home__side--do" aria-label="Start something">
          <span className="clp-caps home__side-title">Start</span>
          {DO_ACTIONS.map((item) => (
            <button type="button" key={item.label} className="home__act" onClick={item.onSelect}>
              <span className="home__act-label">{item.label}</span>
              <span className="home__act-hint">{item.hint}</span>
            </button>
          ))}
        </nav>

        <aside className="home__side home__side--now" aria-label="What is happening">
          <span className="clp-caps home__side-title">Now</span>
          <Now running={running} pendingApprovals={pendingApprovals} />
          <Lately activities={all} />
        </aside>

        {/* Under the brain, centred: what she is, in words. Colour and motion
            are never the only channel (D-19 §4). */}
        <div className="home__state">
          <span className="orb-state__label">{words.label}</span>
          <span className="orb-state__detail">
            {state === 'thinking'
              ? `${running.length} thing${running.length === 1 ? '' : 's'} running right now.`
              : words.detail}
          </span>
          {health && (
            <span className="orb-state__bind clp-num">
              {health.bind.tailscaleRefused || health.bind.restartPending
                ? 'loopback only · remote access pending'
                : 'loopback only'}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
