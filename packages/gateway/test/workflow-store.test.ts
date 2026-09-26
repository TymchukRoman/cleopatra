import { describe, it, expect, beforeEach } from 'vitest';
import type { WorkflowRun } from '@cleo/shared';
import { Store } from '../src/store/store.js';

let store: Store;
beforeEach(() => { store = Store.open(':memory:'); });

const run = (id: string, name: string, status: WorkflowRun['status'] = 'done', startedAt = '2026-09-25T10:00:00.000Z'): WorkflowRun => ({
  id, name, version: 1, trigger: 'ui', args: { a: '1' }, status, nodes: {}, error: null,
  awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt, endedAt: null,
});

describe('workflows', () => {
  it('stores a spec and bumps the version on every put', () => {
    const first = store.workflows.put({ name: 'demo', spec: '{"v":1}', source: 'ui' });
    expect(first.version).toBe(1);
    const second = store.workflows.put({ name: 'demo', spec: '{"v":2}', source: 'chat' });
    expect(second.version).toBe(2);
    expect(second.createdAt).toBe(first.createdAt);
    expect(store.workflows.get('demo')?.spec).toBe('{"v":2}');
    expect(store.workflows.list().map((w) => w.name)).toEqual(['demo']);
  });

  it('removing one takes its runs and grants with it', () => {
    store.workflows.put({ name: 'demo', spec: '{}', source: 'ui' });
    store.workflows.putRun(run('r1', 'demo'));
    store.workflows.putGrant({ workflow: 'demo', nodeId: 'n', hash: 'h', approvalId: 'a', status: 'granted' });
    expect(store.workflows.remove('demo')).toBe(true);
    expect(store.workflows.getRun('r1')).toBeNull();
    expect(store.workflows.grantsFor('demo')).toEqual([]);
    expect(store.workflows.remove('demo')).toBe(false);
  });
});

describe('runs', () => {
  it('round-trips a run with its node results, newest first', () => {
    store.workflows.putRun(run('r1', 'demo', 'done', '2026-09-25T10:00:00.000Z'));
    const r2 = run('r2', 'demo', 'running', '2026-09-25T11:00:00.000Z');
    r2.nodes['a'] = { ok: true, skipped: false, output: 'hi', number: null, exitCode: 0, file: null, untrusted: false, port: 'out', error: null, startedAt: 't', endedAt: 't' };
    store.workflows.putRun(r2);
    expect(store.workflows.listRuns('demo').map((r) => r.id)).toEqual(['r2', 'r1']);
    expect(store.workflows.getRun('r2')?.nodes['a']?.output).toBe('hi');
    expect(store.workflows.runningRuns().map((r) => r.id)).toEqual(['r2']);
  });

  it('finds the run parked on an approval', () => {
    const r = run('r1', 'demo', 'awaiting-approval');
    r.awaitingNode = 'n'; r.awaitingApprovalId = 'ap1';
    store.workflows.putRun(r);
    expect(store.workflows.runAwaiting('ap1')?.id).toBe('r1');
    expect(store.workflows.runAwaiting('nope')).toBeNull();
  });

  it('prunes old runs but always keeps the newest few per workflow', () => {
    for (let i = 0; i < 25; i += 1) {
      store.workflows.putRun(run(`r${i}`, 'demo', 'done', `2026-01-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`));
    }
    const removed = store.workflows.pruneRuns('2026-12-31T00:00:00.000Z', 20);
    expect(removed.length).toBe(5);
    expect(store.workflows.listRuns('demo', 100).length).toBe(20);
  });
});

describe('grants', () => {
  it('upserts by workflow and node, and finds by approval', () => {
    store.workflows.putGrant({ workflow: 'demo', nodeId: 'n', hash: 'h1', approvalId: 'a1', status: 'pending' });
    store.workflows.putGrant({ workflow: 'demo', nodeId: 'n', hash: 'h2', approvalId: 'a2', status: 'granted' });
    expect(store.workflows.grant('demo', 'n')).toMatchObject({ hash: 'h2', approvalId: 'a2', status: 'granted' });
    expect(store.workflows.grantByApproval('a2')?.nodeId).toBe('n');
    expect(store.workflows.grantByApproval('a1')).toBeNull();
    store.workflows.deleteGrant('demo', 'n');
    expect(store.workflows.grant('demo', 'n')).toBeNull();
  });
});

describe('custom jobs carry a workflow', () => {
  it('stores and reads the workflow name and its args', () => {
    store.putCustomJob({
      name: 'wf-demo', expression: '0 9 * * *', prompt: 'Runs the workflow demo.', enabled: true,
      createdAt: 't', lastRunAt: null, lastResult: null, workflow: 'demo', workflowArgs: '{"a":"1"}',
    });
    const job = store.listCustomJobs().find((j) => j.name === 'wf-demo')!;
    expect(job.workflow).toBe('demo');
    expect(job.workflowArgs).toBe('{"a":"1"}');
    store.putCustomJob({ name: 'plain', expression: '0 9 * * *', prompt: 'x', enabled: true, createdAt: 't', lastRunAt: null, lastResult: null });
    expect(store.listCustomJobs().find((j) => j.name === 'plain')!.workflow).toBeNull();
  });
});

describe('what a pruned run leaves behind (review minors)', () => {
  it('pruning a run forgets the sessions its prompt nodes opened, and only those', () => {
    store.workflows.putRun(run('old', 'demo', 'done', '2026-01-01T00:00:00.000Z'));
    store.workflows.putRun(run('kept', 'demo', 'done', '2026-09-25T00:00:00.000Z'));
    store.createSession('s1', 'workflow:old:ask');
    store.createSession('s2', 'workflow:kept:ask');
    store.createSession('s3', 'chat:owner');
    expect(store.workflows.pruneRuns('2026-06-01T00:00:00.000Z', 0)).toEqual(['old']);
    expect(store.latestSession('workflow:old:ask')).toBeNull();
    expect(store.latestSession('workflow:kept:ask')).not.toBeNull();
    expect(store.latestSession('chat:owner')).not.toBeNull();
  });

  it('removing a workflow forgets its runs\' sessions too', () => {
    store.workflows.put({ name: 'demo', spec: '{}', source: 'ui' });
    store.workflows.putRun(run('r1', 'demo'));
    store.createSession('s1', 'workflow:r1:ask');
    store.workflows.remove('demo');
    expect(store.latestSession('workflow:r1:ask')).toBeNull();
  });
});

describe('versions (round 2)', () => {
  it('every save is kept as a version, newest first, and a version can be read back', () => {
    store.workflows.put({ name: 'demo', spec: '{"v":1}', source: 'ui' });
    store.workflows.put({ name: 'demo', spec: '{"v":2}', source: 'chat' });
    const versions = store.workflows.listVersions('demo');
    expect(versions.map((v) => [v.version, v.source])).toEqual([[2, 'chat'], [1, 'ui']]);
    expect(store.workflows.getVersion('demo', 1)?.spec).toBe('{"v":1}');
    expect(store.workflows.getVersion('demo', 9)).toBeNull();
  });

  it('keeps the last thirty, and removing the workflow removes its history', () => {
    for (let i = 1; i <= 35; i += 1) store.workflows.put({ name: 'demo', spec: `{"v":${i}}`, source: 'ui' });
    const versions = store.workflows.listVersions('demo');
    expect(versions).toHaveLength(30);
    expect(versions.at(-1)?.version).toBe(6);
    store.workflows.remove('demo');
    expect(store.workflows.listVersions('demo')).toEqual([]);
  });

  it('a run keeps its plan: up to a node, or again from one', () => {
    store.workflows.putRun({ ...run('r1', 'demo'), plan: { stopAfter: 'b' } });
    store.workflows.putRun({ ...run('r2', 'demo'), plan: { from: 'c', rerunOf: 'r1' } });
    expect(store.workflows.getRun('r1')?.plan).toEqual({ stopAfter: 'b' });
    expect(store.workflows.getRun('r2')?.plan).toEqual({ from: 'c', rerunOf: 'r1' });
    store.workflows.putRun(run('r3', 'demo'));
    expect(store.workflows.getRun('r3')?.plan ?? null).toBeNull();
  });
});

describe('a run row that is corrupt (error-safety audit, round 3)', () => {
  // One run whose JSON was cut short — a disk full mid-write, a hand edit —
  // made every start fail: boot marks interrupted runs failed, and that read
  // parsed every running row with a bare JSON.parse.
  it('reads as a run with nothing in it rather than stopping the gateway', async () => {
    const { Store } = await import('../src/store/store.js');
    const store = Store.open(':memory:');
    const db = (store as unknown as { db: import('better-sqlite3').Database }).db;
    db.prepare(`INSERT INTO workflow_runs (id, name, version, trigger, args, status, nodes, started_at, paused_ms)
      VALUES ('r1', 'demo', 1, 'ui', '{"a":', 'running', '{"start": {"ok"', '2026-09-26T00:00:00.000Z', 0)`).run();
    expect(() => store.workflows.runningRuns()).not.toThrow();
    const run = store.workflows.getRun('r1')!;
    expect(run.nodes).toEqual({});
    expect(run.args).toEqual({});
  });
});
