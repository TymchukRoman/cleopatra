import { Cron } from 'croner';
import type { Logger } from 'pino';

import { composeDigest, type DigestInput } from '../jobs/digest.js';
import { shouldAutoPause, type JobHealth } from '../jobs/automations.js';
import { jobEnabled, jobExpression, isEssential } from '../jobs/job-settings.js';
import { dream, type Observation } from '../memory/dreaming.js';
import type { TrackerBook } from '../jobs/followups.js';
import type { MemoryStore } from '../memory/memory-store.js';
import type { ProposalBook } from '../memory/proposals.js';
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
  memory: MemoryStore;
  proposals: ProposalBook;
  notifier: OwnerNotifier;
  sync: StorageSync;
  log: Logger;
  timezone: string;
  /** Cron for the digest, built from the owner's preferences. */
  digestExpression?: string;
  /** Polls watched pages. Absent when the sandbox is unavailable. */
  watcher?: { sweep: (report?: (text: string) => void) => Promise<void> };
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

export class Scheduler {
  private jobs: ScheduledJob[] = [];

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

    const cron = new Cron(effective, { timezone: this.deps.timezone, protect: true }, () => {
      void (async () => {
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
          // failing is not a reason for reminders to stop arriving.
          this.deps.log.error({ job: name, error: String(err) }, 'scheduled job failed');
          this.deps.store.appendAudit({ taskId: null, action: 'job.failed', detail: { job: name } });
          this.deps.store.setSetting(`job.lastError.${name}`, String(err).slice(0, 300));
          if (activity) {
            this.deps.activities!.fail(activity.id, String(err).slice(0, 300));
          }
        }
      })();
    });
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

    this.deps.store.appendAudit({ taskId: null, action: 'job.ran', detail: { job: name, by: 'owner' } });

    /**
     * No activity of its own — the caller already made one.
     *
     * `POST /api/jobs/:name/run` wraps this in `activities.run(...)`, so
     * starting a second here produced two cards for one press: "Running
     * watches" and "Checks watched pages for changes (watches)", both done, one
     * run. The steps go to the caller's card through `report` instead.
     */
    await job.run((text) => report?.(text));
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

      this.add(job.name, job.expression, job.prompt.slice(0, 80), async (report) => {
        if (this.paused()) return;

        report('Thinking');
        // Its own answer, recorded and delivered. A job whose output goes
        // nowhere is a timer that spends quota.
        const text = await deps.runCustomJob!({ name: job.name, prompt: job.prompt });
        deps.jobBook!.recordRun(job.name, text);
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
          await deps.notifier.notify({ text: `⏱ ${job.name}

${text}` }, 'automation');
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

      const digest = composeDigest(this.digestInput());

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

    /**
     * Weekly consolidation — "dreaming" (Blueprint §4).
     *
     * Sunday night, because it produces a proposal the owner reads on Monday, and
     * at most one: a consolidation that produces fifteen separate approvals is a
     * consolidation nobody completes.
     */
    this.add('dreaming', '0 23 * * 0', 'Weekly memory consolidation', async (report) => {
      if (this.paused()) return;

      const result = dream(this.observations(), deps.memory, deps.proposals);
      if (!result.proposal) {
        deps.log.info({ considered: result.considered }, 'nothing recurred often enough to consolidate');
        return;
      }
      await deps.notifier.notify({
        text: `I noticed some patterns this week and drafted a memory update. ` +
          `Review the diff in the dashboard: ${result.summary}`,
      }, 'dreaming');
    });

    /** Backups, nightly. Local-only is a supported mode and reports as such (D-40). */
    this.add('backup', '0 3 * * *', 'Nightly backup', async (report) => {
      const result = await deps.sync.push('nightly');
      deps.store.appendAudit({
        taskId: null, action: 'backup.attempt',
        detail: { pushed: result.pushed, reason: result.reason, kind: deps.sync.kind },
      });
    });

    // The owner's own, after the built-ins so a name collision is impossible by
    // construction as well as by the check in `JobBook`.
    this.syncCustomJobs();

    this.deps.log.info({ jobs: this.jobs.map((j) => j.name) }, 'scheduler started');
    return this.jobs;
  }

  /** What `/jobs` answers. */
  list(): {
    name: string; description: string; expression: string; nextRun: string | null;
    lastRun: string | null; lastError: string | null; overdue: boolean;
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
   * Overdue means "the last two scheduled times have passed and it did not run
   * at either". Two rather than one because a job whose turn came round while
   * the process was restarting is not broken, and flagging it would train the
   * owner to ignore the flag.
   */
  private healthOf(name: string, cron: Cron): {
    lastRun: string | null; lastError: string | null; overdue: boolean;
  } {
    const lastRun = this.deps.store.getSetting(`job.lastRun.${name}`) || null;
    const lastError = this.deps.store.getSetting(`job.lastError.${name}`) || null;

    const previous = cron.previousRun();
    // Never run and never yet due is a new install, not a fault.
    if (!previous) return { lastRun, lastError, overdue: false };

    const next = cron.nextRun();
    const interval = next && previous ? next.getTime() - previous.getTime() : 0;
    const deadline = previous.getTime() - interval;

    const ranAt = lastRun ? new Date(lastRun).getTime() : 0;
    return { lastRun, lastError, overdue: ranAt < deadline };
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

  private digestInput(): DigestInput {
    const { deps } = this;
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const recent = deps.store.readAudit(500).filter((e) => e.at >= since);

    return {
      date: new Date(),
      timezone: deps.timezone,
      // Calendar needs a Google project, which needs the owner. Unconfigured is a
      // state the digest renders around, not a failure that stops it (D-36).
      calendar: { status: 'unconfigured' },
      followUpsDue: deps.trackers.due().map((d) => ({
        what: d.tracker.what,
        due: d.tracker.dueAt?.toLocaleString('en-GB') ?? 'now',
      })),
      watchChanges: [],
      activity: {
        tasksRun: recent.filter((e) => e.action === 'mcp.invoke').length,
        failures: recent.filter((e) => e.action === 'job.failed').length,
        tokensUsed: 0,
        approvalsPending: deps.approvals.pending().length,
      },
    };
  }

  /**
   * What the week looked like, as observations for consolidation.
   *
   * Deliberately drawn from the *ledger* rather than from conversation text.
   * Consolidating from transcripts is how a page Cleopatra read on Tuesday becomes
   * a standing belief on Sunday — the memory-poisoning path in Concerns §2.
   */
  private observations(): Observation[] {
    const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const counts = new Map<string, number>();

    for (const entry of this.deps.store.readAudit(2000)) {
      if (entry.at < week) continue;
      if (entry.action !== 'tracker.created' && entry.action !== 'host.exec.attempt') continue;

      const detail = entry.detail as Record<string, unknown>;
      const key = entry.action === 'tracker.created'
        ? `You often ask me to track things (${String(detail['kind'] ?? 'reminder')}).`
        : `You often have me run commands on this machine.`;

      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return [...counts].map(([statement, occurrences]) => ({
      kind: 'preference' as const,
      statement,
      occurrences,
    }));
  }
}
