import { describe, it, expect } from 'vitest';
import { Workflow, resultText, referenceProblems, validateWorkflow, type WorkflowRun, type NodeResult } from '../src/workflow.js';

/**
 * What a workflow hands back (found by running real workflows, 2026-09-26).
 *
 * morning-brief called pc-health and was handed "false": the last node in
 * pc-health's order was an if, and the readings were two nodes earlier. The
 * local model then wrote a cheerful status out of the word "false". A
 * workflow says what it returns with `result`; without one, a yes-or-no is
 * never the answer.
 */
const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
const shell = (id: string) => ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } });
const overlay = (id: string) => ({ id, kind: 'overlay', label: id, position: { x: 0, y: 0 }, params: { overlay: 'PC health', text: '{{ nodes.read.output }}' } });
const extract = (id: string) => ({ id, kind: 'extract', label: id, position: { x: 0, y: 0 }, params: { from: 'read', regex: 'free: ([0-9]+)', group: 1 } });
const iff = (id: string) => ({ id, kind: 'if', label: id, position: { x: 0, y: 0 }, params: { when: { check: 'below', node: 'free', value: 30 } } });
const notify = (id: string) => ({ id, kind: 'notify', label: id, position: { x: 0, y: 0 }, params: { text: 'low' } });
const repeat = (id: string) => ({ id, kind: 'repeat', label: id, position: { x: 0, y: 0 }, params: { times: 2, collect: 'ping' } });
const edge = (from: string, to: string, port = 'out') => ({ from, port, to });

const pcHealth = (result?: string) => Workflow.parse({
  name: 'pc-health', description: 'Readings.', inputs: [{ kind: 'text', name: 'who', label: 'Who', default: 'me' }],
  nodes: [start, shell('read'), overlay('show'), extract('free'), iff('low'), notify('warn')],
  edges: [edge('start', 'read'), edge('read', 'show'), edge('read', 'free'), edge('free', 'low'), edge('low', 'warn', 'true')],
  ...(result === undefined ? {} : { result }),
});

const res = (output: string, extra: Partial<NodeResult> = {}): NodeResult => ({
  ok: true, skipped: false, output, number: null, exitCode: 0, file: null, untrusted: false, port: 'out', error: null, startedAt: 't', endedAt: 't', ...extra,
});
const skipped = (): NodeResult => res('', { skipped: true, port: null });

const run = (nodes: Record<string, NodeResult>): WorkflowRun => ({
  id: 'r1', name: 'pc-health', version: 1, trigger: 'workflow', args: { who: 'me' }, status: 'done', nodes,
  error: null, awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: '2026-09-26T08:30:00.000Z', endedAt: '2026-09-26T08:30:03.000Z',
});

const ran = run({
  start: res(''), read: res('CPU load: 14 %\nFree on C: 256 GB'), show: res('PC health: 2 rows'),
  free: res('256', { number: 256 }), low: res('false', { port: 'false' }), warn: skipped(),
});

describe('what a workflow hands back', () => {
  it('is its result, rendered with the run, when it says one', () => {
    expect(resultText(ran, pcHealth('Readings for {{ inputs.who }}:\n{{ nodes.read.output }}'))).toBe('Readings for me:\nCPU load: 14 %\nFree on C: 256 GB');
  });

  it('reads a node that did not run, or was skipped, as nothing', () => {
    expect(resultText(ran, pcHealth('[{{ nodes.warn.output }}]'))).toBe('[]');
    const { read: _r, ...rest } = ran.nodes;
    expect(resultText(run(rest), pcHealth('[{{ nodes.read.output }}]'))).toBe('[]');
  });

  it('without one, a yes-or-no from an if is never the answer', () => {
    // In order, low comes after free and show; its "false" was what was handed back.
    expect(resultText(ran, pcHealth())).not.toBe('false');
  });

  it('is checked like any template: a node that is not there, a field a node does not offer, an undeclared input', () => {
    const problems = referenceProblems(pcHealth('{{ nodes.nope.output }} {{ nodes.read.outputs }} {{ inputs.zz }}'));
    expect(problems.filter((p) => p.field === 'result')).toHaveLength(3);
    expect(problems.every((p) => p.node === null)).toBe(true);
    expect(validateWorkflow({ ...pcHealth(), result: '{{ nodes.read.output }}, {{ now }}' }).ok).toBe(true);
  });

  it('cannot read inside a repeat, only what the repeat collected', () => {
    const w = Workflow.parse({
      name: 'pings', description: 'Pings.', inputs: [],
      nodes: [start, repeat('loop'), shell('ping')],
      edges: [edge('start', 'loop'), edge('loop', 'ping', 'each')],
      result: '{{ nodes.ping.output }}',
    });
    expect(referenceProblems(w).find((p) => p.field === 'result')?.message).toMatch(/nodes\.loop\.outputs/);
    expect(referenceProblems({ ...w, result: '{{ nodes.loop.outputs }}' }).filter((p) => p.field === 'result')).toEqual([]);
  });
});

describe('a template that tries to read something and cannot (measured on qwen3, 2026-09-26)', () => {
  // The author mended the id extract-songs to extract_songs, and the result
  // still said {{ nodes.extract-songs.output }}: not a reference at all, so
  // nothing flagged it, and `cleo run` printed the braces.
  it('is a problem on the field, in a node or in the result', () => {
    const w = Workflow.parse({
      name: 'pc-health', description: 'x', inputs: [],
      nodes: [start, shell('read'), { id: 'say', kind: 'notify', label: 'Say', position: { x: 0, y: 0 }, params: { text: 'Got {{ nodes.re-ad.output }}' } }],
      edges: [edge('start', 'read'), edge('read', 'say')],
      result: '{{ inputs.My Name }}',
    });
    const found = referenceProblems(w);
    expect(found.find((p) => p.node === 'say')?.message).toBe('"{{ nodes.re-ad.output }}" is not something a template can read. Write it like {{ nodes.read.output }}.');
    expect(found.find((p) => p.field === 'result')?.message).toMatch(/inputs\.My Name/);
  });

  it('leaves braces alone that are not trying to read anything', () => {
    const w = Workflow.parse({
      name: 'pc-health', description: 'x', inputs: [],
      nodes: [start, shell('read'), { id: 'say', kind: 'notify', label: 'Say', position: { x: 0, y: 0 }, params: { text: 'Literal {{ like this }} and {{ nodes.read.output }}' } }],
      edges: [edge('start', 'read'), edge('read', 'say')],
    });
    expect(referenceProblems(w)).toEqual([]);
  });
});

describe('the day and the time, as the owner reads them (round 3)', () => {
  // {{ now }} is an ISO instant in UTC: right for a file name a machine
  // sorts, wrong for "Top 10 today" in a message. {{ today }} and {{ time }}
  // are the local date and the local hour and minute.
  it('are things a template can read, in a node and in the result', () => {
    const w = Workflow.parse({
      name: 'pc-health', description: 'x', inputs: [],
      nodes: [start, shell('read'), { id: 'say', kind: 'notify', label: 'Say', position: { x: 0, y: 0 }, params: { text: 'On {{ today }} at {{ time }}' } }],
      edges: [edge('start', 'read'), edge('read', 'say')],
      result: '{{ today }} {{ time }}',
    });
    expect(referenceProblems(w)).toEqual([]);
  });

  it('render in the result from when the run ended, in local time', () => {
    const w = pcHealth('{{ today }} {{ time }}');
    const out = resultText({ ...ran, endedAt: '2026-09-26T08:30:00.000Z' }, w);
    const local = new Date('2026-09-26T08:30:00.000Z');
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(out).toBe(`${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())} ${pad(local.getHours())}:${pad(local.getMinutes())}`);
  });
});
