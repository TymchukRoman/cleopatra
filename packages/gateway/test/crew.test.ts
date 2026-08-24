import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from 'pino';

import { Workflow } from '../src/agents/workflow.js';
import { CrewChoice, PlanAssignments, parseHandoff } from '../src/agents/plan.js';
import { ROLES, WORKER_ROLES, canHandTo } from '../src/agents/roles.js';
import { RepoBook } from '../src/repos/repos.js';
import { OwnerNotifier } from '../src/channels/notifier.js';
import { Store } from '../src/store/store.js';
import type { Agent } from '../src/agent/agent.js';
import type { ChannelAdapter, OutboundCard, DeliveredCard } from '../src/channels/adapter.js';

/**
 * The crew (issue 2).
 *
 * The reported failure was exact and it is the first test here: *"only the
 * planner does the work and then it marks it Done."* That is what the old loop
 * did, and it was one line — a planner whose prose did not end in the literal
 * string `NEXT_ROLE: coder` produced `nextRole() === null`, which set the record
 * to **done** and stopped. A plan was written, no code was, and the run reported
 * success.
 *
 * Two things follow from that, and they are separate:
 *
 *   **Handing off cannot depend on a model remembering a magic string.** It is
 *   parsed from a structured block, with the old line still accepted, and a run
 *   that names nobody is not a finished run.
 *
 *   **"Nothing happened" must never render as "done".** A state that flatters
 *   the run is worse than a failure, because the owner stops looking.
 */

const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as Logger;

class FakeChannel implements ChannelAdapter {
  readonly id = 'telegram' as const;
  readonly label = 'telegram';
  sent: OutboundCard[] = [];
  capability() { return { status: 'ready' } as const; }
  isRunning() { return true; }
  onDecision() { /* not exercised */ }
  async start() { /* not exercised */ }
  async stop() { /* not exercised */ }
  async notifyOwner(card: OutboundCard): Promise<DeliveredCard | null> {
    this.sent.push(card);
    return { channel: this.id, ref: 'r' };
  }
  async resolveCard() { /* not exercised */ }
}

let store: Store;
let repos: RepoBook;
let channel: FakeChannel;
let repoId: string;

interface Call { role: string; startedAt: number; endedAt: number }

/**
 * An agent that answers by role rather than by position.
 *
 * The old helper returned answers in order, which cannot express a workflow
 * where two coders run at once — position stops meaning anything the moment
 * anything is concurrent.
 */
function byRole(
  answers: Record<string, string | ((instruction: string) => string)>,
  options: { delayMs?: number } = {},
): { agent: Agent; calls: Call[] } {
  const calls: Call[] = [];

  const agent = {
    newTaskId: () => 't',
    turn: async (req: { prompt: string; sessionKey: string }) => {
      // The role is named in the session key, which is how a step is isolated.
      const role = /workflow:[^:]+:([a-z]+)/.exec(req.sessionKey)?.[1] ?? 'unknown';
      const startedAt = Date.now();
      if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
      const endedAt = Date.now();
      calls.push({ role, startedAt, endedAt });

      const answer = answers[role] ?? 'WORKFLOW_COMPLETE';
      return {
        ok: true,
        text: typeof answer === 'function' ? answer(req.prompt) : answer,
        notice: '', profile: 'host-work' as const,
        turns: 1, tokens: 10, stoppedBy: 'end', awaitingApproval: false,
        transcript: [{ type: 'text' as const, text: 'did a thing' }],
      };
    },
  } as unknown as Agent;

  return { agent, calls };
}

beforeEach(() => {
  store = Store.open(':memory:');
  repos = new RepoBook(store);
  channel = new FakeChannel();

  const repo = mkdtempSync(join(tmpdir(), 'cleo-crew-'));
  mkdirSync(join(repo, '.git'), { recursive: true });
  repoId = repos.add({ name: 'demo', root: repo }).id;
});

const workflow = (agent: Agent, maxHandoffs?: number): Workflow => new Workflow({
  agent, repos, store, log: silent,
  notifier: new OwnerNotifier([channel], store),
  ...(maxHandoffs !== undefined ? { maxHandoffs } : {}),
});

const crew = (...roles: string[]): string =>
  JSON.stringify({ crew: roles, reason: 'because' });

const plan = (...assignments: { id: string; role: string; instruction: string; dependsOn?: string[] }[]): string =>
  JSON.stringify({ assignments });

describe('the reported bug', () => {
  it('does NOT report Done when only the planner ran', async () => {
    /**
     * The whole issue, in one assertion. A planner that produced a plan and
     * named nobody used to set the record to `done`: the owner saw a finished
     * run, a written plan, and no code.
     *
     * The crew here is a planner and nobody else, which is the state the old
     * code could not distinguish from success. A crew with a coder in it now
     * recovers — the planner's prose becomes that coder's instruction — so this
     * is deliberately the case where recovery is impossible and the run has to
     * say so instead.
     */
    const { agent } = byRole({
      evaluator: crew('planner'),
      planner: 'Here is a plan. Step one, step two. I have not written any code.',
    });

    const result = await workflow(agent).run({ repoId, task: 'add CSV export' });

    expect(result.state).not.toBe('done');
    expect(result.state).toBe('stopped');
    expect(result.stoppedBy).toBe('no-work-done');
  });

  it('says so, rather than ending quietly', async () => {
    const { agent } = byRole({
      evaluator: crew('planner'),
      planner: 'A plan, and nothing else.',
    });
    await workflow(agent).run({ repoId, task: 'x' });

    expect(channel.sent.map((c) => c.text).join()).toMatch(/plan|nobody|no code|nothing/i);
  });

  it('is still Done when a coder actually did something', async () => {
    // The counterpart. "Nothing happened" must not be `done`, and real work must
    // not be reported as a problem.
    const { agent } = byRole({
      evaluator: crew('planner', 'coder'),
      planner: plan({ id: 'a', role: 'coder', instruction: 'write it' }),
      coder: 'Wrote the exporter. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'x' });
    expect(result.state).toBe('done');
  });
});

describe('the evaluator picks the crew', () => {
  it('uses a coder alone for something simple', async () => {
    const { agent, calls } = byRole({
      evaluator: crew('coder'),
      coder: 'Fixed the typo. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'fix a typo' });

    expect(result.crew).toEqual(['coder']);
    expect(calls.map((c) => c.role)).toEqual(['evaluator', 'coder']);
    // No planner. Planning a typo fix costs a frontier call to produce one line.
    expect(result.steps.some((s) => s.role === 'planner')).toBe(false);
  });

  it('brings a planner and a tester for something complex', async () => {
    const { agent, calls } = byRole({
      evaluator: crew('planner', 'coder', 'tester'),
      planner: plan({ id: 'a', role: 'coder', instruction: 'do it' }),
      coder: 'Done. NEXT_ROLE: tester',
      tester: 'Tests pass. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'restructure auth' });

    expect(result.crew).toEqual(['planner', 'coder', 'tester']);
    expect(calls.map((c) => c.role)).toEqual(['evaluator', 'planner', 'coder', 'tester']);
  });

  it('falls back to the full crew when evaluation cannot be read', async () => {
    // A bad evaluation must not become "no crew" and therefore no work. The
    // expensive answer is the safe one here, and it is recorded as a fallback so
    // it does not read as a decision someone made.
    const { agent } = byRole({
      evaluator: 'I think, broadly, that this is a medium sized task.',
      planner: plan({ id: 'a', role: 'coder', instruction: 'do it' }),
      coder: 'Done. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'x' });
    expect(result.crew).toContain('coder');
    expect(result.reason).toMatch(/could not|fallback|default/i);
  });

  it('never lets the evaluator invent a role', async () => {
    // The crew list comes from a model's JSON. A role that does not exist would
    // be dispatched to nobody, and the run would stall with no explanation.
    const { agent } = byRole({
      evaluator: crew('coder', 'architect', 'devops'),
      coder: 'Done. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'x' });
    for (const role of result.crew) expect(ROLES[role]).toBeDefined();
  });
});

describe('the planner assigns work, and independent work runs at once', () => {
  it('runs two independent assignments concurrently', async () => {
    /**
     * "It may create multiple to solve multiple tasks at the same moment."
     *
     * Asserted by overlap rather than by order, because order alone is satisfied
     * by running them one after another — which is exactly the thing this is
     * meant to stop.
     */
    const { agent, calls } = byRole({
      evaluator: crew('planner', 'coder'),
      planner: plan(
        { id: 'a', role: 'coder', instruction: 'the exporter' },
        { id: 'b', role: 'coder', instruction: 'the importer' },
      ),
      coder: 'Done. WORKFLOW_COMPLETE',
    }, { delayMs: 60 });

    await workflow(agent).run({ repoId, task: 'x' });

    const coders = calls.filter((c) => c.role === 'coder');
    expect(coders).toHaveLength(2);
    expect(coders[0]!.endedAt).toBeGreaterThan(coders[1]!.startedAt);
  });

  it('waits for what an assignment depends on', async () => {
    const { agent, calls } = byRole({
      evaluator: crew('planner', 'coder', 'tester'),
      planner: plan(
        { id: 'a', role: 'coder', instruction: 'write it' },
        { id: 'b', role: 'tester', instruction: 'test it', dependsOn: ['a'] },
      ),
      coder: 'Written.',
      tester: 'Tested. WORKFLOW_COMPLETE',
    }, { delayMs: 30 });

    await workflow(agent).run({ repoId, task: 'x' });

    const coder = calls.find((c) => c.role === 'coder')!;
    const tester = calls.find((c) => c.role === 'tester')!;
    expect(tester.startedAt).toBeGreaterThanOrEqual(coder.endedAt);
  });

  it('does not wait forever on a dependency the planner invented', async () => {
    /**
     * Found by the compiler, not by a test: the readiness check was written as
     * `dep?.state === 'done' ?? true`, and a comparison never returns nullish,
     * so the fallback was dead. An assignment naming an id that does not exist
     * would sit pending forever and be dropped silently — the run would report
     * having done less than it was asked, with no explanation.
     */
    const { agent, calls } = byRole({
      evaluator: crew('planner', 'coder'),
      planner: plan({ id: 'a', role: 'coder', instruction: 'go', dependsOn: ['ghost'] }),
      coder: 'Done. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'x' });

    expect(calls.map((c) => c.role)).toContain('coder');
    expect(result.state).toBe('done');
  });

  it('gives each assignment its own instruction, not the whole plan', async () => {
    const seen: string[] = [];
    const { agent } = byRole({
      evaluator: crew('planner', 'coder'),
      planner: plan(
        { id: 'a', role: 'coder', instruction: 'THE EXPORTER' },
        { id: 'b', role: 'coder', instruction: 'THE IMPORTER' },
      ),
      coder: (promptText) => { seen.push(promptText); return 'Done. WORKFLOW_COMPLETE'; },
    });

    await workflow(agent).run({ repoId, task: 'x' });
    expect(seen.join()).toContain('THE EXPORTER');
    expect(seen.join()).toContain('THE IMPORTER');
  });

  it('falls back to one coder when the plan will not parse', async () => {
    /**
     * The failure that caused the bug, handled rather than swallowed. A planner
     * that writes prose still produces work — its prose becomes the coder's
     * instruction — because the alternative is the run ending on a document.
     */
    const { agent, calls } = byRole({
      evaluator: crew('planner', 'coder'),
      planner: 'First we should add the exporter, then wire it into the CLI.',
      coder: 'Done. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'x' });

    expect(calls.map((c) => c.role)).toContain('coder');
    expect(result.state).toBe('done');
  });

  it('never dispatches to a role outside the chosen crew', async () => {
    // The crew is the budget. A planner that assigns work to a reviewer nobody
    // hired is how a "simple" task quietly becomes four frontier calls.
    const { agent, calls } = byRole({
      evaluator: crew('planner', 'coder'),
      planner: plan(
        { id: 'a', role: 'coder', instruction: 'write it' },
        { id: 'b', role: 'reviewer', instruction: 'review it' },
      ),
      coder: 'Done. WORKFLOW_COMPLETE',
    });

    await workflow(agent).run({ repoId, task: 'x' });
    expect(calls.map((c) => c.role)).not.toContain('reviewer');
  });
});

describe('anyone can hand to anyone', () => {
  it('lets a tester hand back to a coder and a coder on to a tester', () => {
    // "Each one can hand the task to any one of them." The handoff budget is
    // what makes an open graph safe, not the graph's shape.
    for (const from of WORKER_ROLES) {
      for (const to of WORKER_ROLES) {
        if (from !== to) expect(canHandTo(from, to)).toBe(true);
      }
    }
  });

  it('never hands back to the evaluator', () => {
    // It decides the crew once. Re-entering it mid-run would let a workflow
    // rewrite its own budget.
    for (const from of WORKER_ROLES) expect(canHandTo(from, 'evaluator')).toBe(false);
  });

  it('still stops when they keep passing it around', async () => {
    const { agent } = byRole({
      evaluator: crew('coder', 'tester'),
      coder: 'NEXT_ROLE: tester',
      tester: 'NEXT_ROLE: coder',
    });

    const result = await workflow(agent, 3).run({ repoId, task: 'x' });
    expect(result.stoppedBy).toBe('handoff-budget');
    expect(result.state).toBe('stopped');
  });
});

describe('parsing a handoff', () => {
  it('reads a structured block', () => {
    const parsed = parseHandoff('Done.\n```json\n{"next":"tester","instruction":"run them"}\n```');
    expect(parsed).toEqual({ kind: 'handoff', to: 'tester', instruction: 'run them' });
  });

  it('still reads the old line, because half the prompts say it', () => {
    expect(parseHandoff('all good. NEXT_ROLE: coder')).toMatchObject({ kind: 'handoff', to: 'coder' });
  });

  it('reads the completion marker', () => {
    expect(parseHandoff('shipped. WORKFLOW_COMPLETE').kind).toBe('complete');
  });

  it('reports prose as prose, rather than guessing', () => {
    // Guessing a successor is inventing work; the caller decides what an
    // unnamed successor means, and it is no longer "done".
    expect(parseHandoff('I had a think and wandered off.').kind).toBe('none');
  });

  it('ignores a role that does not exist', () => {
    expect(parseHandoff('NEXT_ROLE: architect').kind).toBe('none');
  });
});

describe('the schemas refuse what would stall a run', () => {
  it('needs a non-empty crew', () => {
    expect(CrewChoice.safeParse({ crew: [], reason: 'nothing to do' }).success).toBe(false);
  });

  it('needs every assignment to name a role and an instruction', () => {
    expect(PlanAssignments.safeParse({ assignments: [{ id: 'a', role: 'coder' }] }).success).toBe(false);
    expect(PlanAssignments.safeParse({
      assignments: [{ id: 'a', role: 'coder', instruction: 'go' }],
    }).success).toBe(true);
  });

  it('caps how much work one plan may create', () => {
    // A planner asked for "everything" can otherwise open twenty frontier runs
    // at once, which is a week of quota in a minute.
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `a${i}`, role: 'coder', instruction: 'go',
    }));
    expect(PlanAssignments.safeParse({ assignments: many }).success).toBe(false);
  });
});

describe('what the session view needs', () => {
  it('keeps each step’s transcript, so the history reads like a conversation', async () => {
    const { agent } = byRole({
      evaluator: crew('coder'),
      coder: 'Done. WORKFLOW_COMPLETE',
    });

    const result = await workflow(agent).run({ repoId, task: 'x' });
    const coder = result.steps.find((s) => s.role === 'coder');
    expect(coder?.transcript?.length).toBeGreaterThan(0);
  });

  it('survives a restart, transcript and all', async () => {
    const { agent } = byRole({ evaluator: crew('coder'), coder: 'Done. WORKFLOW_COMPLETE' });
    await workflow(agent).run({ repoId, task: 'x' });

    const saved = store.listWorkflows(repoId);
    const steps = saved[0]!.steps as { role: string; transcript?: unknown[] }[];
    expect(steps.find((s) => s.role === 'coder')?.transcript?.length).toBeGreaterThan(0);
  });
});
