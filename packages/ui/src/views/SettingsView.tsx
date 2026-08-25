import { useEffect, useState, type ReactElement } from 'react';
import {
  preferences as prefsApi, activities as activityApi,
  type CapabilityReport, type Summary, type Preferences,
} from '../api.js';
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

export function SettingsView({ caps, summary, onChanged }: {
  caps: CapabilityReport[]; summary: Summary; onChanged: () => void;
}): ReactElement {
  return (
    <div className="stack">
      <Capabilities caps={caps} summary={summary} onChanged={onChanged} />
      <Rhythm />
      <Backups />
      <ServiceBlock />
      <Motion />
    </div>
  );
}
