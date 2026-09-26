import { InFlight } from './in-flight.js';
import { sweepInbox, sayInbox } from '../library/inbox.js';
import { chooseBranch } from '../jobs/branches.js';
import { Cron } from 'croner';
import type { Logger } from 'pino';

import { composeDigest, type DigestInput } from '../jobs/digest.js';
import { awake } from '../jobs/attention.js';
import { holdUntil, partOfDay } from '../jobs/timing.js';
import {
  shouldAutoPause, suppressedTopics, weighTopics, type JobHealth,
} from '../jobs/automations.js';
import { jobEnabled, jobExpression, isEssential } from '../jobs/job-settings.js';
import { needsCatchUp } from '../jobs/catch-up.js';
import { oneOffState } from '../jobs/one-off.js';
import { streakOf, reflect } from '../jobs/checkin.js';
import { PAUSE_AFTER } from '../jobs/job-book.js';
import { composeBriefing } from '../jobs/briefings.js';
import { unhealthyCapabilities, healthFingerprint } from '../capabilities/health.js';
import { isOverdue } from '../jobs/overdue.js';
import type { TrackerBook } from '../jobs/followups.js';
import type { ApprovalBook } from '../tiers/approvals.js';
import type { OwnerNotifier } from '../channels/notifier.js';
import type { ApprovalFlow } from './approval-flow.js';
import type { Store } from '../store/store.js';
import type { StorageSync } from '../sync/storage-sync.js';

/**
 * The clock (Blueprint §6, D-33).
 *
 * Everything proactive Cleopatra does starts here. Until this file existed the
 * croner primitives were tested — timezone handling, DST, quiet hours — and the
 * application never constructed a single `Cron`, so nothing was ever scheduled.
 * That is the difference between a scheduler and a scheduling library.
 *
 * Two rules the jobs below all obey:
 *
 *   **Silence is a valid outcome.** A digest with nothing in it is not sent
 *   (jobs/digest.ts); a watch that did not change says nothing. A daily message
 *   that is usually empty trains the owner to stop reading it, and then the one
 *   that matters is missed too.
 *
 *   **Pause means pause.** `/pause` sets a setting, and every job reads it. A
 *   killswitch that only stops the thing you were looking at is not a killswitch
 *   (Concerns §16).
 */

/**
 * What a job is called on a card.
 *
 * The internal name is a slug — `watches`, `digest` — and the description is a
 * sentence. Home shows the label, so it gets the sentence with the name in
 * brackets rather than either alone.
 */
function describeJob(name: string, description: string): string {
  return description ? `${description} (${name})` : name;
}

export interface SchedulerDeps {
  store: Store;
  approvals: ApprovalBook;
  approvalFlow: ApprovalFlow;
  trackers: TrackerBook;
  notifier: OwnerNotifier;
  sync: StorageSync;
  log: Logger;
  timezone: string;
  /** Cron for the digest, built from the owner's preferences. */
  digestExpression?: string;
  /**
   * Reports what is working (D-57).
   *
   * Optional so a scheduler can be built without one in tests. Without it a
   * capability that breaks after setup is reported by nothing at all: jobs and
   * watches both watch themselves, and this was the one kind of unattended
   * failure with no alarm behind it.
   */
  capabilities?: { all: () => import('@cleo/shared').CapabilityReport[] };
  /** Checks that registered endpoints still answer (D-62). */
  endpointHealth?: { checkAll: (report?: (t: string) => void) => Promise<{ checked: number; unreachable: number }> };
  /** Checks that kept links still resolve (D-60). */
  links?: { checkAll: (report?: (t: string) => void) => Promise<{ checked: number; unreachable: number }> };
  /** Polls watched pages. Absent when the sandbox is unavailable. */
  watcher?: { sweep: (report?: (text: string) => void) => Promise<void> };
  /**
   * The owner's own list of open work (ledger #132).
   *
   * Optional so a scheduler can be built without one in tests. Absent, the
   * morning simply says nothing about it — which is correct, not degraded.
   */
  todos?: import('../jobs/todo.js').TodoBook;
  /** Passages waiting to be seen again (ledger #117). */
  highlights?: import('../library/highlights.js').HighlightBook;
  /** Reading a picture, so a scanned page in the inbox can be filed (D-86). */
  seeing?: import('../capabilities/seeing.js').Seeing;
  /** The workspace root, which is where `inbox/` lives (D-86). */
  workspace?: string;
  /** The calendar, so a brief can arrive before the thing it is about (D-85). */
  calendar?: { capability(): { status: string }; list(from: Date, to: Date): Promise<{
    title: string; startsAt: string; endsAt: string; location?: string;
  }[]> };
  /** How the owner is doing, and the evening that asks (ledger #147-150). */
  checkins?: import('../jobs/checkin.js').CheckinBook;
  /**
   * The owner's own briefings, beside the morning (ledger #146).
   *
   * Composing one needs the same facts the morning gathers, and this class
   * already has them in `digestInput()` — so a briefing narrows that rather
   * than gathering its own and drifting away from it.
   */
  briefings?: import('../jobs/briefings.js').BriefingBook;
  /**
   * Today's forecast, when it is worth mentioning (ledger #151).
   *
   * A sentence or null, decided by the capability rather than here — the
   * scheduler has no business knowing what counts as notable weather. Absent
   * whenever the owner has not said where they are (D-36).
   */
  weatherLine?: () => string | null;
  /** The owner's own automations (D-49), and how to run one. */
  jobBook?: import('../jobs/job-book.js').JobBook;
  runCustomJob?: (job: { name: string; prompt: string }) => Promise<string>;
  /**
   * Narrates a job while it runs (D-49).
   *
   * Unattended work was completely invisible while it happened: the scheduler
   * created no activity, so the brain stayed at rest, Home said "nothing
   * running", and the only evidence a watch sweep had ever occurred was a
   * notification if something changed. Optional so a scheduler can be built
   * without one in tests.
   */
  activities?: import('../activity/activity.js').ActivityBook;
  /**
   * Writes an automation's answer into the Library, returning the path (D-49).
   *
   * Injected rather than done here: the scheduler has no business knowing where
   * the workspace is, and a test should be able to watch a job deliver without
   * a filesystem.
   */
  writeArtifact?: (jobName: string, text: string) => string | null;
  /** Forgets workflow runs past the window; returns how many (D-149). */
  pruneWorkflowRuns?: (cutoff: string) => number;
}

export interface ScheduledJob {
  name: string;
  expression: string;
  description: string;
  cron: Cron;
  /** Kept so the owner can run it now, out of schedule. */
  run: (report: (text: string) => void) => Promise<void>;
  /** True for the owner's own automations, which can be re-synced (D-49). */
  custom?: boolean;
}

/**
 * How long a run's record is kept.
 *
 * Longer than the question it answers — "what did that do last night" — and
 * short enough that the activity table does not become a second database.
 */
export const ACTIVITY_RETENTION_DAYS = 30;

/** Named, because a literal escape here has been mangled by a shell before. */
const NEWLINE = String.fromCharCode(10);

export class Scheduler {
  private jobs: ScheduledJob[] = [];
  private readonly inFlight = new InFlight();

  constructor(private readonly deps: SchedulerDeps) {}

  private paused(): boolean {
    return this.deps.store.getSetting('paused') === 'true';
  }

  private add(
    name: string, expression: string, description: string,
    /**
     * `report` puts a line on the activity card while the job runs.
     *
     * Every job takes it and most ignore it. The ones that take a while — the
     * watch sweep opens a container per page — are the reason unattended work
     * looked frozen: a card that says "running" for ninety seconds and nothing
     * else is indistinguishable from a card that is stuck.
     */
    run: (report: (text: string) => void) => Promise<void>,
    custom = false,
  ): void {
    /**
     * The owner's schedule, if they set one (D-49).
     *
     * Read here rather than at each `this.add(...)` call, so a built-in cannot
     * be added in a way that quietly ignores the override.
     */
    const effective = custom ? expression : jobExpression(this.deps.store, name, expression);

    // The promise is returned so croner's `protect` can see it, and the
    // in-flight guard covers a firing that overlaps a "Run now" too. A firing
    // that finds the job still running is skipped, not queued (audit A3).
    const cron = new Cron(effective, { timezone: this.deps.timezone, protect: true }, () => this.inFlight.run(name, async () => {
      await (async () => {
        /**
         * Narrated while it happens (D-49).
         *
         * Everything unattended used to run in complete silence — no activity
         * row, so the brain stayed at rest and Home said "nothing running"
         * while a watch sweep was opening containers. The row is what every
         * surface reads to know she is busy, so creating it *is* the feature.
         *
         * Skipped for the heartbeat, which fires every five minutes and would
         * otherwise fill the ledger with rows nobody wants to read.
         */
        /**
         * Paused individually, not only globally (D-49).
         *
         * Checked in the wrapper rather than inside each job, so a job added
         * later cannot forget to honour it. Essential jobs always report
         * enabled — see `job-settings.ts` for which and why.
         */
        if (!custom && !jobEnabled(this.deps.store, name)) return;

        const narrate = this.deps.activities && name !== 'heartbeat' && name !== 'approval-expiry';
        const activity = narrate
          ? this.deps.activities!.start({ kind: 'job', label: describeJob(name, description) })
          : null;

        try {
          await run((text) => {
            if (activity) this.deps.activities!.step(activity.id, text);
          });
          if (activity) this.deps.activities!.finish(activity.id, { detail: 'Done.' });
          /**
           * Written down on success, so a job that stopped firing is visible.
           *
           * Without this the scheduler's failure mode is silence, and silence is
           * exactly what a healthy quiet job looks like. The digest not running
           * for a fortnight reads identically to a fortnight with nothing worth
           * digesting.
           */
          this.deps.store.setSetting(`job.lastRun.${name}`, new Date().toISOString());
          this.deps.store.setSetting(`job.lastError.${name}`, '');
        } catch (err) {
          // One job throwing must never take the scheduler down — the digest
          // failing is not a reason for reminders to stop arriving. The
          // bookkeeping below writes to the database, which can itself be
          // busy; it is guarded so a failure to record a failure is only logged.
          this.deps.log.error({ job: name, error: String(err) }, 'scheduled job failed');
          try {
            this.deps.store.appendAudit({ taskId: null, action: 'job.failed', detail: { job: name } });
            this.deps.store.setSetting(`job.lastError.${name}`, String(err).slice(0, 300));
            if (activity) this.deps.activities!.fail(activity.id, String(err).slice(0, 300));
          } catch (recordErr) {
            this.deps.log.error({ job: name, err: recordErr }, 'could not record a job failure');
          }
        }
      })();
    }).then((ran) => {
      if (!ran) this.deps.log.warn({ job: name }, 'still running from its last firing; this one skipped');
    }).catch((err: unknown) => {
      // Only the pause check and the activity start can land here.
      this.deps.log.error({ job: name, err }, 'scheduled job could not start');
    }));
    this.jobs.push({ name, expression: effective, description, cron, run, custom });
  }

  /**
   * Runs a job now, out of schedule (issue 5).
   *
   * The Jobs page listed five things that run unattended and offered no way to
   * make any of them happen — which is exactly the moment you want one, when you
   * have just configured something and want to know whether it works before
   * seven tomorrow morning.
   *
   * Calls the job's own function rather than `cron.trigger()`: the wrapper in
   * `add` swallows the error into the log, and a manual run needs to be able to
   * fail visibly at the caller.
   */
  async runNow(name: string, report?: (text: string) => void): Promise<boolean> {
    const job = this.jobs.find((j) => j.name === name);
    if (!job) return false;

    if (this.inFlight.busy(name)) throw new Error(`"${name}" is already running. It can run again once it finishes.`);
    this.deps.store.appendAudit({ taskId: null, action: 'job.ran', detail: { job: name, by: 'owner' } });

    /**
     * No activity of its own — the caller already made one.
     *
     * `POST /api/jobs/:name/run` wraps this in `activities.run(...)`, so
     * starting a second here produced two cards for one press: "Running
     * watches" and "Checks watched pages for changes (watches)", both done, one
     * run. The steps go to the caller's card through `report` instead.
     */
    const ran = await this.inFlight.run(name, () => job.run((text) => report?.(text)));
    if (!ran) throw new Error(`"${name}" is already running. It can run again once it finishes.`);
    return true;
  }

  /**
   * Registers the owner's own automations (D-49).
   *
   * Separate from `start()` and callable again, because a job created at 14:00
   * has to begin running without a restart — a scheduler you have to reboot to
   * add to is a config file with extra steps.
   *
   * Existing custom crons are stopped first so this is idempotent: calling it
   * twice must not leave two timers firing the same job.
   */
  syncCustomJobs(): void {
    const { deps } = this;
    if (!deps.jobBook || !deps.runCustomJob) return;

    for (const job of this.jobs.filter((j) => j.custom)) job.cron.stop();
    this.jobs = this.jobs.filter((j) => !j.custom);

    for (const job of deps.jobBook.list()) {
      if (!job.enabled) continue;

      /**
       * A one-off is a moment, not a schedule (D-60).
       *
       * `finished` never arms again — a one-off that re-armed would be a timer
       * nobody asked for, spending quota on a task whose moment had gone. A
       * `due` one is registered on a minute cron so it fires on the next tick
       * and then disables itself: croner has no memory of a moment that passed
       * while the process was down, which is the same hole `isOverdue` closes
       * for recurring work.
       */
      const state = oneOffState(job);
      if (state === 'finished') continue;

      const pattern = state === 'recurring'
        ? job.expression
        : state === 'due' ? '* * * * *' : new Date(job.runAt!).toISOString();

      this.add(job.name, pattern, job.prompt.slice(0, 80), async (report) => {
        if (this.paused()) return;

        report('Thinking');

        /**
         * What happens when it fails (ledger #152).
         *
         * Until now a failure was logged by the wrapper and that was all: the
         * job could not escalate, fall back, or stop itself after failing all
         * week. The policy lives on the job so each one can differ — a morning
         * summary that fails is noise, a backup that fails is not.
         */
        let text: string;
        try {
          text = await deps.runCustomJob!({ name: job.name, prompt: job.prompt });
        } catch (err) {
          const failures = deps.jobBook!.recordFailure(job.name);
          const policy = job.onFailure ?? 'notify';

          if (policy === 'pause' && failures >= PAUSE_AFTER) {
            // Stopping is the correct response to failing every time, and
            // saying so is how it gets started again (the D-70 rule for
            // ignored automations, applied to broken ones).
            deps.jobBook!.setEnabled(job.name, false);
            this.syncCustomJobs();
            await deps.notifier.notify({
              text: `"${job.name}" has failed ${failures} times running, so I have `
                + 'paused it. Turn it back on once it is fixed.',
            }, 'automation.paused');
          } else if (policy.startsWith('run:')) {
            const fallback = policy.slice(4);
            report(`Falling back to ${fallback}`);
            // Not awaited into the failure path: a fallback that also throws
            // must not replace the original error with its own.
            await this.runNow(fallback).catch(() => {});
          }
          // A one-off is a moment (D-60), and it is registered on a minute
          // cron once due: left enabled after failing, it failed again every
          // minute until a restart. It is over either way; the policy above
          // has already said so.
          if (job.runAt) {
            deps.jobBook!.setEnabled(job.name, false);
            this.syncCustomJobs();
          }
          throw err;
        }

        // Any success clears the count, so three bad days a month apart never
        // add up to a pause.
        deps.jobBook!.recordRun(job.name, text);

        /**
         * A one-off has now happened, so it is over (D-60).
         *
         * Disabled as well as marked run: `recordRun` alone would stop
         * `oneOffState` re-arming it on the next boot, but the live cron in
         * this process would go on firing until a restart.
         */
        if (job.runAt) {
          deps.jobBook!.setEnabled(job.name, false);
          this.syncCustomJobs();
        }

        /**
         * And whatever runs after it (ledger #153).
         *
         * One level, deliberately: anything that branches is a workflow
         * (D-149), not a longer chain of automations. Not awaited —
         * the follow-on is its own job with its own card, and blocking this
         * one on it would make a two-step chain look like one long run.
         */
        /**
         * What runs next (D-92).
         *
         * A chain, when the job has one; `thenRun` otherwise, so an automation
         * written before branching existed means exactly what it meant. The two
         * are not combined — a job with both would run two things and nobody
         * reading either screen would expect it.
         */
        const next = job.branches.length > 0
          ? chooseBranch(job.branches, { ok: true, text })?.run ?? null
          : job.thenRun;

        if (next) {
          report(`Then ${next}`);
          void this.runNow(next).catch((err: unknown) => {
            deps.log.warn({ err, job: job.name, then: next }, 'then-run failed');
          });
        }

        if (!text.trim()) return;

        /**
         * Where the answer goes (D-49).
         *
         * A weekly summary that exists only as a Telegram message cannot be
         * searched, diffed, or opened next month. `artifact` writes it into the
         * Library instead; `both` does each, which is what people want for
         * anything they will act on now and keep afterwards.
         */
        const deliver = job.deliver ?? 'notify';

        if (deliver === 'artifact' || deliver === 'both') {
          report('Writing it down');
          const path = deps.writeArtifact?.(job.name, text);
          if (path) {
            deps.store.appendAudit({
              taskId: null, action: 'automation.artifact', detail: { job: job.name, path },
            });
          }
        }

        if (deliver === 'notify' || deliver === 'both') {
          /**
           * To one channel, when the owner picked one (D-62).
           *
           * Every notification went to every running adapter, so the noisy
           * hourly automation you want on Discord and not on your phone had
           * two settings: everywhere, or off.
           */
          await deps.notifier.notify(
            { text: `⏱ ${job.name}

${text}` },
            'automation',
            job.channel ?? null,
          );
        }
      }, true);
    }
  }

  start(): ScheduledJob[] {
    const { deps } = this;

    /**
     * Approval expiry, every minute.
     *
     * Expiry is a *waking* clock that pauses during quiet hours, so it has to be
     * advanced by something that ticks — computing it lazily on read would mean an
     * approval only expires when somebody happens to open the dashboard.
     */
    this.add('approval-expiry', '* * * * *', 'Ages pending approvals', async (report) => {
      await deps.approvalFlow.tick();
    });

    /**
     * The heartbeat. Reminders and follow-ups that have come due.
     *
     * Runs while paused? No — but it does keep *counting*, so resuming does not
     * lose what fell due in between.
     */
    this.add('heartbeat', '*/5 * * * *', 'Raises anything that has come due', async (report) => {
      if (this.paused()) return;

      for (const item of deps.trackers.due()) {
        /**
         * A reminder goes wherever the owner is reached (D-64).
         */
        await deps.notifier.notify({ text: `⏰ ${item.reason}` }, 'reminder');
        deps.trackers.markFired(item.tracker.id);
      }

      /**
       * Anything held overnight, released now that it is morning (D-19).
       *
       * On the heartbeat rather than its own timer: it is a cheap check that
       * almost always does nothing, and a fifth timer to run it would be four
       * more moving parts than the feature is worth.
       */
      await deps.notifier.flushHeld();

      /**
       * Capabilities that were working and are not (D-57).
       *
       * The same shape as the job check below and for the same reason — told
       * once per outage, keyed by which capabilities are broken rather than by
       * the wording of their reasons, which move on their own.
       *
       * Reported *above* the job check on purpose: Docker going down breaks
       * every watch, so the capability is the cause and the jobs are the
       * symptom. Two alarms are honest; leading with the symptom is not.
       */
      if (deps.capabilities) {
        const broken = unhealthyCapabilities(deps.capabilities.all());
        const print = healthFingerprint(broken);
        const seen = deps.store.getSetting('capabilities.reportedUnhealthy') ?? '';

        if (print !== seen) {
          deps.store.setSetting('capabilities.reportedUnhealthy', print);
          if (broken.length > 0) {
            const lines = broken.map((c) => `• ${c.label} — ${c.reason}`);
            await deps.notifier.notify({
              text: `⚠ Something that was working has stopped:\n${lines.join('\n')}`,
            }, 'capabilities.unhealthy');
          }
        }
      }

      /**
       * Jobs that have gone quiet (D-49).
       *
       * The scheduler's failure mode is silence, and silence is what a healthy
       * job looks like — "the backup has not run since the 3rd" is invisible
       * until you need the backup. Reported once per outage, because a warning
       * repeated every five minutes is one that gets muted along with the
       * channel carrying it.
       */
      const sick = this.unhealthy();
      const fingerprint = sick.map((j) => j.name).sort().join(',');
      const reported = deps.store.getSetting('jobs.reportedUnhealthy') ?? '';

      if (fingerprint !== reported) {
        deps.store.setSetting('jobs.reportedUnhealthy', fingerprint);
        if (sick.length > 0) {
          const lines = sick.map((j) => {
            const when = j.lastRun ? `last ran ${j.lastRun}` : 'has never run';
            return j.lastError ? `• ${j.name} — ${when}; last error: ${j.lastError}`
              : `• ${j.name} — ${when}`;
          });
          await deps.notifier.notify({
            text: `⚠ Scheduled work is not running:\n${lines.join('\n')}`,
          }, 'jobs.unhealthy');
        }
      }
    });

    /**
     * Watched pages (D-49).
     *
     * Its own job rather than part of the heartbeat: a sweep starts a container
     * per watch and can take a minute, and burying that inside the job that also
     * raises reminders would mean a slow page delaying a due alarm.
     *
     * Fifteen minutes, not five. A watch is "tell me when this changes", not
     * "tell me the instant this changes", and each poll is a container on the
     * owner's own desktop.
     */
    if (deps.watcher) {
      this.add('watches', '*/15 * * * *', 'Checks watched pages for changes', async (report) => {
        if (this.paused()) return;
        await deps.watcher!.sweep(report);
        /**
         * Trimmed here rather than on its own timer.
         *
         * The history only grows when the sweep runs, so this is the one moment
         * it can need trimming — and a watch polled every fifteen minutes writes
         * about 35,000 rows a year, which is a database nobody asked for.
         */
        deps.store.pruneWatchChecks();
      });
    }

    /**
     * The pile, sorted (D-86, ledger #239).
     *
     * Every twenty minutes rather than on a file watcher: a watcher fires while
     * the file is still being written, and half a download filed as a document
     * is worse than one that waits. Twenty minutes is also slow enough that
     * dropping ten scans in produces one notification rather than ten.
     */
    if (deps.workspace) {
      this.add('inbox', '*/20 * * * *', 'Files anything dropped in the inbox', async (report) => {
        if (this.paused()) return;
        const result = await sweepInbox({
          workspace: deps.workspace!,
          seeing: deps.seeing ?? null,
          report,
        });
        const said = sayInbox(result);
        // Silent when the inbox was empty, which is nearly always. A sweep
        // that reports "nothing to do" every twenty minutes is a sweep whose
        // notifications get muted along with everything else.
        if (said) await deps.notifier.notify({ text: said }, 'inbox.filed');
      });
    }

    /** The morning digest, at the owner's chosen time. Skipped when it is empty. */
    this.add('digest', this.deps.digestExpression ?? '30 7 * * *', 'Morning digest', async (report) => {
      if (this.paused()) return;

      const health = this.digestHealth();
      const pause = shouldAutoPause(health);
      if (pause.pause) {
        // Five unopened digests means it is noise. Stopping is the correct
        // response to being ignored, and saying so is how it gets restarted.
        deps.store.setSetting('digest.paused', 'true');
        await deps.notifier.notify({ text: pause.message ?? 'I have paused the morning digest.' }, 'digest');
        return;
      }
      if (deps.store.getSetting('digest.paused') === 'true') return;

      const composed = this.quieten(composeDigest(this.digestInput()));

      /**
       * And only the parts of it worth hearing now (D-146).
       *
       * An evening item delivered at 07:30 is one that is gone by the time it
       * was useful. What is held back is not lost: the heartbeat sends it when
       * its moment arrives, and an item whose moment has passed goes out
       * anyway — the point is timing, not rationing.
       */
      const part = partOfDay(new Date().toISOString(), this.deps.timezone ?? 'UTC');
      const timed = holdUntil(composed.items, part);
      const digest = { ...composed, items: timed.now, quiet: composed.quiet || timed.now.length === 0 };

      /**
       * Recorded before the decision to send, including the quiet ones (D-49).
       *
       * A quiet digest is still not *sent* — a daily message that is usually
       * empty trains the owner to stop reading it, and then the one that matters
       * is missed too. But it is kept, because "nothing happened on eleven of
       * the last fourteen mornings" is the evidence that the silence is the
       * monitoring working rather than the monitoring broken.
       */
      deps.store.putDigest({
        items: digest.items,
        footer: digest.footer,
        quiet: digest.quiet,
        delivered: !digest.quiet,
      });

      if (digest.quiet) {
        deps.log.info('digest had nothing worth saying; not sending');
        return;
      }

      const text = [
        `☀ Morning — ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`,
        '',
        ...digest.items.map((i) => `• ${i.text}`),
        '',
        digest.footer,
      ].join('\n');

      await deps.notifier.notify({ text }, 'digest');
      deps.store.setSetting('digest.sentAt', new Date().toISOString());
      /**
       * Counted as unopened until the owner says something.
       *
       * There is no read receipt on a chat message, so "opened" is proxied by
       * "he talked to me afterwards" — the pipeline resets this on any inbound
       * message. Imperfect, and honest about being imperfect: the failure mode
       * is a digest that keeps running for someone who reads without replying,
       * which is much better than one that stops for someone who does.
       */
      deps.store.setSetting(
        'digest.unopened',
        String(Number(deps.store.getSetting('digest.unopened') ?? '0') + 1),
      );
    });

    /** Backups, nightly. Local-only is a supported mode and reports as such (D-40). */
    this.add('backup', '0 3 * * *', 'Nightly backup', async (report) => {
      const result = await deps.sync.push('nightly');
      deps.store.appendAudit({
        taskId: null, action: 'backup.attempt',
        detail: { pushed: result.pushed, reason: result.reason, kind: deps.sync.kind },
      });
    });

    /**
     * Forgets runs old enough that nobody will ask about them.
     *
     * Weekly, and narrated like any other job — a card once a week is cheap,
     * and it is the only evidence the sweep is still running. A retention job
     * that quietly stopped would show up as a table that grows forever.
     */
    /**
     * Whether the addresses she keeps still go anywhere (D-60).
     *
     * Weekly, and quiet unless something is broken. Links accumulated for
     * months with nothing ever going back to look, so "reach" slowly filled
     * with things that 404 — and the owner only found out by clicking one.
     */
    if (deps.links) {
      this.add('links', '0 5 * * 2', 'Checks kept links still resolve', async (report) => {
        if (this.paused()) return;
        const result = await deps.links!.checkAll(report);
        report(result.unreachable > 0
          ? `${result.unreachable} of ${result.checked} no longer resolve`
          : `All ${result.checked} still resolve`);

        /**
         * The endpoints too (D-62).
         *
         * Same sweep, because it is the same question asked of the other
         * place the owner keeps addresses — and the failure is worse: a dead
         * link is a click that goes nowhere, a dead endpoint is a run that
         * fails halfway through doing something.
         */
        if (deps.endpointHealth) {
          const ends = await deps.endpointHealth.checkAll(report);
          report(ends.unreachable > 0
            ? `${ends.unreachable} of ${ends.checked} endpoints do not answer`
            : `All ${ends.checked} endpoints answer`);
        }
      });
    }

    /**
     * The evening that asks rather than tells (ledger #147).
     *
     * Every other proactive message reports something she noticed. This one is
     * the only one addressed *to* the owner, and it is deliberately one
     * question — a form with six fields at nine at night is a form nobody
     * fills in twice.
     *
     * Silent when the day has already been answered, which is the same rule
     * every job here follows: a prompt that arrives after you have replied is
     * how a good habit becomes an annoyance.
     */
    if (deps.checkins) {
      this.add('evening', '0 21 * * *', 'Asks how the day went', async (report) => {
        if (this.paused()) return;

        const today = new Date().toLocaleDateString('en-CA', { timeZone: deps.timezone });
        if (deps.checkins!.answeredOn(today)) {
          report('Already answered today');
          return;
        }

        const streak = streakOf(deps.checkins!.recent(60).map((e) => e.day), today);
        const encouragement = streak >= 2 ? ` That would be ${streak + 1} days running.` : '';
        await deps.notifier.notify({
          text: `How did today go? A word, or a number out of five.${encouragement}`,
        }, 'checkin.ask');
        report('Asked');
      });
    }

    /**
     * The week, read back (ledger #149).
     *
     * Sunday evening, after the last check-in of the week has had its chance.
     * Says nothing at all about a week it barely has — a reflection that
     * confidently reports noise is one the owner learns to disbelieve, and
     * then the real one is disbelieved too.
     */
    if (deps.checkins) {
      this.add('weekly-reflection', '30 21 * * 0', 'Looks back over the week', async (report) => {
        if (this.paused()) return;

        const today = new Date().toLocaleDateString('en-CA', { timeZone: deps.timezone });
        const out = reflect(deps.checkins!.recent(60), today);
        if (!out.enough) {
          report(`Only ${out.days} day${out.days === 1 ? '' : 's'} recorded — saying nothing`);
          return;
        }

        const moved = out.change === null ? ''
          : out.change > 0.3 ? ' Better than last week.'
            : out.change < -0.3 ? ' Harder than last week.'
              : ' About the same as last week.';

        await deps.notifier.notify({
          text: `Over ${out.days} days this week your mood averaged `
            + `${out.mood?.toFixed(1)} out of five.${moved}`
            + (out.best && out.worst && out.best !== out.worst
              ? ` Best was ${out.best}, hardest was ${out.worst}.` : ''),
        }, 'checkin.weekly');
        report('Sent');
      });
    }

    /**
     * The owner's own briefings, beside the morning (ledger #146).
     *
     * Registered like custom automations rather than hard-coded, and each one
     * narrows the same facts the morning uses — so its ranking, its six-item
     * cap and its silence rule all hold without being restated.
     *
     * A quiet briefing sends nothing at all, which is the digest's own rule
     * (`digest.ts`) and the reason more than one of these is tolerable.
     */
    for (const briefing of deps.briefings?.list() ?? []) {
      if (!briefing.enabled) continue;

      this.add(`briefing:${briefing.id}`, briefing.expression, briefing.name, async (report) => {
        if (this.paused()) return;

        const composed = composeBriefing(this.digestInput(), briefing);
        if (composed.quiet) {
          report('Nothing worth saying');
          return;
        }

        await deps.notifier.notify({
          text: [`**${briefing.name}**`, ...composed.items.map((i) => `• ${i.text}`)].join(NEWLINE),
          ...(briefing.channel
            ? { channel: briefing.channel as import('../channels/adapter.js').ChannelId }
            : {}),
        }, 'briefing');
        deps.briefings?.recordSent(briefing.id);
        report(`Sent ${composed.items.length} item${composed.items.length === 1 ? '' : 's'}`);
      }, true);
    }

    this.add('housekeeping', '0 4 * * 1', 'Forgets runs past their window', async (report) => {
      const cutoff = new Date(Date.now() - ACTIVITY_RETENTION_DAYS * 86_400_000).toISOString();
      const forgotten = deps.store.pruneActivities(cutoff)
        // Automation answers age out on the same clock (D-64): both are records
        // of what happened, and two retention windows would drift apart.
        + deps.store.pruneAutomationRuns(cutoff)
        // And workflow runs (D-149), on the same clock, for the same reason.
        + (deps.pruneWorkflowRuns?.(cutoff) ?? 0)
        /**
         * And shortlists the owner has answered (ledger #106).
         *
         * The one growing table written by a profile that reads the open web,
         * and it had joined neither this sweep nor any ceiling. Only *answered*
         * ones go — an unanswered shortlist is a question, and `MAX_OUTSTANDING`
         * is what stops those accumulating.
         */
        + deps.store.pruneOptionSets(cutoff)
        // And sessions nothing will resume (audit B2): a run's own key, a dry
        // run's; the newest of each key stays, so a chat keeps its thread.
        + deps.store.pruneSessions(cutoff);

      /**
       * And one-offs that have been over for a month (D-65).
       *
       * Their answers stay in the run history; only the spent timer goes.
       */
      const spent = deps.jobBook?.pruneFinishedOneOffs(cutoff) ?? 0;
      if (spent > 0) {
        this.syncCustomJobs();
        report(`Cleared ${spent} finished one-off${spent === 1 ? '' : 's'}`);
      }
      report(forgotten > 0 ? `Forgot ${forgotten} old lines` : 'Nothing old enough to forget');
    });

    // The owner's own, after the built-ins so a name collision is impossible by
    // construction as well as by the check in `JobBook`.
    this.syncCustomJobs();

    this.deps.log.info({ jobs: this.jobs.map((j) => j.name) }, 'scheduler started');
    return this.jobs;
  }

  /**
   * What `/jobs` answers.
   *
   * The three fields after `overdue` were returned for some time without being
   * declared, so every caller saw a narrower object than it was handed and
   * `enabled` — the one the catch-up sweep needs — could not be read at all.
   */
  /**
   * When one job runs next, without the health check `list` makes of every
   * job: the Workflows list asks this once per scheduled workflow (round 3).
   */
  nextRunOf(name: string): string | null {
    return this.jobs.find((j) => j.name === name)?.cron.nextRun()?.toISOString() ?? null;
  }

  list(): {
    name: string; description: string; expression: string; nextRun: string | null;
    lastRun: string | null; lastError: string | null; overdue: boolean;
    enabled: boolean; essential: boolean; custom: boolean | undefined;
  }[] {
    return this.jobs.map((j) => {
      const health = this.healthOf(j.name, j.cron);
      return {
        name: j.name,
        description: j.description,
        expression: j.expression,
        nextRun: j.cron.nextRun()?.toISOString() ?? null,
        /** False when the owner paused this one on its own (D-49). */
        enabled: j.custom ? true : jobEnabled(this.deps.store, j.name),
        /** Essential jobs refuse to be paused; the UI needs to know before asking. */
        essential: !j.custom && isEssential(j.name),
        custom: j.custom,
        ...health,
      };
    });
  }

  /**
   * Has this job actually been running?
   *
   * The rule — "the last two scheduled times passed and it ran at neither" —
   * is unchanged. Where it gets the scheduled times is not: this asked
   * `cron.previousRun()`, which is the last time *that object* fired and is
   * `null` for one constructed at boot. Every job therefore read as healthy for
   * one interval after each restart, a weekly job for a whole week, and any
   * check made at boot found nothing wrong no matter what had been missed.
   *
   * `isOverdue` derives the occurrences from the schedule instead, so the
   * answer no longer depends on how long this process has happened to be up.
   */
  private healthOf(name: string, cron: Cron): {
    lastRun: string | null; lastError: string | null; overdue: boolean;
  } {
    const lastRun = this.deps.store.getSetting(`job.lastRun.${name}`) || null;
    const lastError = this.deps.store.getSetting(`job.lastError.${name}`) || null;
    return { lastRun, lastError, overdue: isOverdue(cron, lastRun) };
  }

  /**
   * Runs what was missed while she was down (D-52).
   *
   * Called once, after `start()`. Sequential on purpose: a machine that has
   * been off for a week comes back with five overdue jobs, and starting a watch
   * sweep, a backup and a digest simultaneously on a just-booted laptop is the
   * one moment it can least afford all three.
   *
   * Each is narrated with why it is running, because a digest arriving at 09:12
   * with no explanation reads as a bug in the schedule rather than as a
   * recovery from downtime.
   */
  async catchUp(): Promise<string[]> {
    const due = needsCatchUp(
      this.list().map((j) => ({ name: j.name, overdue: j.overdue, enabled: j.enabled })),
      this.paused(),
    );
    if (due.length === 0) return [];

    this.deps.log.info({ jobs: due }, 'catching up work missed while she was down');
    const ran: string[] = [];

    for (const name of due) {
      const activity = this.deps.activities?.start({
        kind: 'job',
        label: `Catching up: ${name}`,
      });
      try {
        await this.runNow(name, (text) => {
          if (activity) this.deps.activities!.step(activity.id, text);
        });
        this.deps.store.setSetting(`job.lastRun.${name}`, new Date().toISOString());
        this.deps.store.setSetting(`job.lastError.${name}`, '');
        if (activity) this.deps.activities!.finish(activity.id, { detail: 'Caught up.' });
        ran.push(name);
      } catch (err) {
        /**
         * One failing catch-up must not stop the others.
         *
         * This runs at boot, and the jobs are independent: a backup that cannot
         * reach its remote is not a reason for the digest to stay missed.
         */
        this.deps.log.error({ job: name, error: String(err) }, 'catch-up failed');
        this.deps.store.setSetting(`job.lastError.${name}`, String(err).slice(0, 300));
        if (activity) this.deps.activities!.fail(activity.id, String(err).slice(0, 300));
      }
    }
    return ran;
  }

  /**
   * What this morning's digest *would* say, without sending it (D-60).
   *
   * "Run now" on the digest delivers the real thing to the owner's channels,
   * so the only way to see whether a schedule or a source change had the
   * intended effect was to send yourself a message. This composes exactly what
   * the job would and returns it — nothing is stored and nothing is delivered.
   */
  /**
   * Topics the owner said "not now" to, held back (D-126).
   *
   * Applied to the composed digest rather than inside `composeDigest`, so the
   * composer stays a pure function of what is true and this stays a question
   * about what the owner wants to hear — two different things that would be
   * very hard to separate again once merged.
   *
   * A digest emptied by snoozes becomes quiet, which means it is recorded and
   * not sent: exactly right, and the same rule an ordinary empty morning gets.
   */
  private quieten(digest: ReturnType<typeof composeDigest>): ReturnType<typeof composeDigest> {
    const today = new Date().toISOString().slice(0, 10);
    const snoozes = this.deps.store.snoozedTopics(today);
    if (snoozes.length === 0) return digest;

    const items = digest.items.filter((i) => !i.topic || awake(i.topic, snoozes, today));
    return { ...digest, items, quiet: digest.quiet || items.length === 0 };
  }

  previewDigest(): {
    items: { priority: number; text: string; topic?: string; sure?: 'guess' }[];
    footer: string; quiet: boolean;
  } {
    const digest = this.quieten(composeDigest(this.digestInput()));
    return { items: digest.items, footer: digest.footer, quiet: digest.quiet };
  }

  /** Jobs that should have run and did not, or that failed last time. */
  unhealthy(): { name: string; lastRun: string | null; lastError: string | null }[] {
    return this.list()
      .filter((j) => j.overdue || j.lastError)
      .map((j) => ({ name: j.name, lastRun: j.lastRun, lastError: j.lastError }));
  }

  stop(): void {
    for (const job of this.jobs) job.cron.stop();
    this.jobs.length = 0;
  }

  /**
   * Rebuilds the table, picking up changed schedules (D-49).
   *
   * A cron expression is read once, when the job is registered, so changing a
   * built-in's schedule does nothing at all until the table is built again.
   * Stopping and starting is the whole of it — every job is registered from
   * settings and code, never from in-memory state, which is what makes this
   * safe to do while the service is running.
   */
  restart(): ScheduledJob[] {
    this.stop();
    return this.start();
  }

  private digestHealth(): JobHealth {
    return {
      jobId: 'digest',
      name: 'the morning digest',
      runsSinceOpened: Number(this.deps.store.getSetting('digest.unopened') ?? '0'),
      paused: this.deps.store.getSetting('digest.paused') === 'true',
    };
  }

  /**
   * Whether a digest source is switched on (D-60).
   *
   * The morning could be paused or unpaused and nothing in between, so an owner
   * who liked the follow-ups and never read the activity counts had one lever:
   * stop the whole thing. Blueprint §3 names "feedback-curated briefings"; this
   * is the honest half of that — the owner says what belongs, rather than a
   * model inferring it from what they opened.
   *
   * On unless explicitly turned off, so nothing changes for anyone who has not
   * asked.
   */
  private digestSource(name: string): boolean {
    return this.deps.store.getSetting(`digest.source.${name}`) !== 'off';
  }

  private digestInput(): DigestInput {
    const { deps } = this;

    return {
      date: new Date(),
      timezone: deps.timezone,
      // Calendar needs a Google project, which needs the owner. Unconfigured is a
      // state the digest renders around, not a failure that stops it (D-36).
      calendar: { status: 'unconfigured' },
      followUpsDue: this.digestSource('followUps')
        ? deps.trackers.due().map((d) => ({
          what: d.tracker.what,
          due: d.tracker.dueAt?.toLocaleString('en-GB') ?? 'now',
        }))
        : [],
      watchChanges: [],
      // Recorded by the weekly sweep and, until now, told to nobody (D-64).
      unreachable: deps.store.unreachableKept(),
      // Recorded per run since D-49, summed since D-65, and on one screen only
      // until now (D-70). Reported, never a gate (D-08).
      weekCostUsd: deps.store.spendByDay(7).reduce((sum, d) => sum + d.costUsd, 0),
      // What the owner said they would do and has not (ledger #132).
      todosOverdue: deps.todos?.overdue().length ?? 0,
      // An invitation rather than a demand (ledger #117).
      highlightsWaiting: deps.highlights?.dueCount() ?? 0,
      /**
       * The record, read sideways (D-80).
       *
       * Cheap: it is one indexed-free scan of a store that holds one person's
       * life, and everything it needs was written with a date on it years ago.
       */
      onThisDay: (() => {
        const today = new Date().toLocaleDateString('en-CA', { timeZone: deps.timezone });
        return deps.store.onThisDay(today.slice(5), today.slice(0, 4), 3);
      })(),
      // Absent on an ordinary day (ledger #151).
      ...(deps.weatherLine?.() ? { weather: deps.weatherLine()! } : {}),
      /**
       * What the owner has asked to see less of (D-72).
       *
       * `weighTopics` and `suppressedTopics` were written and tested and
       * imported by nothing — the arithmetic for this loop with no way to give
       * it a signal, and nowhere for the answer to go.
       */
      suppressed: suppressedTopics(weighTopics(
        deps.store.listDigestFeedback().map((f) => ({
          topic: f.topic, signal: f.signal, at: new Date(f.at),
        })),
        new Date(),
      )),
      activity: this.digestSource('activity')
        ? {
          // Counted by time on the index (ledger 352): the newest 500 rows,
          // filtered to the day, lost the start of any day busier than that.
          tasksRun: deps.store.countAudit('mcp.invoke', 1),
          failures: deps.store.countAudit('job.failed', 1),
          tokensUsed: 0,
          approvalsPending: deps.approvals.pending().length,
        }
        // Zeroed rather than omitted: `composeDigest` decides what is worth
        // saying, and a source that is off should read to it as "nothing
        // happened" rather than as a missing field.
        : { tasksRun: 0, failures: 0, tokensUsed: 0, approvalsPending: 0 },
    };
  }
}
