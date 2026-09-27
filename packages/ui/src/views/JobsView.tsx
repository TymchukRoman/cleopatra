import { useState, type ReactElement } from 'react';
import { agenda } from '../api.js';
import { Icon } from '../design/icons.js';
import { automationTemplates } from '../api.js';
import { Clip, IconAction, Meta, PageHead, RowMenu } from '../ui/controls.js';
import { useCreate } from '../create/CreationManager.js';
import { Loading, Empty, Failed, useResource, badgeTone, when } from './shared.js';

/**
 * Jobs — what runs on its own, and what is waiting to.
 *
 * Three lists rather than one, because they answer different questions. The
 * schedule is what Cleo does without being asked, "Yours" is what you have told
 * it to do without being asked, and "Waiting on" is what it is holding for you.
 * Merging them would bury a reminder among five crons.
 *
 * Two inline forms used to live here — 170 lines for an automation and 250 for
 * a tracker, both expanded on a page whose subject is a list. Everything they
 * could make is in the creation manager now, including the two "try it" probes
 * they carried.
 */
const SCHEDULE_PRESETS: { label: string; expression: string }[] = [
  { label: 'Every weekday at 09:00', expression: '0 9 * * 1-5' },
  { label: 'Every Monday at 09:00', expression: '0 9 * * 1' },
  { label: 'Every day at 18:00', expression: '0 18 * * *' },
  { label: 'Every hour', expression: '0 * * * *' },
];

function AutomationRuns({ name }: { name: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState<{ at: string; result: string }[] | null>(null);

  async function toggle(): Promise<void> {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (!runs) setRuns((await agenda.automationRuns(name)).runs);
  }

  return (
    <>
      <button type="button" className="journal__toggle" onClick={() => void toggle()}
              aria-expanded={open}>
        {open ? 'Hide earlier answers' : 'Earlier answers'}
      </button>
      {open && runs && (
        runs.length <= 1
          ? <p className="journal__note">Nothing earlier yet — this has run once.</p>
          : (
            <ol className="journal__lines">
              {runs.slice(1).map((run, i) => (
                <li className="journal__line" key={`${run.at}-${i}`}>
                  <span className="clp-num journal__at">{run.at.slice(0, 10)}</span>
                  <span className="journal__text">
                    {run.result.length > 120 ? `${run.result.slice(0, 120)}…` : run.result}
                  </span>
                </li>
              ))}
            </ol>
          )
      )}
    </>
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
/**
 * Ready-made automations (D-80).
 *
 * The automate pillar has been complete since D-49 and almost nobody writes a
 * second automation, because the box asks you to invent a schedule *and* a
 * prompt at once, in a product where getting either wrong spends quota
 * unattended. These are the examples that make the third one obvious.
 *
 * The prompt is shown in full before installing, and what lands is an ordinary
 * automation — same table, same editor, same delete. A one-click agent whose
 * contents you cannot read is the thing this product's approval model exists to
 * refuse, and a template library is exactly where that would creep in.
 */
function Templates({ onInstalled }: { onInstalled: () => void }): ReactElement | null {
  const { data, error, loading, reload } = useResource(() => automationTemplates.list());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (loading || error || !data) return null;

  const installed = new Set(data.installed);
  const available = data.templates.filter((t) => !installed.has(t.id));
  if (available.length === 0) return null;

  async function install(id: string): Promise<void> {
    setBusy(id);
    setProblem(null);
    try {
      await automationTemplates.install(id);
      reload();
      onInstalled();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="tpl">
      <button type="button" className="tpl__toggle" aria-expanded={open}
              onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide' : `Start from one of ${available.length} ready-made`}
      </button>

      {open && (
        <ul className="rows tpl__list">
          {available.map((t) => (
            <li className="row" key={t.id}>
              <div className="row__main">
                <span className="row__title"><Clip>{t.name}</Clip></span>
                <span className="row__sub"><Clip>{t.about}</Clip></span>
                {/* In full, before it is installed. Nothing hidden. */}
                <details className="tpl__prompt">
                  <summary>What it will do</summary>
                  <p>{t.prompt}</p>
                </details>
              </div>
              <div className="row__meta">
                <Meta tone="quiet" num>{t.expression}</Meta>
              </div>
              <div className="row__acts">
                <IconAction
                  label={`Add ${t.name}`} icon={Icon.plus({ size: 15 })}
                  disabled={busy !== null}
                  onSelect={() => void install(t.id)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="clp-field__error">{problem}</p>}
    </section>
  );
}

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

/** Where an automation's answer goes, in the words the menu uses. */
const DELIVER_LABEL: Record<string, string> = {
  notify: 'to a message', artifact: 'to the Library', both: 'both ways',
};

export function JobsView(): ReactElement {
  /** This morning's digest as it would read, composed without sending (D-60). */
  const [preview, setPreview] = useState<
    { items: { priority: number; text: string }[]; footer: string; quiet: boolean } | null
  >(null);
  const create = useCreate();
  const { data, error, loading, reload } = useResource(() => agenda.jobs(), [create.created]);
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

  async function showPreview(): Promise<void> {
    setPreview(await agenda.previewDigest());
  }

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
      {preview && (
        <div className="clp-alert" role="status">
          <div className="clp-alert__body">
            <div className="clp-alert__title">
              {preview.quiet ? 'A quiet morning — nothing would be sent' : 'This morning would say'}
            </div>
            {preview.items.map((item, i) => <p key={i}>• {item.text}</p>)}
            {preview.footer && <p>{preview.footer}</p>}
          </div>
          <button type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                  onClick={() => setPreview(null)}>
            Close
          </button>
        </div>
      )}

      {data.digestPaused && (
        <div className="clp-alert clp-alert--warn" role="status">
          <div className="clp-alert__body">
            <div className="clp-alert__title">The morning digest has stopped itself</div>
            <p>
              {data.digestUnopened
                ? `${data.digestUnopened} mornings went unopened, so Cleo stopped sending them.`
                : 'It went unread for long enough that Cleo stopped sending it.'}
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

      <PageHead
        title="Jobs"
        info={
          <>
            What runs on its own, and what is waiting to. The schedule answers
            “what does Cleo do without me”; the list below it answers “what is
            Cleo holding for me”.
          </>
        }
      >
        {/* Pausing existed as a chat command and nowhere else, so the one screen
            listing what runs unattended offered no way to stop it. */}
        <IconAction
          label={data.paused ? 'Resume background work' : 'Pause all background work'}
          icon={Icon.clock({ size: 16 })}
          on={data.paused}
          below
          disabled={busy === 'pause'}
          onSelect={() => void act(
            'pause',
            () => agenda.setPaused(!data.paused),
            data.paused ? 'Background work resumed.' : 'Background work paused.',
          )}
        />
      </PageHead>

      <h3 className="clp-caps section-title">Schedule</h3>
      {data.jobs.filter((j) => !j.custom).length === 0 ? (
        <Empty title="Nothing is scheduled" mark="shabti">
          The clock is not running. That is a bug rather than a setting — Cleo
          schedules its own upkeep at boot.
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
                      something, rather than at seven tomorrow morning. It is the
                      one inline action: frequent, and the only one you reach for
                      without thinking. */}
                  <IconAction
                    label="Run it now" icon={Icon.refresh({ size: 15 })}
                    disabled={busy === j.name}
                    onSelect={() => void act(
                      j.name,
                      () => agenda.runJob(j.name),
                      `${j.name} is running — it will show up on Home when it finishes.`,
                    )}
                  />
                  <RowMenu
                    label={`Actions for ${j.name}`}
                    items={[
                      /*
                       * Preview, for the one job whose "Run now" messages you
                       * (D-60). Checking a schedule change should not require
                       * sending yourself a digest.
                       */
                      ...(j.name === 'digest'
                        ? [{
                          label: 'Preview this morning', icon: Icon.sun({ size: 15 }),
                          onSelect: () => void showPreview(),
                        }]
                        : []),
                      {
                        /*
                         * Two jobs refuse to be paused, and the item says so
                         * rather than being absent: a control that is missing
                         * reads as a gap, and one that explains itself reads as
                         * a decision. Disabled with the reason in the label.
                         */
                        label: j.essential
                          ? 'Cannot be paused — things would stop silently'
                          : j.enabled === false ? 'Resume it' : 'Pause it',
                        icon: Icon.clock({ size: 15 }),
                        disabled: busy === j.name || j.essential,
                        onSelect: () => void act(
                          j.name,
                          () => agenda.setJob(j.name, { enabled: j.enabled === false }),
                          j.enabled === false ? `${j.name} runs again.` : `${j.name} is paused.`,
                        ),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="jobs-head" style={{ marginTop: 'var(--sp-6)' }}>
        <h3 className="clp-caps section-title">Yours</h3>
        <IconAction
          label="Write an automation" icon={Icon.plus({ size: 16 })}
          onSelect={() => create.open({ entity: 'automation' })}
        />
      </div>

      <Templates onInstalled={reload} />

      {(data.automations ?? []).length === 0 ? (
        <Empty title="No automations of your own yet" mark="shabti">
          The five above are Cleo's own. Write one that does what you would otherwise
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
                {/* In words, not cron — and a waiting one-off can be moved
                    rather than deleted and rewritten (D-64). */}
                <td>
                  {a.runAt && !a.ranAlready ? (
                    <input
                      className="clp-input clp-input--sm" type="datetime-local"
                      aria-label={`When ${a.name} runs`}
                      defaultValue={a.runAt.slice(0, 16)}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        void act(
                          a.name,
                          () => agenda.rescheduleAutomation(a.name, new Date(e.target.value).toISOString()),
                          `${a.name} moved.`,
                        );
                      }}
                    />
                  ) : a.describes}
                </td>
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
                  {/*
                    * And what it said before that (D-64). One slot meant a
                    * weekly summary could be compared with nothing.
                    */}
                  {a.lastRunAt && <AutomationRuns name={a.name} />}
                </td>
                <td className="automation-actions">
                  {/*
                    * Where it delivers is *state*, so it is shown as a chip and
                    * changed from the menu. It used to be a `<select>` in the
                    * cell, which meant every row carried a dropdown for a
                    * setting almost nobody changes twice.
                    */}
                  <Meta tone="quiet">{DELIVER_LABEL[a.deliver ?? 'notify']}</Meta>
                  {/*
                    * A finished one-off has no Pause and no Resume (D-62).
                    *
                    * It was disabled when it ran, so the row offered Resume —
                    * which succeeded, returned ok, and did nothing, because
                    * `oneOffState` reports `finished` and the scheduler skips
                    * it. Saying "ran once" is the honest control: none.
                    */}
                  {a.ranAlready && <Meta tone="quiet">ran once</Meta>}
                  <RowMenu
                    label={`Actions for ${a.name}`}
                    items={[
                      /*
                       * Run now, for the ones you wrote (D-60). The built-ins
                       * have had this since D-49 and the owner's own automations
                       * did not — which is backwards: yours is the one you have
                       * just written and want to see work before seven tomorrow
                       * morning.
                       */
                      ...(a.ranAlready ? [] : [{
                        label: 'Run it now', icon: Icon.refresh({ size: 15 }),
                        onSelect: () => void act(a.name, () => agenda.runJob(a.name), `${a.name} ran.`),
                      }]),
                      ...(a.ranAlready ? [] : [{
                        label: a.enabled ? 'Pause it' : 'Resume it',
                        icon: Icon.clock({ size: 15 }),
                        onSelect: () => void act(
                          a.name,
                          () => agenda.setAutomationEnabled(a.name, !a.enabled),
                          a.enabled ? `${a.name} paused.` : `${a.name} resumed.`,
                        ),
                      }]),
                      /* Changed in place: where an answer goes is the thing most
                         likely to be wrong on the first try, and rewriting the
                         whole automation to fix it would be absurd. */
                      ...(['notify', 'artifact', 'both'] as const)
                        .filter((where) => where !== (a.deliver ?? 'notify'))
                        .map((where, i) => ({
                          label: `Deliver ${DELIVER_LABEL[where]}`,
                          icon: Icon.send({ size: 15 }),
                          separated: i === 0,
                          onSelect: () => void act(
                            a.name,
                            () => agenda.setAutomationDelivery(a.name, where),
                            `${a.name} now delivers ${DELIVER_LABEL[where]}.`,
                          ),
                        })),
                      {
                        label: 'Delete', icon: Icon.trash({ size: 15 }),
                        danger: true, separated: true,
                        onSelect: () => void act(
                          a.name, () => agenda.removeAutomation(a.name), `${a.name} deleted.`),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="jobs-head" style={{ marginTop: 'var(--sp-6)' }}>
        <h3 className="clp-caps section-title">Waiting on</h3>
        {/*
          * Three things, three buttons, one form each.
          *
          * This used to be a 250-line inline form with a kind selector that
          * changed which of eleven fields were shown. The distinction between
          * the three is worth showing rather than explaining — a reminder fires
          * at a time, a follow-up fires *unless* it has been dealt with, and a
          * watch never fires on a clock at all — and three named buttons show it
          * better than a dropdown did.
          */}
        <IconAction
          label="Remind me about something" icon={Icon.clock({ size: 16 })}
          onSelect={() => create.open({ entity: 'reminder' })}
        />
        <IconAction
          label="Follow up on something" icon={Icon.seal({ size: 16 })}
          onSelect={() => create.open({ entity: 'follow-up' })}
        />
        <IconAction
          label="Watch a page" icon={Icon.eye({ size: 16 })}
          onSelect={() => create.open({ entity: 'watch' })}
        />
      </div>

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
                <td>
                  {t.what}
                  {/* Colour is never the only channel (D-19 §4). */}
                  {t.paused && <span className="tracker-held"> — held</span>}
                </td>
                <td className="clp-num">{when(t.dueAt)}</td>
                <td>
                  {/*
                    * Two intentions, two items (D-60).
                    *
                    * One × used to call `satisfy()`, recording "the thing
                    * happened" whether the owner meant that or "never mind".
                    * A follow-up exists to tell those apart, so the row still
                    * asks — as two menu items rather than two buttons wedged
                    * beside two others.
                    *
                    * Held, and visibly so (D-64): pausing removed the row from
                    * this screen — along with the only control that could bring
                    * it back — and did not stop it firing either.
                    */}
                  <RowMenu
                    label={`Actions for ${t.what}`}
                    items={[
                      {
                        label: t.paused ? 'Let it run again' : 'Hold it for now',
                        icon: Icon.clock({ size: 15 }),
                        onSelect: () => void act(
                          t.id,
                          () => agenda.pauseTracker(t.id, !t.paused),
                          t.paused ? 'Running again.' : 'Held.',
                        ),
                      },
                      /*
                       * Not now (D-62). A reminder could fire or be dropped and
                       * nothing between, so "after lunch" meant dropping it and
                       * writing a new one — which is how a reminder system stops
                       * being trusted with anything.
                       */
                      ...(t.kind === 'reminder' && !t.paused ? [{
                        label: 'Snooze an hour', icon: Icon.clock({ size: 15 }),
                        onSelect: () => void act(
                          t.id, () => agenda.snoozeTracker(t.id, 60), 'In an hour.'),
                      }] : []),
                      ...(t.kind === 'follow-up' ? [{
                        label: 'It happened', icon: Icon.check({ size: 15 }), separated: true,
                        onSelect: () => void act(
                          t.id, () => agenda.dropTracker(t.id), 'Marked done.'),
                      }] : []),
                      {
                        label: 'Never mind', icon: Icon.close({ size: 15 }),
                        danger: true, separated: t.kind !== 'follow-up',
                        onSelect: () => void act(
                          t.id, () => agenda.cancelTracker(t.id), 'Dropped.'),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/*
        * What was decided, and which way (D-64).
        *
        * `satisfied` and `cancelled` were split in D-60 because telling
        * them apart is the whole reason a follow-up is not a reminder —
        * and then stored where nothing could read them.
        */}
      {(data.settledTrackers ?? []).length > 0 && (
        <>
          <h3 className="clp-caps section-title" style={{ marginTop: 'var(--sp-6)' }}>
            Settled
          </h3>
          <ul className="settings-list">
            {(data.settledTrackers ?? []).map((t) => (
              <li className="settings-row" key={t.id}>
                <span className={`clp-badge ${badgeTone(t.outcome ?? '')}`}>
                  {t.outcome === 'satisfied' ? 'done'
                    : t.outcome === 'cancelled' ? 'never mind' : 'fired'}
                </span>
                <span className="settings-row__what">{t.what}</span>
                <span className="settings-row__when">{when(t.at)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
