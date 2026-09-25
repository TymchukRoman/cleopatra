import { useEffect, useState, type ReactElement } from 'react';
import {
  preferences as prefsApi, activities as activityApi, api,
  type CapabilityReport, type Summary, type Preferences,
} from '../api.js';
import { useResource, relative } from './shared.js';
import { Capabilities } from '../Capabilities.js';
import { useActivityOutcome, ActivityLine } from '../activity.js';
import { motionPreference, setMotionPreference, type MotionChoice } from '../motion.js';
import { ServiceBlock } from '../Service.js';

/**
 * Settings.
 *
 * Was the Connections list and nothing else, so three things that had no home
 * lived nowhere: backups you could configure but never trigger, the quiet
 * hours and digest time `cleopatra-decisions.md` had carried as open since the
 * roadmap, and a motion switch the design requirements ask for by name.
 */

const CHOICES: { id: MotionChoice; label: string; note: string }[] = [
  { id: 'system', label: 'Follow the system', note: 'Whatever this machine is set to.' },
  { id: 'full', label: 'Full', note: 'The orb breathes and things settle in.' },
  { id: 'reduced', label: 'Reduced', note: 'Everything holds still. States stay readable.' },
];

function Motion(): ReactElement {
  const [choice, setChoice] = useState<MotionChoice>(() => motionPreference());

  function pick(next: MotionChoice): void {
    setMotionPreference(next);
    setChoice(next);
  }

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">Motion</div>
      <p className="settings-block__note">
        The system setting is honoured on its own; this is here for when you want
        less of it than the machine says, or more.
      </p>
      {/* The system's own contained tabs, exactly as the theme toggle uses
          them — a second three-state control invented here would be one more
          thing to keep looking like the first. */}
      <div className="clp-tabs clp-tabs--contained" role="group" aria-label="Motion">
        {CHOICES.map((option) => (
          <button
            key={option.id} type="button" className="clp-tab"
            aria-pressed={choice === option.id}
            data-active={choice === option.id}
            onClick={() => pick(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="settings-block__note">{CHOICES.find((c) => c.id === choice)?.note}</p>
    </section>
  );
}

function Backups(): ReactElement {
  const [activity, setActivity] = useState<string | null>(null);
  const followed = useActivityOutcome(activity, () => {});

  async function backUpNow(): Promise<void> {
    const { activity: started } = await activityApi.backupNow();
    setActivity(started.id);
  }

  return (
    <section className="clp-card settings-block">
      <div className="settings-block__row">
        <div>
          <div className="clp-card__title">Backups</div>
          <p className="settings-block__note">
            {/* The reported bug: configuring a repository produced no visible
                effect until 3 a.m., which is indistinguishable from broken. */}
            Backups run nightly. This runs one now, and says what actually
            happened — including when nothing had changed.
          </p>
        </div>
        <button className="clp-btn clp-btn--secondary clp-btn--md" type="button"
          disabled={followed?.state === 'running'} onClick={() => void backUpNow()}>
          Back up now
        </button>
      </div>
      <ActivityLine activity={followed} />
    </section>
  );
}

function Rhythm(): ReactElement {
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void prefsApi.get().then(({ preferences }) => setPrefs(preferences)).catch(() => {});
  }, []);

  async function save(): Promise<void> {
    if (!prefs) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await prefsApi.set(prefs);
      setNote(result.note);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!prefs) return <section className="clp-card settings-block" aria-busy="true" />;

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">Rhythm</div>
      <p className="settings-block__note">
        When she is allowed to interrupt you, and when the morning digest arrives.
        Approvals still expire during quiet hours — the clock pauses, so nothing
        times out while you are asleep.
      </p>

      <div className="settings-grid">
        <label className="clp-field">
          <span className="clp-field__label">Timezone</span>
          <input className="clp-input" type="text" value={prefs.timezone}
            onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}
          />
        </label>
        <label className="clp-field">
          <span className="clp-field__label">Quiet from</span>
          <input className="clp-input" type="time" value={prefs.quietStart}
            onChange={(e) => setPrefs({ ...prefs, quietStart: e.target.value })}
          />
        </label>
        <label className="clp-field">
          <span className="clp-field__label">Quiet until</span>
          <input className="clp-input" type="time" value={prefs.quietEnd}
            onChange={(e) => setPrefs({ ...prefs, quietEnd: e.target.value })}
          />
        </label>
      </div>

      <div className="settings-grid">
        <label className="clp-field">
          <span className="clp-field__label">Digest at</span>
          <input className="clp-input" type="time"
            value={`${String(prefs.digestHour).padStart(2, '0')}:${String(prefs.digestMinute).padStart(2, '0')}`}
            onChange={(e) => {
              const [h, m] = e.target.value.split(':');
              setPrefs({ ...prefs, digestHour: Number(h ?? 7), digestMinute: Number(m ?? 30) });
            }}
          />
        </label>
      </div>

      <div>
        <button className="clp-btn clp-btn--secondary clp-btn--md" type="button" disabled={busy}
          onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {note && <p className="settings-block__note">{note}</p>}
      {problem && <p className="clp-field__error">{problem}</p>}
    </section>
  );
}

/**
 * Stored credentials, and a way to remove one (D-55).
 *
 * They could be written from the dashboard and removed only with `cleo secret
 * rm` from a terminal — the wrong asymmetry, because the moment you most want a
 * token gone is the moment you have decided it leaked, and that is not a moment
 * to go looking for a shell.
 *
 * Names and dates only. A value is never shown, not even masked (Design §8).
 */
function StoredCredentials(): ReactElement {
  const stored = useResource(() => api.secrets());
  const [busy, setBusy] = useState<string | null>(null);

  const secrets = stored.data?.secrets ?? [];

  async function remove(name: string): Promise<void> {
    setBusy(name);
    try {
      await api.removeSecret(name);
      stored.reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">Stored credentials</div>
      {secrets.length === 0 ? (
        <p className="settings-note">
          Nothing stored yet. Running with none configured is a supported state (D-36).
        </p>
      ) : (
        <ul className="settings-list">
          {secrets.map((secret) => (
            <li className="settings-row" key={secret.name}>
              <span className="clp-num">{secret.name}</span>
              <span className="settings-row__when">set {relative(secret.setAt)}</span>
              {/*
                * No Remove on the dashboard password.
                *
                * The server refuses it — deleting it would drop the dashboard
                * back to no-password, which D-41 makes a change to what she
                * binds to rather than a preference. A button that is present
                * and answers 400 is the bug this whole block exists to fix, so
                * it says why instead of offering one.
                */}
              {secret.name === 'ui.password' ? (
                <span className="settings-row__when">changed in the sign-in form</span>
              ) : (
                <button
                  type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  disabled={busy === secret.name}
                  onClick={() => void remove(secret.name)}
                >
                  {busy === secret.name ? 'Removing…' : 'Remove'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="settings-note">
        Values are never shown back, here or anywhere. Removing one takes effect
        at once; whatever needed it reports <em>unconfigured</em> again.
      </p>
    </section>
  );
}

/**
 * Signed-in browsers, and a way to sign them all out (D-55).
 *
 * She can be reached from a phone over Tailscale, and there was no way to end
 * that session from here — `listSessionTokens` existed and was called by one
 * test. A count, never the tokens.
 */
function SignIns(): ReactElement {
  const sessions = useResource(() => api.sessions());
  const [busy, setBusy] = useState(false);

  async function revoke(): Promise<void> {
    setBusy(true);
    try {
      await api.revokeSessions();
      // Including this browser — the page will ask for the password again.
      window.location.reload();
    } finally {
      setBusy(false);
    }
  }

  const active = sessions.data?.active ?? 0;

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">Signed in</div>
      <p className="settings-note">
        {active === 1
          ? 'One browser is signed in — this one.'
          : `${active} browsers are signed in.`}
        {' '}Signing out everywhere ends this session too, which is the point: one
        that spared the browser you are holding could not help you when the
        browser you are worried about is elsewhere.
      </p>
      <button
        type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
        disabled={busy || active === 0}
        onClick={() => void revoke()}
      >
        {busy ? 'Signing out…' : 'Sign out everywhere'}
      </button>
    </section>
  );
}

/**
 * What quiet hours are holding (D-55).
 *
 * Notifications are held in a table and released on the first heartbeat past
 * the window. Nothing showed what was waiting, so a long quiet window and a
 * dead channel looked identical from here — both perfectly silent.
 */
function Holding(): ReactElement | null {
  const held = useResource(() => api.heldNotifications());
  const waiting = held.data?.held ?? [];

  // Nothing held is the ordinary case, and it needs no card.
  if (waiting.length === 0) return null;

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">Waiting for quiet hours to end</div>
      <ul className="settings-list">
        {waiting.map((item) => (
          <li className="settings-row" key={item.id}>
            <span className="settings-row__what">{item.text}</span>
            <span className="settings-row__when">held {relative(item.heldAt)}</span>
          </li>
        ))}
      </ul>
      <p className="settings-note">
        These go out on the first check after the window ends. Nothing is lost by
        waiting; an approval's clock is paused while it waits.
      </p>
    </section>
  );
}

export function SettingsView({ caps, summary, onChanged }: {
  caps: CapabilityReport[]; summary: Summary; onChanged: () => void;
}): ReactElement {
  return (
    <div className="stack">
      <Capabilities caps={caps} summary={summary} onChanged={onChanged} />
      <Rhythm />
      <Holding />
      <Backups />
      <StoredCredentials />
      <SignIns />
      <ServiceBlock />
      <Motion />
    </div>
  );
}
