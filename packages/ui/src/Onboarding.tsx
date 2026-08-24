import { useState, type ReactElement } from 'react';
import { go } from './nav.js';
import type { CapabilityReport } from './api.js';

/**
 * The first ten minutes (D-36, D-49).
 *
 * D-36 and D-37 promise that a fresh clone reaches a working UI with no
 * credentials at all, and it does. Then it says nothing whatsoever about what to
 * do next — you land on a screen with a beautiful idle brain and fourteen
 * destinations, none of which announces itself as the first one.
 *
 * That is the gap between a service that runs and a service that gets used. The
 * three pillars are *automate, monitor, reach*, and each has exactly one first
 * step; this is that spine, and nothing more.
 *
 * ## Why it is a checklist and not a wizard
 *
 * A wizard blocks. Every step here needs an account, a token or a decision the
 * owner may not want to make today, and D-40 is explicit that "not configured"
 * is a supported state rather than a broken one — the state repo is optional,
 * the calendar is optional, the channels are optional. A wizard would turn all
 * of that into a gate. A checklist says what is worth doing, shows what is
 * already done, and is dismissible forever.
 *
 * ## It lives in Home's right rail
 *
 * Which is where it fits without costing anything: on a fresh install that rail
 * is nearly empty — nothing running, no jobs scheduled, nothing watched — so
 * there is room precisely when there is something to say, and it is gone by the
 * time the rail has real content to show. Home is one composition that fits the
 * window without scrolling, and a full-width card would have been the one thing
 * on that screen able to push the brain out of it.
 *
 * ## It reads real state
 *
 * Every step is derived from a capability probe or a count, never from a
 * "completed" flag. A flag drifts: reinstall a bot token and a wizard that
 * remembered you had done it once never mentions it again. The checklist asks
 * the same question the rest of the dashboard asks and gets the same answer.
 */

const DISMISSED = 'cleo.onboarding.dismissed';

export interface OnboardingProps {
  caps: CapabilityReport[];
  /** How many watches, automations and links exist. Zero is the interesting case. */
  counts: { watches: number; automations: number; links: number };
}

interface Step {
  id: string;
  what: string;
  why: string;
  done: boolean;
  action: { label: string; onSelect: () => void };
}

function usable(caps: CapabilityReport[], id: string): boolean {
  const report = caps.find((c) => c.id === id);
  return report?.state.status === 'ready' || report?.state.status === 'degraded';
}

export function Onboarding({ caps, counts }: OnboardingProps): ReactElement | null {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED) === 'true';
    } catch {
      // A private window, or storage refused. Showing it is the safe failure.
      return false;
    }
  });

  const steps: Step[] = [
    {
      id: 'reach',
      what: 'Connect a channel',
      why: 'So she can reach you when you are not looking at this page.',
      done: usable(caps, 'channel.telegram') || usable(caps, 'channel.discord'),
      action: { label: 'Settings', onSelect: () => go('settings') },
    },
    {
      id: 'monitor',
      what: 'Watch something',
      why: 'A price, a phrase, a feed. Silence until it happens.',
      done: counts.watches > 0,
      action: { label: 'Add a watch', onSelect: () => go('watches') },
    },
    {
      id: 'automate',
      what: 'Write an automation',
      why: 'Something that runs without being asked.',
      done: counts.automations > 0,
      action: { label: 'Add one', onSelect: () => go('jobs') },
    },
    {
      id: 'keep',
      what: 'Keep something',
      why: '⌘K, paste a link. That is the whole interaction.',
      done: counts.links > 0,
      action: { label: 'Links', onSelect: () => go('links') },
    },
  ];

  const remaining = steps.filter((s) => !s.done);

  // Gone for good once everything is done — a checklist of ticks is furniture.
  if (dismissed || remaining.length === 0) return null;

  function dismiss(): void {
    try {
      localStorage.setItem(DISMISSED, 'true');
    } catch { /* it will come back next time, which is a tolerable failure */ }
    setDismissed(true);
  }

  return (
    <section className="onboarding" aria-label="Getting started">
      <header className="onboarding__head">
        <span className="clp-caps home__side-title">Worth doing first</span>
        <span className="onboarding__count clp-num">
          {steps.length - remaining.length}/{steps.length}
        </span>
        <button type="button" className="onboarding__hide" onClick={dismiss}
                aria-label="Hide getting started">×</button>
      </header>

      <ol className="onboarding__steps">
        {steps.map((step) => (
          <li key={step.id} className={`onboarding__step${step.done ? ' is-done' : ''}`}>
            <span className="onboarding__mark" aria-hidden="true">{step.done ? '✓' : '○'}</span>
            <div className="onboarding__body">
              <span className="onboarding__what">{step.what}</span>
              <span className="onboarding__why">{step.why}</span>
            </div>
            {!step.done && (
              <button type="button" className="onboarding__go" onClick={step.action.onSelect}>
                {step.action.label}
              </button>
            )}
          </li>
        ))}
      </ol>

      <p className="onboarding__note">
        None of these is required — running with none configured is a supported
        state, not a broken one.
      </p>
    </section>
  );
}
