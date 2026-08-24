import type { ReactElement } from 'react';
import { go } from './nav.js';
import { Capabilities } from './Capabilities.js';
import { Sun } from './design/motifs.js';
import type { CapabilityReport, Health, Summary } from './api.js';

/**
 * Home.
 *
 * The brief was to stop it looking like a default dashboard. What made it one
 * was not the tiles — it was that everything had equal weight: four cards, a
 * meter and a list, none of them answering the question you actually open it
 * with, which is *does anything need me*.
 *
 * So it opens with an answer. The gold-filled button is the design system's one
 * per view, and it is spent on whatever is genuinely next: reviewing an approval
 * when one is waiting, finishing setup when nothing is configured, and otherwise
 * simply talking to her. The frame — the chamfered pylon silhouette, reserved
 * for one premium moment — holds the state of things, because that is the
 * premium moment on this screen.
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

/** Sentence case, no exclamation marks — the voice is calm authority. */
function stateOfThings(input: {
  summary: Summary | null;
  health: Health | null;
  pendingApprovals: number;
}): string {
  if (input.pendingApprovals > 0) {
    const n = input.pendingApprovals;
    return `${n} ${n === 1 ? 'decision is' : 'decisions are'} waiting on you. Nothing runs until you answer.`;
  }
  if (input.health?.setupRequired) {
    return 'Nothing is configured yet. Set a password and she will start from there.';
  }
  if (input.summary?.failed) {
    return 'Something that was working has stopped. The details are below.';
  }
  if ((input.summary?.ready ?? 0) === 0) {
    return 'Nothing is set up yet, which is the expected state on a fresh install.';
  }
  return 'Nothing needs you. She is watching, and will speak when there is something worth saying.';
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

export interface HomeProps {
  health: Health | null;
  summary: Summary | null;
  caps: CapabilityReport[];
  taskCount: number;
  pendingApprovals: number;
  onChanged: () => void;
}

export function Home(props: HomeProps): ReactElement {
  const { health, summary, caps, taskCount, pendingApprovals, onChanged } = props;
  const action = nextAction(pendingApprovals, health);
  const now = new Date();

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

      <div className="clp-frame home__frame">
        <div className="clp-frame__inner">
          <div className="home__frame-head">
            <span className="home__motif"><Sun size={22} /></span>
            <span className="home__frame-title">The state of things</span>
          </div>
          <p className="home__frame-body">{stateOfThings({ summary, health, pendingApprovals })}</p>
          {health && (
            <p className="home__frame-note">
              Bound to <span className="clp-num">{health.bind.health === 'green' ? 'loopback' : 'loopback only'}</span>
              {' — '}{health.bind.reason}
            </p>
          )}
        </div>
      </div>

      {summary && <Capabilities caps={caps} summary={summary} onChanged={onChanged} />}
    </div>
  );
}
