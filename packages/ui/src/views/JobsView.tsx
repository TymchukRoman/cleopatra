import { useState, type ReactElement } from 'react';
import { api, agenda } from '../api.js';
import { Icon } from '../design/icons.js';
import { takeHandoff } from '../palette-actions.js';
import { Loading, Empty, Failed, useResource, badgeTone, when } from './shared.js';

/**
 * Jobs — what runs on its own, and what is waiting to.
 *
 * Two lists rather than one, because they answer different questions. The
 * schedule answers "what does she do without me"; the trackers answer "what is
 * she holding for me". Merging them would bury a reminder among five crons.
 */
/**
 * Writing an automation (D-49).
 *
 * Presets rather than a bare cron box. "0 9 * * 1" is not something most people
 * should have to produce, and the four shapes below cover almost everything a
 * personal automation actually wants — the expression is still shown, and still
 * editable, for the case they do not.
 *
 * The schedule comes back in words from the server before it is saved, because a
 * schedule you cannot read is one you cannot check.
 */
const SCHEDULE_PRESETS: { label: string; expression: string }[] = [
  { label: 'Every weekday at 09:00', expression: '0 9 * * 1-5' },
  { label: 'Every Monday at 09:00', expression: '0 9 * * 1' },
  { label: 'Every day at 18:00', expression: '0 18 * * *' },
  { label: 'Every hour', expression: '0 * * * *' },
];

function AutomationAdd({ onAdded }: { onAdded: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [expression, setExpression] = useState(SCHEDULE_PRESETS[0]!.expression);
  /**
   * Where the answer goes (D-49).
   *
   * `notify` is the default because it is the old behaviour and the right one
   * for "three things are due today". A weekly summary is the other case: as a
   * chat message it cannot be searched, diffed, or opened next month.
   */
  const [deliver, setDeliver] = useState<'notify' | 'artifact' | 'both'>('notify');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await agenda.addAutomation({ name: name.trim(), prompt: prompt.trim(), expression, deliver });
      setName(''); setPrompt('');
      setOpen(false);
      onAdded();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className="clp-btn clp-btn--secondary clp-btn--sm" type="button" onClick={() => setOpen(true)}>
        New automation
      </button>
    );
  }

  return (
    <form className="automation-add" onSubmit={(e) => void submit(e)}>
      <label className="clp-field">
        <span className="clp-field__label">Called</span>
        <input className="clp-input" type="text" value={name} placeholder="week-ahead" autoFocus
          onChange={(e) => setName(e.target.value)} />
      </label>

      <label className="clp-field">
        <span className="clp-field__label">When</span>
        <select className="clp-input" value={expression} onChange={(e) => setExpression(e.target.value)}>
          {SCHEDULE_PRESETS.map((p) => (
            <option key={p.expression} value={p.expression}>{p.label}</option>
          ))}
          {/* Anything the presets do not cover stays reachable rather than
              impossible — the server validates whatever arrives. */}
          {!SCHEDULE_PRESETS.some((p) => p.expression === expression) && (
            <option value={expression}>{expression}</option>
          )}
        </select>
      </label>

      <label className="clp-field">
        <span className="clp-field__label">Where the answer goes</span>
        <select className="clp-input" value={deliver}
                onChange={(e) => setDeliver(e.target.value as typeof deliver)}>
          <option value="notify">Message me</option>
          <option value="artifact">Save it to the Library</option>
          <option value="both">Both</option>
        </select>
      </label>

      <label className="clp-field automation-add__wide">
        <span className="clp-field__label">Do this</span>
        <textarea className="clp-input" rows={2} value={prompt}
          placeholder="Summarise what is due this week and anything I have not replied to."
          onChange={(e) => setPrompt(e.target.value)} />
      </label>

      <div className="automation-add__actions">
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit"
          disabled={busy || !name.trim() || !prompt.trim()}>
          {busy ? 'Adding…' : 'Add automation'}
        </button>
        <button className="clp-btn clp-btn--ghost clp-btn--md" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>

      <p className="automation-add__note">
        It runs in the background, so it defers when quota is spent rather than
        failing. Ten active at once, and nothing may fire more often than every
        fifteen minutes.
      </p>
      {problem && <p className="clp-field__error automation-add__wide">{problem}</p>}
    </form>
  );
}

/**
 * Setting something to watch, by hand.
 *
 * Three kinds, and the difference is worth showing rather than explaining: a
 * reminder fires at a time, a follow-up fires at a time *unless* it has been
 * dealt with, and a watch never fires on a clock at all. Choosing the kind
 * changes whether the time field is even there, which teaches the distinction
 * better than a paragraph would.
 */
function TrackerAdd({ onAdded }: { onAdded: () => void }): ReactElement {
  // Prefilled when ⌘K sent something here. Read once, at mount, so typing over
  // it is not undone on the next render.
  /**
   * Prefilled when ⌘K sent something here.
   *
   * A watch handoff carries a URL and arrives with the kind already set, so the
   * palette can capture an address in one keystroke and still let the owner
   * choose what the watch is actually waiting for (D-55).
   */
  const handedWatch = useState(() => takeHandoff('watch'))[0];
  const [kind, setKind] = useState<'reminder' | 'follow-up' | 'watch'>(
    handedWatch ? 'watch' : 'reminder',
  );
  const [what, setWhat] = useState(() => handedWatch ?? takeHandoff('remind') ?? '');
  const [dueAt, setDueAt] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * What the watch is actually waiting for (D-55).
   *
   * `watchFor` has been a typed union of four modes since watches shipped, and
   * the form never sent one — so every watch made from the dashboard was the
   * whole-page hash, which `api.ts` itself describes as firing "on adverts and
   * datestamps". A monitor that cries wolf is one you stop reading, so the
   * noisy mode is no longer the only one you can pick.
   */
  const [mode, setMode] = useState<'page' | 'phrase' | 'number' | 'feed'>('page');
  const [phrase, setPhrase] = useState('');
  const [phraseOp, setPhraseOp] = useState<'appears' | 'disappears'>('appears');
  const [numberOp, setNumberOp] = useState<'above' | 'below'>('below');
  const [threshold, setThreshold] = useState('');
  const [numberLabel, setNumberLabel] = useState('');

  const needsTime = kind !== 'watch';
  /**
   * A watch is a page that gets fetched, so it needs an address.
   *
   * Checked here as well as on the server so the button explains itself before
   * a round trip — nothing polls a sentence, and a watch on "the boiler
   * delivery" would sit in the list forever looking like it was doing something.
   */
  const watchableUrl = (() => {
    if (kind !== 'watch') return true;
    try {
      const u = new URL(what.trim());
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  })();

  /** The chosen mode, in the shape the server validates. */
  function watchSpec(): NonNullable<Parameters<typeof agenda.addTracker>[0]['watchFor']> {
    switch (mode) {
      case 'phrase':
        return { mode: 'phrase', op: phraseOp, phrase: phrase.trim() };
      case 'number':
        return {
          mode: 'number', op: numberOp, threshold: Number(threshold),
          ...(numberLabel.trim() ? { label: numberLabel.trim() } : {}),
        };
      case 'feed':
        return { mode: 'feed' };
      default:
        return { mode: 'page' };
    }
  }

  /** A mode that needs a value cannot be submitted without one. */
  const watchReady = kind !== 'watch'
    || (mode === 'phrase' ? phrase.trim().length > 0
      : mode === 'number' ? threshold.trim() !== '' && !Number.isNaN(Number(threshold))
        : true);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!what.trim()) return;

    setBusy(true);
    setProblem(null);
    try {
      await agenda.addTracker({
        kind,
        what: what.trim(),
        // A local datetime string; the server reads it as a real time.
        ...(needsTime && dueAt ? { dueAt: new Date(dueAt).toISOString() } : {}),
        ...(kind === 'watch' ? { watchFor: watchSpec() } : {}),
      });
      setWhat('');
      setDueAt('');
      onAdded();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="tracker-add" onSubmit={(e) => void submit(e)}>
      <select className="clp-input" value={kind} aria-label="Kind"
        onChange={(e) => setKind(e.target.value as typeof kind)}>
        <option value="reminder">Remind me</option>
        <option value="follow-up">Follow up unless done</option>
        <option value="watch">Watch for a change</option>
      </select>

      <input className="clp-input" type={kind === 'watch' ? 'url' : 'text'} value={what} aria-label="What"
        placeholder={kind === 'watch'
          ? 'A page to check — https://…'
          : 'What should I remind you about?'}
        onChange={(e) => setWhat(e.target.value)}
      />

      {/* A watch has no time, because it fires on change and never on a clock.
          Showing a disabled field would imply it might. */}
      {needsTime && (
        <input className="clp-input" type="datetime-local" value={dueAt} aria-label="When"
          onChange={(e) => setDueAt(e.target.value)}
        />
      )}

      {kind === 'watch' && (
        <>
          <select className="clp-input" value={mode} aria-label="Watch for"
            onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="page">Any change to the page</option>
            <option value="phrase">A phrase appearing or going</option>
            <option value="number">A number crossing a threshold</option>
            <option value="feed">New entries in a feed</option>
          </select>

          {mode === 'phrase' && (
            <>
              <select className="clp-input" value={phraseOp} aria-label="Phrase changes"
                onChange={(e) => setPhraseOp(e.target.value as typeof phraseOp)}>
                <option value="appears">appears</option>
                <option value="disappears">disappears</option>
              </select>
              <input className="clp-input" value={phrase} aria-label="Phrase"
                placeholder="in stock" onChange={(e) => setPhrase(e.target.value)} />
            </>
          )}

          {mode === 'number' && (
            <>
              <select className="clp-input" value={numberOp} aria-label="Number crosses"
                onChange={(e) => setNumberOp(e.target.value as typeof numberOp)}>
                <option value="below">goes below</option>
                <option value="above">goes above</option>
              </select>
              <input className="clp-input" type="number" value={threshold} aria-label="Threshold"
                placeholder="250" onChange={(e) => setThreshold(e.target.value)} />
              <input className="clp-input" value={numberLabel} aria-label="Which number"
                placeholder="which number, if the page has several"
                onChange={(e) => setNumberLabel(e.target.value)} />
            </>
          )}
        </>
      )}

      <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit"
        disabled={busy || !what.trim() || (needsTime && !dueAt) || !watchableUrl || !watchReady}>
        {busy ? 'Adding…' : 'Add'}
      </button>

      {kind === 'watch' && (
        <p className="tracker-add__note">
          Checked every fifteen minutes. She will say <em>that</em> it changed and
          where — never what it now says, because the page is written by someone else.
          {mode === 'page' && ' Any change means adverts and datestamps count too;'
            + ' the other modes are quieter.'}
        </p>
      )}
      {what.trim() && !watchableUrl && (
        <p className="clp-field__error tracker-add__error">
          A watch needs a web address — that is what gets checked. For anything
          else, set a reminder or a follow-up.
        </p>
      )}
      {problem && <p className="clp-field__error tracker-add__error">{problem}</p>}
    </form>
  );
}

/**
 * Changing when a built-in runs (D-49).
 *
 * The schedules were constants in the source: "the digest at 07:30" was a
 * decision made once, for everyone, and the only way past it was an edit and a
 * rebuild. The presets are the shapes people actually want; the expression is
 * still shown and still editable for the case they do not.
 */
function ScheduleCell({ job, onChanged }: {
  job: { name: string; expression: string; essential?: boolean };
  onChanged: () => void;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(job.expression);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await agenda.setJob(job.name, { expression: draft.trim() });
      setEditing(false);
      onChanged();
    } catch (err) {
      // The floor, the unreadable expression, the essential job — all arrive
      // here as sentences, and all of them are worth reading.
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <button type="button" className="jobs-row__schedule" onClick={() => setEditing(true)}>
        {describeCron(job.expression)}
      </button>
    );
  }

  return (
    <form className="jobs-row__schedule-edit"
          onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <select className="clp-input clp-input--sm" value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={`Schedule for ${job.name}`}>
        {[...SCHEDULE_PRESETS, ...(SCHEDULE_PRESETS.some((p) => p.expression === job.expression)
          ? [] : [{ label: describeCron(job.expression), expression: job.expression }])]
          .map((preset) => (
            <option key={preset.expression} value={preset.expression}>{preset.label}</option>
          ))}
      </select>
      <input className="clp-input clp-input--sm" value={draft} aria-label="Cron expression"
             onChange={(e) => setDraft(e.target.value)} />
      <button className="clp-btn clp-btn--secondary clp-btn--sm" type="submit" disabled={busy}>
        Save
      </button>
      <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
              onClick={() => { setEditing(false); setDraft(job.expression); setProblem(null); }}>
        Cancel
      </button>
      {problem && <span className="clp-field__error">{problem}</span>}
    </form>
  );
}

/**
 * A cron expression in words, for the common shapes.
 *
 * The gateway sends `describes` for the owner's own automations; the built-ins
 * are named in code and there is nowhere to attach one, so the same few shapes
 * are recognised here. Anything unfamiliar shows the expression, which is
 * honest rather than a confident sentence about the wrong schedule.
 */
function describeCron(expression: string): string {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return expression;

  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  const at = (h: string, m: string): string => `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const plain = /^\d+$/;

  if (plain.test(min) && plain.test(hour) && dom === '*' && mon === '*') {
    if (dow === '*') return `daily at ${at(hour, min)}`;
    if (plain.test(dow)) return `${DAYS[Number(dow) % 7]}s at ${at(hour, min)}`;
    if (dow === '1-5') return `weekdays at ${at(hour, min)}`;
  }
  if (min === '*' && hour === '*') return 'every minute';
  const every = /^\*\/(\d+)$/.exec(min);
  if (every && hour === '*') return `every ${every[1]} minutes`;
  if (plain.test(min) && hour === '*') return `hourly at ${min} past`;
  return expression;
}

export function JobsView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => agenda.jobs());
  const [busy, setBusy] = useState<string | null>(null);
  /**
   * What the last action did.
   *
   * "Run now" used to be a button that returned an activity nobody rendered and
   * threw its failures into an unhandled rejection — so when every no-body POST
   * was coming back 400, it looked exactly like a button that did nothing. A
   * control that starts unattended work has to say that it started it.
   */
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  async function act(key: string, run: () => Promise<unknown>, said: string): Promise<void> {
    setBusy(key);
    setNote(null);
    try {
      await run();
      setNote({ text: said, bad: false });
      reload();
    } catch (err) {
      // Said out loud rather than swallowed or thrown into the console.
      setNote({ text: err instanceof Error ? err.message : String(err), bad: true });
    } finally { setBusy(null); }
  }

  if (loading) return <Loading />;
  if (error) return <Failed reason={error} />;
  if (!data) return <Failed reason="No answer from the gateway." />;

  return (
    <div className="stack">
      {/*
        * She stopped the mornings herself, and nothing used to say so (D-55).
        *
        * `digest.paused` is a different setting from `enabled`, so the row below
        * went on showing the digest as scheduled with a next run while it had
        * been returning early every morning for weeks. The owner was told once,
        * by a notification, and then never again.
        */}
      {data.digestPaused && (
        <div className="clp-alert clp-alert--warn" role="status">
          <div className="clp-alert__body">
            <div className="clp-alert__title">The morning digest has stopped itself</div>
            <p>
              {data.digestUnopened
                ? `${data.digestUnopened} mornings went unopened, so she stopped sending them.`
                : 'It went unread for long enough that she stopped sending it.'}
              {' '}Nothing else is affected — watches and reminders still run.
            </p>
          </div>
          <button
            type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
            disabled={busy === 'digest'}
            onClick={() => void act('digest', () => agenda.resumeDigest(), 'The mornings are back.')}
          >
            Start them again
          </button>
        </div>
      )}

      {data.paused && (
        <div className="clp-alert clp-alert--warn" style={{ marginBottom: 'var(--sp-4)' }}>
          <div className="clp-alert__title">Background work is paused</div>
          <div>Nothing scheduled will run until you resume it.</div>
        </div>
      )}

      {note && (
        <p className={note.bad ? 'clp-field__error' : 'jobs-note'} role="status">{note.text}</p>
      )}

      <div className="jobs-head">
        <h3 className="clp-caps section-title">Schedule</h3>
        {/* Pausing existed as a chat command and nowhere else, so the one screen
            listing what runs unattended offered no way to stop it. */}
        <button
          className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
          disabled={busy === 'pause'}
          onClick={() => void act(
            'pause',
            () => agenda.setPaused(!data.paused),
            data.paused ? 'Background work resumed.' : 'Background work paused.',
          )}
        >
          {data.paused ? 'Resume background work' : 'Pause background work'}
        </button>
      </div>
      {data.jobs.filter((j) => !j.custom).length === 0 ? (
        <Empty title="Nothing is scheduled">
          The clock is not running. That is a bug rather than a setting — Cleopatra
          schedules her own upkeep at boot.
        </Empty>
      ) : (
        <table className="clp-table">
          <thead>
            <tr><th>Job</th><th>What it does</th><th>Schedule</th><th>Next</th><th /></tr>
          </thead>
          <tbody>
            {/*
              * Built-ins only. `scheduler.list()` returns the owner's own
              * automations too — they are registered on the same clock — and
              * showing them here listed each one twice, once with a Pause
              * button wired to the wrong mechanism.
              */}
            {data.jobs.filter((j) => !j.custom).map((j) => (
              <tr key={j.name} className={j.enabled === false ? 'is-paused' : undefined}>
                <td className="clp-num">
                  {j.name}
                  {j.enabled === false && <span className="clp-badge clp-badge--warn">paused</span>}
                  {j.overdue && <span className="clp-badge clp-badge--danger">not running</span>}
                </td>
                <td>
                  {j.description}
                  {/* Last error, where the owner is already looking rather than
                      in a log they have to know to open. */}
                  {j.lastError && <span className="jobs-row__error">{j.lastError}</span>}
                </td>
                <td>
                  <ScheduleCell job={j} onChanged={reload} />
                </td>
                <td className="clp-num">{j.enabled === false ? '—' : when(j.nextRun)}</td>
                <td className="jobs-row__actions">
                  {/* The moment you want this is right after configuring
                      something, rather than at seven tomorrow morning. */}
                  <button
                    className="clp-btn clp-btn--secondary clp-btn--sm" type="button"
                    disabled={busy === j.name}
                    onClick={() => void act(
                      j.name,
                      () => agenda.runJob(j.name),
                      `${j.name} is running — it will show up on Home when it finishes.`,
                    )}
                  >
                    Run now
                  </button>

                  {/*
                    * Two jobs refuse to be paused, and the button says so rather
                    * than being absent: a control that is missing reads as a gap,
                    * and one that explains itself reads as a decision.
                    */}
                  <button
                    className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
                    disabled={busy === j.name || j.essential}
                    title={j.essential
                      ? 'This one cannot be paused — other things would stop working silently.'
                      : undefined}
                    onClick={() => void act(
                      j.name,
                      () => agenda.setJob(j.name, { enabled: j.enabled === false }),
                      j.enabled === false ? `${j.name} runs again.` : `${j.name} is paused.`,
                    )}
                  >
                    {j.enabled === false ? 'Resume' : 'Pause'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="jobs-head" style={{ marginTop: 'var(--sp-6)' }}>
        <h3 className="clp-caps section-title">Yours</h3>
        <AutomationAdd onAdded={reload} />
      </div>

      {(data.automations ?? []).length === 0 ? (
        <Empty title="No automations of your own yet">
          The five above are hers. Write one that does what you would otherwise
          remember to do — a Monday summary, an evening tidy-up, a weekly check.
        </Empty>
      ) : (
        <table className="clp-table">
          <thead>
            <tr><th>Name</th><th>When</th><th>Does</th><th>Last run</th><th /></tr>
          </thead>
          <tbody>
            {(data.automations ?? []).map((a) => (
              <tr key={a.name} data-off={a.enabled ? undefined : 'true'}>
                <td className="clp-num">{a.name}</td>
                {/* In words, not cron. */}
                <td>{a.describes}</td>
                <td className="automation-does">{a.prompt}</td>
                <td className="clp-num">
                  {a.lastRunAt ? when(a.lastRunAt) : 'not yet'}
                  {/*
                    * What it actually said (D-57).
                    *
                    * The answer has been recorded — 400 characters of it — since
                    * automations shipped, and the row showed only *when* it ran.
                    * For `deliver: notify` that answer went to a chat channel and
                    * left no trace on the screen that owns the automation, so
                    * "is this thing producing anything useful" had no answer here.
                    */}
                  {a.lastResult && (
                    <span className="automation-result" title={a.lastResult}>
                      {a.lastResult.length > 90 ? `${a.lastResult.slice(0, 90)}…` : a.lastResult}
                    </span>
                  )}
                </td>
                <td className="automation-actions">
                  {/* Changed in place: where an answer goes is the thing most
                      likely to be wrong on the first try, and rewriting the whole
                      automation to fix it would be absurd. */}
                  <select
                    className="clp-input clp-input--sm" value={a.deliver ?? 'notify'}
                    aria-label={`Where ${a.name} delivers`}
                    onChange={(e) => void act(
                      a.name,
                      () => agenda.setAutomationDelivery(a.name, e.target.value as 'notify'),
                      `${a.name} now delivers to ${e.target.value}.`,
                    )}
                  >
                    <option value="notify">Message me</option>
                    <option value="artifact">To the Library</option>
                    <option value="both">Both</option>
                  </select>
                  <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button"
                    onClick={() => void act(a.name, () => agenda.setAutomationEnabled(a.name, !a.enabled),
                      a.enabled ? `${a.name} paused.` : `${a.name} resumed.`)}>
                    {a.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button className="link-remove" type="button" aria-label={`Delete ${a.name}`}
                    onClick={() => void act(a.name, () => agenda.removeAutomation(a.name), `${a.name} deleted.`)}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 className="clp-caps section-title" style={{ marginTop: 'var(--sp-6)' }}>Waiting on</h3>

      {/* Reminders could only be created by asking her in prose, through the
          `remind_me` tool. Monitoring is the primary surface (D-49); it gets a
          form. The time is a real datetime input rather than parsed text —
          "next Thursday" is a question with a wrong answer, and a reminder set
          for the wrong Thursday is indistinguishable from one that failed. */}
      <TrackerAdd onAdded={reload} />
      {data.trackers.length === 0 ? (
        <Empty title="Nothing outstanding">
          Ask me to remind you about something, follow up if you have not heard back,
          or watch a page for changes.
        </Empty>
      ) : (
        <table className="clp-table">
          <thead>
            <tr><th>Kind</th><th>What</th><th>Due</th><th /></tr>
          </thead>
          <tbody>
            {data.trackers.map((t) => (
              <tr key={t.id}>
                <td><span className={`clp-badge clp-badge--soft ${badgeTone(t.kind)}`} data-state={t.kind}>{t.kind}</span></td>
                <td>{t.what}</td>
                <td className="clp-num">{when(t.dueAt)}</td>
                <td>
                  <button
                    className="link-remove" type="button" aria-label={`Drop ${t.what}`}
                    disabled={busy === t.id}
                    onClick={() => void act(t.id, () => agenda.dropTracker(t.id), 'Dropped.')}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
