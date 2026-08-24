import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { JobBook } from '../src/jobs/job-book.js';
import { RevertBook } from '../src/tiers/revert.js';
import { registerAutomationTools } from '../src/jobs/automation-tools.js';

/**
 * Automations she can write (D-49).
 *
 * The *automate* pillar had a gap in the middle. The owner could type a cron
 * expression into a form; Cleopatra could not create one at all. So "watch the
 * council planning page every morning and tell me if anything appears" needed
 * the owner to translate their own sentence into `0 8 * * *` and paste it into
 * a second screen — which is the work the workspace exists to remove.
 *
 * ## Why this is tier 2 and not tier 1
 *
 * A recurring job is the only thing in the product that spends quota while
 * nobody is watching. It is tier 2 rather than tier 3 because `JobBook` already
 * holds the ceilings that make it survivable — a floor of fifteen minutes
 * between runs, a cap of ten active jobs — and because the inverse is exact:
 * delete the job, before it has ever fired. A tier-3 cartouche for every
 * automation would put an approval in front of the one feature whose whole point
 * is not needing the owner present.
 */

let store: Store;
let registry: ToolRegistry;
let jobBook: JobBook;
let reverts: RevertBook;
let synced: number;
let announced: string[];

const ctx = () => ({ taskId: 't1', profile: 'host-work' as const });

beforeEach(() => {
  store = Store.open(':memory:');
  registry = new ToolRegistry();
  jobBook = new JobBook(store, 'UTC');
  reverts = new RevertBook();
  synced = 0;
  announced = [];
  registerAutomationTools({
    registry,
    jobBook,
    reverts,
    onChanged: () => { synced += 1; },
    notifyOwner: async (text) => { announced.push(text); },
  });
});

describe('who gets them', () => {
  it('goes to host-work and never to a profile that reads the open web', () => {
    /**
     * The sharpest version of D-02 in the whole tree. A page that could create
     * a recurring job would have written itself a scheduled prompt on the
     * owner's machine, running unattended, forever.
     */
    for (const [name, profile] of Object.entries(PROFILES)) {
      const has = profile.tools.some((t) => t.endsWith('_automation') || t === 'list_automations');
      if (!has) continue;
      expect(profile.readsUntrusted, `${name} both reads the web and writes automations`).toBe(false);
    }
    expect(PROFILES['host-work'].tools).toContain('create_automation');
  });
});

describe('creating one', () => {
  it('writes a job that the scheduler will pick up', async () => {
    const result = await registry.invoke('create_automation', {
      name: 'weekly-summary',
      expression: '0 9 * * 1',
      prompt: 'Summarise what is due this week.',
      why: 'The owner asked to be caught up on Mondays.',
    }, ctx()) as { created: boolean; describes: string };

    expect(result.created).toBe(true);
    expect(jobBook.get('weekly-summary')?.prompt).toBe('Summarise what is due this week.');
    // A scheduler you have to restart to add to is a scheduler that lost the job.
    expect(synced).toBe(1);
  });

  it('says the schedule in words, because a cron string is not readable', async () => {
    const result = await registry.invoke('create_automation', {
      name: 'weekly-summary', expression: '0 9 * * 1',
      prompt: 'Summarise the week.', why: 'asked',
    }, ctx()) as { describes: string };
    expect(result.describes).toMatch(/every Monday at 09:00/i);
  });

  it('tells the owner it now exists', async () => {
    /**
     * Unattended work that appeared without being asked for is the thing a
     * personal workspace most has to be honest about. The owner finds out when
     * it is created, not when the quota is gone.
     */
    await registry.invoke('create_automation', {
      name: 'weekly-summary', expression: '0 9 * * 1',
      prompt: 'Summarise the week.', why: 'asked',
    }, ctx());
    expect(announced.join(' ')).toMatch(/weekly-summary/);
  });

  it('can be undone, which deletes it before it ever fires', async () => {
    const result = await registry.invoke('create_automation', {
      name: 'weekly-summary', expression: '0 9 * * 1',
      prompt: 'Summarise the week.', why: 'asked',
    }, ctx()) as { revertId: string };

    await reverts.revert(result.revertId);
    expect(jobBook.get('weekly-summary')).toBeNull();
  });

  it('is tier 2', () => {
    expect(registry.tierOf('create_automation')).toBe(2);
  });
});

describe('the refusals, which are most of the value', () => {
  it('refuses a schedule that would fire constantly', async () => {
    const result = await registry.invoke('create_automation', {
      name: 'noisy', expression: '* * * * *',
      prompt: 'Check things.', why: 'asked',
    }, ctx()) as { created: boolean; reason: string };

    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/15|fifteen|floor/i);
  });

  it('refuses a schedule it cannot read, rather than storing a job that never runs', async () => {
    const result = await registry.invoke('create_automation', {
      name: 'broken', expression: 'every other tuesday',
      prompt: 'Check things.', why: 'asked',
    }, ctx()) as { created: boolean; reason: string };

    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/schedule/i);
  });

  it('refuses to shadow a built-in, which would hijack "Run now"', async () => {
    const result = await registry.invoke('create_automation', {
      name: 'digest', expression: '0 9 * * 1',
      prompt: 'Something else entirely.', why: 'asked',
    }, ctx()) as { created: boolean; reason: string };

    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/already/i);
  });

  it('refuses past the cap instead of quietly making room', async () => {
    for (let i = 0; i < 10; i += 1) {
      await registry.invoke('create_automation', {
        name: `job-${i}`, expression: '0 9 * * 1', prompt: 'x', why: 'y',
      }, ctx());
    }
    const result = await registry.invoke('create_automation', {
      name: 'one-too-many', expression: '0 9 * * 1', prompt: 'x', why: 'y',
    }, ctx()) as { created: boolean; reason: string };

    expect(result.created).toBe(false);
    expect(result.reason).toMatch(/cap|more than/i);
  });
});

describe('listing them', () => {
  it('reports what already runs, so she does not create a second one', async () => {
    await registry.invoke('create_automation', {
      name: 'weekly-summary', expression: '0 9 * * 1', prompt: 'x', why: 'y',
    }, ctx());

    const result = await registry.invoke('list_automations', {}, ctx()) as {
      automations: { name: string; describes: string }[];
    };
    expect(result.automations.map((a) => a.name)).toContain('weekly-summary');
    expect(result.automations[0]?.describes).toMatch(/Monday/i);
  });

  it('is tier 1 — reading what is scheduled changes nothing', () => {
    expect(registry.tierOf('list_automations')).toBe(1);
  });
});
