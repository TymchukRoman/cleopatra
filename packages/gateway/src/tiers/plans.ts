import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defineExtract, type ExtractSchema } from '../mcp/extract.js';
import type { Store, PlanRow } from '../store/store.js';

/**
 * Seeing a long run before it spends the time (ledger #123).
 *
 * A long task was agreed in one sentence and then ran. There was no way to see
 * what it intended, cut a branch that was obviously wrong, or add the source it
 * had not thought of — and by the time the answer came back the time was gone.
 * A twenty-minute run built on a misunderstanding is twenty minutes spent
 * confirming it.
 *
 * ## The third kind of wait, and why it is not the others
 *
 * An **approval** is permission (D-11). A **shortlist** is preference (D-72).
 * A **question** is a missing fact (#128). This is *direction*: the work has
 * not started, and the owner is being shown the shape of it while changing it
 * is still free.
 *
 * ## Typed steps, because a plan may come from a run that read the web
 *
 * The steps are bounded strings in a schema, not a paragraph — the same
 * treatment a shortlist gets, and for the same reason. A free-text plan is a
 * page-authored sentence rendered in the owner's dashboard at the exact moment
 * they are deciding whether to trust it (Concerns §2).
 */

/** Fewer than this is not a plan; more is a list nobody reads before approving. */
export const MIN_STEPS = 2;
export const MAX_STEPS = 8;

export interface PlanShape {
  steps: { what: string }[];
}

export const PlanExtract: ExtractSchema<PlanShape> = defineExtract(
  'plan',
  z.object({
    steps: z.array(z.object({
      what: z.string().max(200),
    })).min(MIN_STEPS).max(MAX_STEPS),
  }),
);

export type PlanStatus = 'proposed' | 'approved' | 'abandoned';

export interface Plan {
  id: string;
  /** What the owner asked for, in their words. */
  goal: string;
  steps: string[];
  status: PlanStatus;
  /** The run that proposed it, so approving can carry on where it left off. */
  claudeSessionId: string | null;
  taskId: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export class NotAPlan extends Error {}

/** One at a time. Two half-approved plans is a queue, not a conversation. */
export const MAX_OPEN_PLANS = 2;

function fromRow(r: PlanRow): Plan {
  let steps: string[] = [];
  try {
    const parsed = JSON.parse(r.steps) as unknown;
    if (Array.isArray(parsed)) steps = parsed.filter((s): s is string => typeof s === 'string');
  } catch {
    // A row edited by hand must not take the screen down (D-36).
  }
  return {
    id: r.id,
    goal: r.goal,
    steps,
    status: (['proposed', 'approved', 'abandoned'] as string[]).includes(r.status)
      ? r.status as PlanStatus : 'proposed',
    claudeSessionId: r.claudeSessionId,
    taskId: r.taskId,
    createdAt: new Date(r.createdAt),
    decidedAt: r.decidedAt ? new Date(r.decidedAt) : null,
  };
}

export class PlanBook {
  constructor(private readonly store: Store) {}

  propose(input: {
    goal: string; steps: unknown; claudeSessionId?: string | null; taskId?: string | null;
  }): Plan {
    const waiting = this.open().length;
    if (waiting >= MAX_OPEN_PLANS) {
      throw new NotAPlan(
        `${waiting} plans are already waiting on the owner. Finish one before proposing another.`,
      );
    }

    const shaped = Array.isArray(input.steps)
      ? { steps: input.steps.map((s) => ({ what: typeof s === 'string' ? s : '' })) }
      : { steps: [] };

    const parsed = PlanExtract.schema.safeParse(shaped);
    if (!parsed.success) {
      throw new NotAPlan(
        `Between ${MIN_STEPS} and ${MAX_STEPS} steps, each a short line saying what you will `
        + 'do. Not a paragraph — the owner is skimming this to spot the wrong one.',
      );
    }

    const plan: Plan = {
      id: randomUUID(),
      goal: input.goal.trim().slice(0, 300),
      steps: parsed.data.steps.map((s) => s.what),
      status: 'proposed',
      claudeSessionId: input.claudeSessionId ?? null,
      taskId: input.taskId ?? null,
      createdAt: new Date(),
      decidedAt: null,
    };
    this.save(plan);
    return plan;
  }

  get(id: string): Plan | null {
    const row = this.store.getPlan(id);
    return row ? fromRow(row) : null;
  }

  open(): Plan[] {
    return this.recent().filter((p) => p.status === 'proposed');
  }

  recent(limit = 20): Plan[] {
    return this.store.listPlans(limit).map(fromRow);
  }

  /**
   * Approves it, with whatever the owner made of the steps.
   *
   * Editing is the point. A plan you can only accept or reject is a
   * confirmation dialog, and the step worth changing is usually one of eight
   * rather than all of them.
   */
  approve(id: string, steps?: string[]): Plan | null {
    const plan = this.get(id);
    if (!plan || plan.status !== 'proposed') return null;

    let edited = plan.steps;
    if (steps) {
      const parsed = PlanExtract.schema.safeParse({ steps: steps.map((what) => ({ what })) });
      // A rejected edit leaves the plan proposed rather than approving the old
      // steps: silently running what the owner just changed is the worst
      // possible reading of the button they pressed.
      if (!parsed.success) return null;
      edited = parsed.data.steps.map((s) => s.what);
    }

    const approved: Plan = { ...plan, steps: edited, status: 'approved', decidedAt: new Date() };
    this.save(approved);
    return approved;
  }

  /** Never mind. Ends the wait without running anything. */
  abandon(id: string): Plan | null {
    const plan = this.get(id);
    if (!plan || plan.status !== 'proposed') return null;
    const done: Plan = { ...plan, status: 'abandoned', decidedAt: new Date() };
    this.save(done);
    return done;
  }

  private save(plan: Plan): void {
    this.store.putPlan({
      id: plan.id,
      goal: plan.goal,
      steps: JSON.stringify(plan.steps),
      status: plan.status,
      claudeSessionId: plan.claudeSessionId,
      taskId: plan.taskId,
      createdAt: plan.createdAt.toISOString(),
      decidedAt: plan.decidedAt?.toISOString() ?? null,
    });
  }
}
