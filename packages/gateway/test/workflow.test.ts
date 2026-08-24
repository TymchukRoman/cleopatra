import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from 'pino';

import { Workflow } from '../src/agents/workflow.js';
import { ROLES, roleProfiles, violatesReadActSplit, canHandTo } from '../src/agents/roles.js';
import { ProjectBook } from '../src/projects/projects.js';
import { OwnerNotifier } from '../src/channels/notifier.js';
import { Store } from '../src/store/store.js';
import type { Agent } from '../src/agent/agent.js';
import type { ChannelAdapter, OutboundCard, DeliveredCard } from '../src/channels/adapter.js';

/**
 * The multi-agent loop (`ideas.md` §4).
 *
 * The budget test comes first because it is the reason this is safe to leave
 * running: a reviewer that always finds something and a coder that always fixes
 * it is an infinite loop that spends a week of quota overnight, and neither
 * participant ever notices.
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
let projects: ProjectBook;
let channel: FakeChannel;
let projectId: string;

/** An agent whose answers are scripted, so the loop's shape is what is tested. */
function scriptedAgent(answers: string[]): Agent {
  let i = 0;
  return {
    newTaskId: () => `task-${i}`,
    turn: async () => ({
      ok: true,
      text: answers[Math.min(i++, answers.length - 1)] ?? 'WORKFLOW_COMPLETE',
      notice: '', profile: 'host-work' as const,
      turns: 1, tokens: 10, stoppedBy: 'end', awaitingApproval: false,
    }),
  } as unknown as Agent;
}

function failingAgent(): Agent {
  return {
    newTaskId: () => 't',
    turn: async () => ({
      ok: false, text: '', notice: '', profile: 'host-work' as const,
      turns: 0, tokens: 0, stoppedBy: 'error', awaitingApproval: false,
      error: 'the model was unreachable',
    }),
  } as unknown as Agent;
}

beforeEach(() => {
  store = Store.open(':memory:');
  projects = new ProjectBook(store);
  channel = new FakeChannel();

  const repo = mkdtempSync(join(tmpdir(), 'cleo-wf-'));
  mkdirSync(join(repo, '.git'), { recursive: true });
  projectId = projects.add({ name: 'demo', root: repo }).id;
});

const workflow = (agent: Agent, maxHandoffs?: number): Workflow => new Workflow({
  agent, projects, store, log: silent,
  notifier: new OwnerNotifier([channel], store),
  ...(maxHandoffs !== undefined ? { maxHandoffs } : {}),
});

describe('the handoff budget', () => {
  it('stops when work keeps changing hands', async () => {
    // A reviewer that always rejects and a coder that always resubmits.
    const bickering = workflow(scriptedAgent([
      'plan is ready. NEXT_ROLE: coder',
      'implemented. NEXT_ROLE: reviewer',
      'not quite. NEXT_ROLE: coder',
      'implemented again. NEXT_ROLE: reviewer',
      'still not quite. NEXT_ROLE: coder',
      'again. NEXT_ROLE: reviewer',
      'no. NEXT_ROLE: coder',
    ]), 3);

    const result = await bickering.run({ projectId, task: 'add CSV export' });

    expect(result.handoffs).toBeLessThanOrEqual(3);
    expect(result.stoppedBy).toBe('handoff-budget');
    expect(result.state).toBe('stopped');
  });

  it('tells the owner rather than stopping silently', async () => {
    // An unattended workflow that ends quietly is indistinguishable from one
    // still running, which is the worst of both.
    await workflow(scriptedAgent([
      'NEXT_ROLE: coder', 'NEXT_ROLE: reviewer', 'NEXT_ROLE: coder', 'NEXT_ROLE: reviewer',
    ]), 2).run({ projectId, task: 'x' });

    expect(channel.sent.map((c) => c.text).join()).toMatch(/stopped after/i);
  });
});

describe('a workflow that finishes', () => {
  it('runs plan, code, review, test and stops on the marker', async () => {
    const result = await workflow(scriptedAgent([
      'here is the plan. NEXT_ROLE: coder',
      'done. NEXT_ROLE: reviewer',
      'looks right. NEXT_ROLE: tester',
      'tests pass. WORKFLOW_COMPLETE',
    ])).run({ projectId, task: 'add CSV export' });

    expect(result.state).toBe('done');
    expect(result.steps.map((s) => s.role)).toEqual(['planner', 'coder', 'reviewer', 'tester']);
    expect(result.steps.every((s) => s.state === 'done')).toBe(true);
  });

  it('records every step, so the owner can see who did what', async () => {
    const result = await workflow(scriptedAgent([
      'plan. NEXT_ROLE: coder', 'code. WORKFLOW_COMPLETE',
    ])).run({ projectId, task: 'x' });

    const saved = store.listWorkflows(projectId);
    expect(saved).toHaveLength(1);
    expect((saved[0]!.steps as { role: string }[]).map((s) => s.role)).toEqual(['planner', 'coder']);
    expect(result.id).toBe(saved[0]!.id);
  });

  it('ends rather than guessing when nobody names a successor', async () => {
    // Inventing a next role would be inventing work.
    const result = await workflow(scriptedAgent(['I had a think and wandered off.']))
      .run({ projectId, task: 'x' });

    expect(result.state).toBe('done');
    expect(result.stoppedBy).toBe('no-next-role');
  });
});

describe('handoffs cannot wander', () => {
  it('refuses a handoff the role graph does not allow', async () => {
    // A reviewer restarting planning is how a loop becomes a spiral.
    const result = await workflow(scriptedAgent([
      'plan. NEXT_ROLE: coder',
      'code. NEXT_ROLE: reviewer',
      'hmm, replan this. NEXT_ROLE: planner',
    ])).run({ projectId, task: 'x' });

    expect(result.steps.map((s) => s.role)).toEqual(['planner', 'coder', 'reviewer']);
    expect(result.stoppedBy).toBe('no-next-role');
  });

  it('refuses a role that does not exist', async () => {
    const result = await workflow(scriptedAgent(['NEXT_ROLE: architect'])).run({ projectId, task: 'x' });
    expect(result.steps).toHaveLength(1);
  });

  it('agrees with the role table about what is legal', () => {
    expect(canHandTo('planner', 'coder')).toBe(true);
    expect(canHandTo('reviewer', 'planner')).toBe(false);
    expect(canHandTo('tester', 'coder')).toBe(true);
  });
});

describe('failures', () => {
  it('stops and says which step failed', async () => {
    const result = await workflow(failingAgent()).run({ projectId, task: 'x' });

    expect(result.state).toBe('failed');
    expect(result.stoppedBy).toBe('step-failed');
    expect(channel.sent.map((c) => c.text).join()).toMatch(/unreachable/i);
  });

  it('refuses to run against a project that does not exist', async () => {
    await expect(workflow(scriptedAgent(['x'])).run({ projectId: 'nope', task: 'x' }))
      .rejects.toThrow(/no such project/i);
  });
});

describe('the role table keeps D-02', () => {
  it('has no role that both reads the web and executes on the host', () => {
    /**
     * Asserted over the whole table, not per role. "Browse the docs then fix it"
     * is exactly the plausible-sounding role that would break the read/act split,
     * and this is what stops it being added quietly.
     */
    for (const profile of roleProfiles()) {
      expect(violatesReadActSplit(profile)).toBe(false);
    }
  });

  it('gives every role somewhere to hand to, or a reason not to', () => {
    for (const r of Object.values(ROLES)) {
      // A role with no successors is a terminal role. Every one that has them
      // must name roles that exist, or a handoff silently ends the workflow.
      for (const to of r.handsTo) expect(ROLES[to]).toBeDefined();
    }
  });
});

describe('quota pressure is a pause, not a failure', () => {
  it('records a deferral as stopped rather than failed', async () => {
    /**
     * Found by running one: the coder step came back "the seven_day window is
     * under pressure, resuming in about 1316 min" and the workflow recorded
     * `failed`. That tells the owner something broke when the governor did
     * exactly its job — and it invites a retry, the one response that makes it
     * worse.
     */
    const deferring = {
      newTaskId: () => 't',
      turn: async () => ({
        ok: false, text: '', notice: '', profile: 'host-work' as const,
        turns: 0, tokens: 0, stoppedBy: 'quota', awaitingApproval: false,
        error: 'The seven_day window is under pressure. Resuming in about 1316 min.',
      }),
    } as unknown as Agent;

    const result = await workflow(deferring).run({ projectId, task: 'x' });

    expect(result.state).toBe('stopped');
    expect(result.stoppedBy).toBe('quota');
    // Pending, not failed: the step has not been attempted and can be.
    expect(result.steps[0]?.state).toBe('pending');
  });

  it('says it will pick the work back up', async () => {
    const deferring = {
      newTaskId: () => 't',
      turn: async () => ({
        ok: false, text: '', notice: '', profile: 'host-work' as const,
        turns: 0, tokens: 0, stoppedBy: 'quota', awaitingApproval: false,
        error: 'out of quota',
      }),
    } as unknown as Agent;

    await workflow(deferring).run({ projectId, task: 'x' });
    const said = channel.sent.map((c) => c.text).join();

    expect(said).toMatch(/paused/i);
    expect(said).not.toMatch(/failed/i);
  });
});
