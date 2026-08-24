import { z } from 'zod';

import { InvalidSchedule, TooManyJobs, describeSchedule, type JobBook } from './job-book.js';
import type { ToolRegistry } from '../mcp/tools.js';
import type { RevertBook } from '../tiers/revert.js';

/**
 * Automations Cleopatra can write herself (D-49).
 *
 * The *automate* pillar had a gap in the middle of it. The owner could type a
 * cron expression into a form, and `JobBook` would keep it honestly. Cleopatra
 * could not create one at all — so "check the planning portal every morning and
 * tell me if anything new appears" required the owner to translate their own
 * sentence into `0 8 * * *` and paste it into a different screen.
 *
 * That translation is exactly the work a workspace exists to remove, and leaving
 * it to the owner meant the most valuable automations were the ones nobody got
 * round to writing.
 *
 * ## Tier 2, deliberately
 *
 * A recurring job is the one thing in the product that spends quota with nobody
 * watching, which argues for tier 3 — and tier 3 is wrong here. An approval
 * card in front of every automation puts a person back in the loop of the one
 * feature whose whole point is not needing one.
 *
 * What makes tier 2 safe is that the ceilings already exist and are not hers to
 * move: `JobBook` refuses anything firing more often than every fifteen minutes,
 * refuses more than ten active jobs, and refuses a name that would shadow a
 * built-in. Every refusal is surfaced here as a sentence rather than an
 * exception, because a model that gets a stack trace back will try again with a
 * slightly different name.
 *
 * The other half of tier 2 is the inverse, and here it is exact: delete the job,
 * before it has ever run. Nothing has been spent yet at the moment it is made.
 *
 * ## The owner is told
 *
 * Unattended work that appeared without being asked for is the thing a personal
 * workspace most has to be honest about. `notify_owner` fires on creation, so
 * the owner learns an automation exists when it is written rather than when the
 * week's quota has gone.
 */

export interface AutomationToolDeps {
  registry: ToolRegistry;
  jobBook: JobBook;
  reverts: RevertBook;
  /** Re-reads the job table into the live scheduler. */
  onChanged: () => void;
  notifyOwner: (text: string) => Promise<void>;
}

export function registerAutomationTools(deps: AutomationToolDeps): void {
  const { registry, jobBook, reverts, onChanged, notifyOwner } = deps;

  registry.define({
    name: 'list_automations',
    description:
      'List the recurring automations that already run, with their schedules in ' +
      'plain words. Check this before creating one — a duplicate is worse than none.',
    tier: 1,
    input: z.object({}),
    run: async () => ({
      automations: jobBook.list().map((job) => ({
        name: job.name,
        describes: describeSchedule(job.expression),
        prompt: job.prompt,
        enabled: job.enabled,
        lastRunAt: job.lastRunAt,
      })),
    }),
  });

  registry.define({
    name: 'create_automation',
    description:
      'Create a recurring automation: a name, a cron schedule, and what to do ' +
      'when it fires. It runs unattended, so it must be worth running — check ' +
      '`list_automations` first, and never create one the owner did not ask for.',
    tier: 2,
    input: z.object({
      name: z.string().min(2).max(40)
        .describe('Lowercase letters, digits and hyphens. Appears in the ledger.'),
      expression: z.string().min(1).max(120)
        .describe('Five-field cron, e.g. "0 9 * * 1" for every Monday at 09:00. UTC.'),
      prompt: z.string().min(1).max(4000)
        .describe('What to do each time it fires. Written as an instruction to yourself.'),
      /**
       * Required, and for the same reason `host_exec` requires one: the owner
       * reads this in the notification, and "no reason given" is the one line
       * they actually need in order to decide whether to keep it.
       */
      why: z.string().min(1).max(400)
        .describe('Why this should run on a timer. The owner reads this.'),
    }),
    run: async ({ name, expression, prompt, why }) => {
      let job;
      try {
        job = jobBook.create({ name, expression, prompt });
      } catch (err) {
        /**
         * Every refusal comes back as a sentence.
         *
         * `JobBook` throws three distinct kinds and a bare `Error` for the rest.
         * A model handed an exception retries with a slightly different name
         * until something sticks; a model handed "the floor is every fifteen
         * minutes" changes the schedule, which is the outcome wanted.
         */
        if (err instanceof InvalidSchedule || err instanceof TooManyJobs) {
          return { created: false, reason: err.message };
        }
        return { created: false, reason: err instanceof Error ? err.message : String(err) };
      }

      // The scheduler is a live object; a job it has not been told about is a
      // row in a table that runs at the next restart, if anyone remembers.
      onChanged();

      const describes = describeSchedule(job.expression);
      const handle = reverts.record<{ name: string }>({
        receipt: { name: job.name },
        describes: `Delete the "${job.name}" automation`,
        revert: async ({ name: doomed }) => {
          jobBook.remove(doomed);
          onChanged();
        },
      });

      await notifyOwner(
        `⏱ New automation "${job.name}" — ${describes}.\n${why}\n\nIt has not run yet.`,
      );

      return {
        created: true,
        name: job.name,
        describes,
        revertId: handle.id,
        note: 'The owner has been told it exists. It has not run yet.',
      };
    },
  });
}
