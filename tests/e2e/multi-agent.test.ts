import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from 'pino';

import { Workflow } from '../../packages/gateway/src/agents/workflow.js';
import { RepoBook } from '../../packages/gateway/src/repos/repos.js';
import { registerRepoTools } from '../../packages/gateway/src/repos/repo-tools.js';
import { ToolRegistry } from '../../packages/gateway/src/mcp/tools.js';
import { RevertBook } from '../../packages/gateway/src/tiers/revert.js';
import { ApprovalBook } from '../../packages/gateway/src/tiers/approvals.js';
import { OwnerNotifier } from '../../packages/gateway/src/channels/notifier.js';
import { Store } from '../../packages/gateway/src/store/store.js';
import type { Agent } from '../../packages/gateway/src/agent/agent.js';
import type { ChannelAdapter, OutboundCard, DeliveredCard } from '../../packages/gateway/src/channels/adapter.js';

/**
 * The multi-agent loop against a real repository (`ideas.md` Task E4, step 5).
 *
 * `workflow.test.ts` tests the loop's *shape* with every tool mocked out: who
 * hands to whom, what the budget does, that no role both reads the web and
 * executes. This is the half that was specified and never written — the roles
 * touching an actual git repository through the actual tool registry.
 *
 * It matters because that seam is where this product's bugs have lived. Twice
 * now a tool has passed its unit test against a mock while doing nothing at all
 * in reality: `sandbox_exec` reported exit 0 for four weeks while running no
 * program, and the browser rendered nothing because its container could not
 * write to /tmp. A workflow that calls a *fake* `repo_write` proves the loop and
 * nothing about whether a file appears on disk.
 *
 * The model is still scripted — the point is the wiring, and paying for four
 * frontier turns per CI run to watch a coder invent a CSV exporter would make
 * this the test everyone skips.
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
let registry: ToolRegistry;
let reverts: RevertBook;
let approvals: ApprovalBook;
let channel: FakeChannel;
let repoRoot: string;
let repoId: string;

/** A real git repository with a real file in it. */
function scratchRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'cleo-e2e-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });

  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@localhost');

  writeFileSync(join(root, 'export.js'), 'export function toXlsx(rows) {\n  return rows;\n}\n', 'utf8');
  git('add', '-A');
  git('commit', '-m', 'initial');
  return root;
}

beforeEach(() => {
  store = Store.open(':memory:');
  repos = new RepoBook(store);
  registry = new ToolRegistry();
  reverts = new RevertBook();
  approvals = new ApprovalBook(store, {
    ttlWakingMs: 60_000,
    quietHours: { start: '22:00', end: '08:00', timezone: 'UTC' },
  });
  channel = new FakeChannel();

  registerRepoTools({
    registry, repos, reverts, approvals, store, onApprovalRaised: () => {},
  });

  repoRoot = scratchRepo();
  repoId = repos.add({ name: 'exporter', root: repoRoot }).id;
});

/**
 * An agent whose turns really call the tools.
 *
 * Each scripted step is a function, so a "coder" writes a file through
 * `repo_write` exactly as a model would, and a "tester" really runs git.
 *
 * Keyed by **role**, not by position. A workflow now begins by choosing a crew
 * and can run two assignments at once, so "the third turn" stopped naming
 * anything — positionally, the evaluator's turn silently shifted every role by
 * one and this suite went on passing while testing the wrong pairing.
 */
function toolUsingAgent(
  steps: Record<string, () => Promise<string>>,
  crew = ['planner', 'coder', 'reviewer', 'tester'],
): Agent {
  let i = 0;
  return {
    newTaskId: () => `task-${i}`,
    turn: async (req: { sessionKey: string }) => {
      i += 1;
      const role = /workflow:[^:]+:([a-z]+)/.exec(req.sessionKey)?.[1] ?? 'unknown';

      const text = role === 'evaluator'
        ? JSON.stringify({ crew, reason: 'scripted for the e2e' })
        : await (steps[role] ?? (async () => 'WORKFLOW_COMPLETE'))();

      return {
        ok: true, text, notice: '', profile: 'host-work' as const,
        turns: 1, tokens: 10, stoppedBy: 'end', awaitingApproval: false,
      };
    },
  } as unknown as Agent;
}

/** The roles that carried work out. The evaluator is bookkeeping. */
const workerRoles = (steps: { role: string }[]): string[] =>
  steps.filter((s) => s.role !== 'evaluator').map((s) => s.role);

const ctx = () => ({ taskId: 'wf-task', profile: 'host-work' as const });

const workflow = (agent: Agent): Workflow => new Workflow({
  agent, repos, store, log: silent, notifier: new OwnerNotifier([channel], store),
});

describe('a crew working in a real repository', () => {
  it('reads, writes and runs git, and the change is on disk afterwards', async () => {
    const seen: string[] = [];

    const result = await workflow(toolUsingAgent({
      // Planner: actually look at what is there, then assign the work.
      planner: async () => {
        const listing = await registry.invoke('repo_list', { repoId }, ctx()) as { entries: string[] };
        seen.push(...listing.entries);
        return JSON.stringify({
          assignments: [{
            id: 'a', role: 'coder',
            instruction: 'Add a CSV exporter beside the XLSX one.',
          }],
        });
      },
      // Coder: actually write the file.
      coder: async () => {
        const before = await registry.invoke('repo_read', { repoId, path: 'export.js' }, ctx()) as
          { content: string };
        await registry.invoke('repo_write', {
          repoId,
          path: 'export.js',
          content: `${before.content}\nexport function toCsv(rows) {\n  return rows.join('\\n');\n}\n`,
        }, ctx());
        return 'Added toCsv.\nNEXT_ROLE: reviewer';
      },
      // Reviewer: actually read the change back.
      reviewer: async () => {
        const after = await registry.invoke('repo_read', { repoId, path: 'export.js' }, ctx()) as
          { content: string };
        expect(after.content).toContain('toCsv');
        return 'Looks right.\nNEXT_ROLE: tester';
      },
      // Tester: actually run git, through the same classifier host_exec uses.
      tester: async () => {
        const status = await registry.invoke('repo_exec', {
          repoId, command: 'git status --porcelain', why: 'confirm the change landed',
        }, ctx()) as { ran: boolean; stdout: string };
        expect(status.ran).toBe(true);
        expect(status.stdout).toContain('export.js');
        return 'Change is present and nothing else moved.\nWORKFLOW_COMPLETE';
      },
    })).run({ repoId, task: 'Add a CSV export alongside the XLSX one' });

    // The plan is the interface: every role appears, in order, with its output.
    expect(workerRoles(result.steps)).toEqual(['planner', 'coder', 'reviewer', 'tester']);
    expect(result.state).toBe('done');
    expect(seen).toContain('export.js');

    // And the point of the whole exercise: the file actually changed.
    expect(readFileSync(join(repoRoot, 'export.js'), 'utf8')).toContain('toCsv');
  });

  it('records a revert receipt, so the crew can be undone', async () => {
    // One worker, one job: a crew of just a coder, which is what the evaluator
    // picks for something this small.
    await workflow(toolUsingAgent({
      coder: async () => {
        await registry.invoke('repo_write', {
          repoId, path: 'export.js', content: 'wiped\n',
        }, ctx());
        return 'Done.\nWORKFLOW_COMPLETE';
      },
    }, ['coder'])).run({ repoId, task: 'break it' });

    const [handle] = reverts.available();
    expect(handle).toBeDefined();
    await reverts.revert(handle!.id);
    // Tier 2 means undoable, and this is what that has to mean in practice.
    expect(readFileSync(join(repoRoot, 'export.js'), 'utf8')).toContain('toXlsx');
  });

  it('cannot touch a file outside the repository, mid-workflow', async () => {
    /**
     * The containment property, exercised from inside the loop rather than
     * against the tool in isolation. A crew is the most plausible place for a
     * path to be built from something a step said rather than from a constant.
     */
    const outside = join(tmpdir(), `cleo-escape-${Date.now()}.txt`);

    await workflow(toolUsingAgent({
      coder: async () => {
        await expect(registry.invoke('repo_write', {
          repoId, path: `../../${outside.split(/[\\/]/).pop()}`, content: 'escaped',
        }, ctx())).rejects.toThrow(/escapes/i);
        return 'Refused, as it should be.\nWORKFLOW_COMPLETE';
      },
    }, ['coder'])).run({ repoId, task: 'try to escape' });

    expect(existsSync(outside)).toBe(false);
  });

  it('tells the owner when it finishes, rather than finishing quietly', async () => {
    await workflow(toolUsingAgent({ coder: async () => 'Done.\nWORKFLOW_COMPLETE' }, ['coder']))
      .run({ repoId, task: 'a small thing' });

    expect(channel.sent.map((c) => c.text).join()).toMatch(/exporter/i);
  });
});
