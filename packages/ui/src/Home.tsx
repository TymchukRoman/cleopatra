import { useState, type ReactElement, useEffect } from 'react';
import { go } from './nav.js';
import { homeLayout } from './api.js';
import { EMPTY_LAYOUT, arrange, shows, type HomeLayout } from './home/panels.js';
import { ORB_WORDS, orbState } from './design/Orb.js';
import { Brain } from './design/Brain.js';
import { useActivities } from './activity.js';
import { useResource } from './views/shared.js';
import {
  agenda, pins as pinsApi, watches as watchesApi, links as linksApi, away as awayApi,
  checkins as checkinsApi,
} from './api.js';
import { Onboarding } from './Onboarding.js';
import { Attention } from './home/Attention.js';
import { Running } from './home/Running.js';
import { RestartButton } from './Service.js';
import type { CapabilityReport, Health, Summary, Activity } from './api.js';

/**
 * Home (D-49).
 *
 * One composition that fits the window: the brain across the full width, the
 * verbs on the left, what is happening on the right, and nothing else.
 *
 * Three things were removed rather than rearranged, and each was costing height
 * on the one screen whose subject wants all of it:
 *
 *   **The greeting row.** A heading, a clock and a button, about 90px of it. The
 *   first two moved to the topbar; the button — "Start a chat" — was the same
 *   action as "Ask her something" in the left rail, one row below it.
 *
 *   **The state card under the brain.** It said what the right rail already
 *   said, over the top of moving nodes. The words survive as that rail's
 *   heading, which is where they belonged: colour and motion are never the only
 *   channel (D-19 §4), but the channel does not have to be its own card.
 *
 *   **The stat tiles and the capability grid.** "5 capabilities ready" was a
 *   number that existed because it could be counted.
 */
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
 * Five rows, no detail column. What is *running* has its own lines above; this
 * is the tail of the day, and its job is to be glanceable rather than read.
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
          onClick={() => go(activity.kind === 'chat' ? 'chat' : 'jobs')}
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
 * What she is thinking, while she is thinking it.
 *
 * The step lines the runner already emits — "Reading a page", "Using repo_exec"
 * — streamed along the bottom of the stage while anything is running, and gone
 * the moment nothing is.
 *
 * Deliberately faint and deliberately low. It sits under the core where the node
 * field is thinnest, at the size and weight of a caption, so it is legible if
 * you look at it and invisible if you do not. Making it prominent would be a log
 * viewer stapled to a hero; the point is that the room can tell she is busy
 * without anyone reading a word of it.
 */
function Working({ running }: { running: Activity[] }): ReactElement | null {
  if (running.length === 0) return null;

  // Newest last, and only a few: this is a glance, not a transcript.
  const lines = running
    .map((a) => a.steps.at(-1)?.text)
    .filter((line): line is string => Boolean(line))
    .slice(0, 3);
  if (lines.length === 0) return null;

  return (
    <div className="home__thinking" aria-live="polite">
      {lines.map((line, i) => (
        // Keyed by position: the text at a given slot changes constantly, and
        // keying on it would remount the row on every step.
        <span className="home__thinking-line" key={i}>{line}</span>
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
  { label: 'Ask Cleo something', hint: 'chat, with tools', onSelect: () => go('chat') },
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
 * What the owner pinned (D-49).
 *
 * Home shows what is *happening*, which is the right default and is nobody's
 * choice. A pin is the one place on this screen the owner decides what belongs
 * — the watch they check daily, the project they are in the middle of.
 *
 * Renders nothing at all when there are none, so the composition below is
 * untouched for anyone who never pins anything. That matters more than the
 * feature does: Home is one view that fits the window without scrolling, and a
 * section that is always present for the sake of being available is the thing
 * that would break it.
 */
function Pinned(): ReactElement | null {
  const { data } = useResource(() => pinsApi.list());
  const pins = data?.pins ?? [];
  if (pins.length === 0) return null;

  return (
    <div className="home__pins">
      <span className="clp-caps home__side-title">Pinned</span>
      {pins.map((pin) => (
        <a className="home__pin" key={pin.href} href={pin.href}>
          <span className="home__pin-label">{pin.label}</span>
          <span className="home__pin-kind clp-caps">{pin.kind}</span>
        </a>
      ))}
    </div>
  );
}

/**
 * How today went (ledger #147, #148, #150).
 *
 * On Home in the evening, and absent the rest of the time — a permanent mood
 * widget is furniture, and one that appears when it is worth answering is a
 * prompt. Five numbers and nothing else: the point is that it takes two
 * seconds, because a check-in that takes thirty is one you skip on the days
 * worth recording.
 */
function Today(): ReactElement | null {
  const { data, reload } = useResource(() => checkinsApi.get());
  const [busy, setBusy] = useState(false);

  // Only in the evening, and only if it has not been answered. Both halves
  // matter: asking at ten in the morning is asking about nothing.
  const evening = new Date().getHours() >= 17;
  if (!data || data.answeredToday || !evening) return null;

  async function say(mood: number): Promise<void> {
    setBusy(true);
    try {
      await checkinsApi.record({ mood });
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="clp-alert home__notice home__today" role="status">
      <div className="clp-alert__body">
        <div className="clp-alert__title">How did today go?</div>
        {data.streak >= 2 && (
          <p className="home__today-streak">
            {data.streak} days running — this would make {data.streak + 1}.
          </p>
        )}
      </div>
      <div className="home__today-scale">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n} type="button" className="home__today-n"
            disabled={busy} aria-label={`${n} out of five`}
            onClick={() => void say(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * What happened while the owner was away (D-72).
 *
 * Dismissed by reading it — the button posts the moment back, which is also
 * what any other action would have done. Without that, someone who comes back
 * and only reads keeps a five-hour-old banner for the rest of the session.
 *
 * `hidden` is local rather than a refetch: the panel should go the instant it
 * is pressed, and the server has already been told.
 */
function Away(): ReactElement | null {
  const { data } = useResource(() => awayApi.get());
  const [hidden, setHidden] = useState(false);
  const brief = data?.brief;

  if (!brief?.show || hidden) return null;

  return (
    <div className="clp-alert home__notice home__away" role="status">
      <div className="clp-alert__body">
        <div className="clp-alert__title">{brief.headline}</div>
        <ul className="home__away-lines">
          {brief.lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      <button
        type="button" className="clp-btn clp-btn--ghost"
        onClick={() => { setHidden(true); void awayApi.seen(); }}
      >
        Got it
      </button>
    </div>
  );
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

      {/* The running rows moved to `Running`, which has the elapsed clock and
          the stop button. What stays here is the *quiet* case, which is not a
          list of nothing but a statement about the state of the house. */}
      {running.length === 0 && (
        <div className="home__now home__now--quiet">
          <span className="home__now-what">Nothing running</span>
          <span className="home__now-detail">watching</span>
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

/**
 * The getting-started list, with the counts it needs to know what is done.
 *
 * Its own component so Home does not fetch three more things on every render for
 * a card that is absent for everyone past their first week.
 */
function FirstSteps({ caps }: { caps: CapabilityReport[] }): ReactElement | null {
  const jobs = useResource(() => agenda.jobs());
  const watching = useResource(() => watchesApi.list());
  const kept = useResource(() => linksApi.list());

  // Nothing until every count is in: a checklist that ticks boxes as its fetches
  // land reads as though it is undoing itself.
  if (!jobs.data || !watching.data || !kept.data) return null;

  return (
    <Onboarding
      caps={caps}
      counts={{
        watches: watching.data.watches.length,
        automations: jobs.data.automations?.length ?? 0,
        links: kept.data.links.length,
      }}
    />
  );
}

export interface HomeProps {
  health: Health | null;
  summary: Summary | null;
  caps: CapabilityReport[];
  pendingApprovals: number;
  onChanged: () => void;
}

/**
 * The owner's arrangement, read once (D-91).
 *
 * Defaults to everything shown, so a failed request or a fresh install draws
 * the Home that existed before this was a setting — the same rule the rail's
 * preference follows. A dashboard that renders nothing because a preference
 * endpoint hiccuped is a worse outcome than one that ignores a preference.
 */
function useHomeLayout(): HomeLayout {
  const [layout, setLayout] = useState<HomeLayout>(EMPTY_LAYOUT);
  useEffect(() => {
    void homeLayout.get().then(setLayout).catch(() => setLayout(EMPTY_LAYOUT));
  }, []);
  return layout;
}

export function Home(props: HomeProps): ReactElement {
  const layout = useHomeLayout();
  const { health, summary, pendingApprovals } = props;
  const { all, running } = useActivities();

  const state = orbState({
    online: health?.ok ?? false,
    pendingApprovals,
    running: running.length,
    failed: summary?.failed ?? 0,
  });
  const words = ORB_WORDS[state];

  return (
    <div className="home">
      {/*
        * The one thing she knows needs a restart, said where it will be seen.
        *
        * `bind.restartPending` has been computed on every health check since
        * D-41 landed and rendered nowhere — so the sentence "Password set.
        * Restart Cleopatra to allow remote access over Tailscale" existed, was
        * true, and was shown to nobody. Tailscale simply stayed off.
        */}
      {health?.bind.restartPending && (
        <div className="clp-alert clp-alert--warn home__notice" role="status">
          <div className="clp-alert__body">
            <div className="clp-alert__title">Waiting on a restart</div>
            <p>{health.bind.reason}</p>
          </div>
          <RestartButton label="Restart now" />
        </div>
      )}

      {/*
        * What is wrong, above everything (D-53).
        *
        * Over the stage rather than floating in a rail: a failure that has to
        * compete with a moving graph for attention is one the owner scrolls
        * past. It renders nothing on a good day, so the composition below is
        * the one that shipped for anyone whose jobs are all healthy.
        */}
      <Attention caps={props.caps} onChanged={props.onChanged} />

      {/*
        * What happened while they were away (D-72).
        *
        * Below the failures and above everything else. It is the answer to the
        * question someone actually arrives with after a day off, and it renders
        * nothing the rest of the time — a short gap is not being away, and
        * nothing happening is not worth a panel.
        */}
      {/* Each panel asks whether the owner kept it. `now` and `firstSteps`
          do not ask — a dashboard that can be made to look calm during an
          incident is the one state it must never reach (D-91). */}
      {shows(layout, 'away') && <Away />}
      {shows(layout, 'today') && <Today />}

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

        {shows(layout, 'working') && <Working running={running} />}

        <aside className="home__side home__side--now" aria-label="What is happening">
          {/* The state, in words. It was a card under the brain; the rail already
              says what is running, so this is the same sentence in the place it
              belonged (D-19 §4). */}
          <span className="clp-caps home__side-title">{words.label}</span>
          {/* First in the rail: what is happening now outranks what is next. */}
          <Running running={running} onChanged={props.onChanged} />
          <Now running={running} pendingApprovals={pendingApprovals} />
          {/* First, and only while there is something to say. On a fresh install
              this rail is nearly empty, so it costs nothing; by the time there
              is real content here it has gone (D-36, D-49). */}
          <FirstSteps caps={props.caps} />
          {/* In the owner's order, and only what they kept. Above Lately by
              default, because what they chose outranks what merely happened. */}
          {arrange(layout)
            .filter((panel) => panel.id === 'pinned' || panel.id === 'lately')
            .map((panel) => (panel.id === 'pinned'
              ? <Pinned key="pinned" />
              : <Lately key="lately" activities={all} />))}
        </aside>

      </section>
    </div>
  );
}
