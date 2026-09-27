import { engine as engineApi, exports as exportsApi, type EngineState } from '../api.js';
import { GLYPHS } from '../design/glyphs.js';
import {
  civilDate, civilLine, decanOfYear, gloss, SEASON_MEANS,
} from '../ui/egypt.js';
import {
  Frieze, GlyphMark, HerCartouche, HER_NAME_READ, Numerals,
} from '../ui/marks.js';
import { hideable } from '../nav.js';
import { useHiddenNav } from '../nav-prefs.js';
import { InfoTip, Meta } from '../ui/controls.js';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useVisibleInterval } from '../visible-interval.js';
import {
  preferences as prefsApi, activities as activityApi, api,
  type CapabilityReport, type Summary, type Preferences, type Reach,
} from '../api.js';
import { useResource, relative } from './shared.js';
import { agenda } from '../api.js';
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

      {/*
        * Quiet until a moment, on top of the window (D-72).
        *
        * The window is a shape of the day. "Not today" and "until Friday" were
        * unaskable, so going quiet for an afternoon meant moving it and
        * remembering to move it back. An instant that has passed simply stops
        * applying — nothing has to clear it.
        */}
      <label className="clp-field">
        <span className="clp-field__label">Quiet until</span>
        <input
          className="clp-input" type="datetime-local"
          value={prefs.quietUntil ? prefs.quietUntil.slice(0, 16) : ''}
          onChange={(e) => setPrefs(prefs && {
            ...prefs,
            quietUntil: e.target.value ? new Date(e.target.value).toISOString() : '',
          })}
        />
      </label>
      <p className="settings-block__note">
        When Cleo is allowed to interrupt you, and when the morning digest arrives.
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
 * What belongs in the morning (D-60).
 *
 * The digest was all-or-nothing: an owner who read the follow-ups and ignored
 * the activity counts could only stop the whole thing, and stopping it is what
 * they did. §3 names "feedback-curated briefings"; this is the honest half —
 * the owner says what belongs rather than a model inferring it from what they
 * happened to open.
 */
function MorningSources(): ReactElement {
  const sources = useResource(() => agenda.digestSources());
  const [busy, setBusy] = useState<string | null>(null);

  const on = sources.data?.sources;

  async function set(name: 'followUps' | 'activity', value: boolean): Promise<void> {
    setBusy(name);
    try {
      await agenda.setDigestSource(name, value);
      sources.reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">What the morning includes</div>
      <ul className="settings-list">
        {([
          ['followUps', 'Follow-ups that are due'],
          ['activity', 'What ran, and what is waiting on you'],
        ] as const).map(([name, label]) => (
          <li className="settings-row" key={name}>
            <span className="settings-row__what">{label}</span>
            <button
              type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
              disabled={busy === name || !on}
              onClick={() => void set(name, !(on?.[name] ?? true))}
            >
              {on?.[name] === false ? 'Off' : 'On'}
            </button>
          </li>
        ))}
      </ul>
      <p className="settings-note">
        Turning everything off makes every morning a quiet one, which is not
        sent — the same outcome as pausing it, reached the long way.
      </p>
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


/**
 * What the rail shows (owner-reported).
 *
 * Twenty destinations is more than most people use, and the rail is full at
 * that number — the guard in `tests/e2e/rail.test.ts` fails if a twenty-first
 * is added. The previous answer to "the rail is too long" was to argue about
 * which screens everybody needs; this is the better one.
 *
 * Home and Settings are not offered: Home is where every unknown route falls
 * back to, and this switch lives on Settings, so hiding either would be a
 * one-way door.
 */
function RailItems(): ReactElement {
  const { hidden, loaded, setHidden } = useHiddenNav();
  const items = hideable();

  function toggle(id: string, show: boolean): void {
    void setHidden(show ? hidden.filter((h) => h !== id) : [...hidden, id]);
  }

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">
        The sidebar
        <InfoTip label="What hiding does">
          Hidden means off the rail, never gone. ⌘K still finds it, its
          <span className="clp-num"> g </span> shortcut still goes there, and a
          link into it still works.
        </InfoTip>
      </div>
      <p className="settings-block__note">
        {hidden.length === 0
          ? `All ${items.length + 2} destinations are on the rail.`
          : `${hidden.length} hidden. Home and Settings always stay.`}
      </p>

      <div className="rail-prefs">
        {items.map((d) => {
          const on = !hidden.includes(d.id);
          return (
            <label className="clp-check rail-prefs__row" key={d.id}>
              <input
                type="checkbox" checked={on} disabled={!loaded}
                onChange={(e) => toggle(d.id, e.target.checked)}
              />
              <span className="clp-check__box" aria-hidden="true" />
              <span className="rail-prefs__icon" aria-hidden="true">{d.icon()}</span>
              <span>{d.label}</span>
            </label>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The local model, as a service rather than as a status word (owner-reported).
 *
 * Settings said "Local model — ready" while chat said no model could be
 * reached, and both were telling the truth about different things: one asked
 * the engine registry, the other asked a provider list that had stopped
 * describing the product. The gate is fixed (D-75); this is the other half of
 * what was asked for — **the state of the service, and a button when there is
 * something to press.**
 *
 * Polled while the screen is open. Ten seconds is slow enough to be free and
 * fast enough that pressing the button visibly does something.
 */
function LocalModel(): ReactElement | null {
  const [state, setState] = useState<EngineState | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const read = useCallback(async () => {
    setState(await engineApi.get().catch(() => null));
  }, []);

  useEffect(() => { void read(); }, [read]);
  // Every ten seconds while Settings is in view, never in a hidden tab (UI audit A4).
  useVisibleInterval(() => { void read(); }, 10_000);

  const ollama = state?.ollama;
  if (!ollama) return null;

  async function start(): Promise<void> {
    setBusy(true);
    setSaid(null);
    try {
      const outcome = await engineApi.startOllama();
      setSaid(outcome.reachable
        ? 'ollama is up.'
        : 'Started it — it can take a moment to bind. This will catch up.');
      await read();
    } catch (err) {
      setSaid(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">The local model</div>

      <div className="svc">
        <span className={`svc__dot${ollama.reachable ? ' is-up' : ''}`} aria-hidden="true" />
        <div className="svc__body">
          <span className="svc__what">
            ollama {ollama.reachable ? 'is answering' : 'is not answering'}
          </span>
          <span className="svc__where clp-num">{ollama.url ?? 'no address configured'}</span>
        </div>

        {/* The distinction the old screen could not make: "install it" and
            "press this" are different sentences, and only one is a button. */}
        {!ollama.reachable && !ollama.installed && (
          <Meta tone="warn">not on this machine</Meta>
        )}
        {ollama.canStart && (
          <button
            type="button" className="clp-btn clp-btn--secondary clp-btn--sm"
            disabled={busy} onClick={() => void start()}
          >
            {busy ? 'Starting…' : 'Start ollama'}
          </button>
        )}
      </div>

      {said && <p className="settings-block__note">{said}</p>}
      {!ollama.reachable && !ollama.installed && (
        <p className="settings-block__note">
          Install ollama and it will be picked up on the next check — nothing to
          configure here.
        </p>
      )}
      {ollama.gaveUp && ollama.installed && (
        <p className="settings-block__note">
          Cleo stopped trying to start it on its own after several attempts. The
          button ignores that.
        </p>
      )}
    </section>
  );
}

/**
 * The signs — where all of D-77's borrowed material actually lives.
 *
 * Everything else this change added is one mark on a working screen: a sign
 * over an empty list, a column beside a quota window, three characters next to
 * the clock. That is the right dose there and it leaves the material
 * unexplained, which is fine — an easter egg you have to notice is the point.
 *
 * This is the page that answers, for anyone who did notice. It is folded shut,
 * so it costs one line of a screen the owner has just finished decluttering,
 * and it is last, under the settings rather than among them, because nothing in
 * it is a setting.
 */
function TheSigns(): ReactElement {
  const today = civilDate(new Date());
  const decan = decanOfYear(today);

  return (
    <section className="clp-card settings-block">
      <details className="signs">
        <summary className="signs__open">The signs</summary>

        <Frieze />

        <div className="signs__name">
          <HerCartouche height={56} />
          <p className="clp-num signs__read">{HER_NAME_READ}</p>
          <p className="settings-block__note">
            Her name, from the obelisk William Bankes brought back from Philae.
            A Greek name had no Egyptian word to borrow, so it had to be spelled
            out in sounds — and reading these against the Greek on the same
            stone is how Champollion showed, in 1822, that hieroglyphs were
            phonetic at all. The last sign is an egg. It is not a sound; it says
            the name belongs to a woman.
          </p>
        </div>

        <div className="signs__today">
          <h4 className="clp-caps">Today</h4>
          <p className="settings-block__note">
            <strong>{civilLine(today)}</strong>, year {today.year}
            {today.season && <> — {SEASON_MEANS[today.season]}.</>}
            {decan !== null && <> Decan {decan} of 36: the ten-day week, counted
              by which stars rise before dawn. Twelve of them cross a night,
              which is where the twelve hours on a clock face come from.</>}
            {today.epagomenal !== null && <> One of the five days upon the year,
              which belong to no month at all — twelve months of thirty days
              reach 360, and these are the rest.</>}
          </p>
          {/* On its own line rather than inline. A number in these marks is up
              to nine of them stacked three deep, so it is two lines tall and
              shoulders the sentence around it out of the way. */}
          <p className="signs__numerals">
            <Numerals n={today.year} size={17} />
            <span>{today.year}, as a scribe would have written it</span>
          </p>

          <p className="settings-block__note signs__aside">
            Twelve months of thirty days in three seasons, plus five over. The
            months are the Greek names the Ptolemies administered Egypt with.
            The year counts from 284, and the numerals beside it are additive
            and have no zero — you wrote a quantity by drawing that many things.
          </p>
        </div>

        <div className="signs__grid">
          {GLYPHS.map((glyph) => {
            const said = gloss(glyph.name);
            if (!said) return null;
            return (
              <div className="signs__one" key={glyph.name}>
                <span className="signs__mark"><GlyphMark name={glyph.name} size={26} /></span>
                <div>
                  <strong className="signs__title">{said.name}</strong>
                  <p className="signs__means">{said.means}</p>
                  {/* The rule the whole exercise is held to, said out loud. */}
                  <p className="signs__here">{said.here}</p>
                </div>
              </div>
            );
          })}
        </div>

        <p className="settings-block__note signs__aside">
          These twelve drift through the graph on Home, among three hundred
          plain marks. Hover one there and it will tell you the same thing.
        </p>
      </details>
    </section>
  );
}

/**
 * Getting everything out (D-110).
 *
 * The state repo backs up a SQLite file, which is a restore path rather than an
 * exit: the answer to "what if I stop using this" was "learn the schema". This
 * writes Markdown and CSV into the Library — a folder that opens in a file
 * manager, files that open in a spreadsheet, and nothing that needs Cleopatra.
 */
function Everything(): ReactElement {
  const [busy, setBusy] = useState(false);
  const [wrote, setWrote] = useState<{ path: string; files: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      setWrote(await exportsApi.write());
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="clp-card settings-block">
      <h3 className="clp-card__title">Your own copy</h3>
      <p className="settings-block__note">
        Everything Cleo holds, written out as Markdown and CSV. It opens in a
        spreadsheet or a text editor and needs nothing from her — which is the
        point: a backup is a restore path, and this is a way out.
      </p>

      <div className="settings-block__row">
        <button className="clp-btn clp-btn--md" type="button" disabled={busy}
                onClick={() => void run()}>
          {busy ? 'Writing…' : 'Write it all out'}
        </button>
      </div>

      {problem && <p className="clp-field__error">{problem}</p>}

      {wrote && (
        <p className="settings-block__note clp-num">
          {wrote.files} files under {wrote.path} in the Library.
        </p>
      )}
    </section>
  );
}

export function SettingsView({ caps, summary, reach, onChanged }: {
  caps: CapabilityReport[]; summary: Summary;
  /** Where anything urgent would land (D-102). */
  reach?: Reach | undefined;
  onChanged: () => void;
}): ReactElement {
  return (
    <div className="stack">
      <Capabilities caps={caps} summary={summary} reach={reach} onChanged={onChanged} />
      <Everything />
      <LocalModel />
      <RailItems />
      <Rhythm />
      <MorningSources />
      <Holding />
      <Backups />
      <StoredCredentials />
      <SignIns />
      <ServiceBlock />
      <Motion />
      <TheSigns />
    </div>
  );
}
