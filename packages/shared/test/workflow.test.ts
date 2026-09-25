import { describe, it, expect } from 'vitest';
import {
  Workflow, graphProblems, topologicalOrder, repeatBodies, bodyOf, portsOf,
  MAX_NODES, type Problem,
} from '../src/workflow.js';

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
const shell = (id: string, script = 'echo hi') =>
  ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script } });
const edge = (from: string, to: string, port = 'out') => ({ from, port, to });

function wf(nodes: unknown[], edges: unknown[] = []) {
  return Workflow.parse({ name: 'demo', description: 'A demo.', nodes, edges });
}

const messages = (problems: Problem[]) => problems.map((p) => `${p.node ?? '-'}: ${p.message}`);

describe('the schema', () => {
  it('applies defaults so the engine never reads an absent field', () => {
    const w = wf([start, shell('a')], [edge('start', 'a')]);
    expect(w.limits.wallClockMinutes).toBe(30);
    expect(w.inputs).toEqual([]);
    const a = w.nodes[1]!;
    if (a.kind !== 'shell') throw new Error('kind');
    expect(a.params.timeoutSeconds).toBe(60);
    expect(a.params.onError).toBe('stop');
  });

  it('refuses a name that is not a name, and the reserved prefix', () => {
    expect(() => Workflow.parse({ name: 'Not A Name', description: 'x', nodes: [start] })).toThrow();
    expect(graphProblems(Workflow.parse({ name: 'wf-thing', description: 'x', nodes: [start] })))
      .toContainEqual({ node: null, field: 'name', message: 'A name may not start with "wf-": that prefix belongs to the schedule automations.' });
  });

  it('knows each kind\'s ports', () => {
    expect(portsOf('if')).toEqual(['true', 'false']);
    expect(portsOf('repeat')).toEqual(['each', 'done']);
    expect(portsOf('shell')).toEqual(['out']);
  });
});

describe('graph problems', () => {
  it('finds none on a straight line', () => {
    expect(graphProblems(wf([start, shell('a'), shell('b')], [edge('start', 'a'), edge('a', 'b')]))).toEqual([]);
  });

  it('wants exactly one start, unique ids, and nothing pointing at start', () => {
    const two = wf([start, { ...start, id: 'start2' }]);
    expect(messages(graphProblems(two))).toContain('-: A workflow has exactly one Start node; this one has 2.');
    const dup = wf([start, shell('a'), shell('a')]);
    expect(messages(graphProblems(dup))).toContain('a: Two nodes share the id "a".');
    const back = wf([start, shell('a')], [edge('start', 'a'), edge('a', 'start')]);
    expect(messages(graphProblems(back))).toContain('a: Nothing can lead into Start.');
  });

  it('refuses an edge to nowhere, and a port the source does not have', () => {
    const w = wf([start, shell('a')], [edge('start', 'ghost'), edge('a', 'start', 'true')]);
    const msgs = messages(graphProblems(w));
    expect(msgs).toContain('start: An edge points at "ghost", which is not a node.');
    expect(msgs).toContain('a: A shell node has no "true" port; it has: out.');
  });

  it('refuses a cycle, and repeat is the only loop', () => {
    const w = wf([start, shell('a'), shell('b')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'a')]);
    expect(messages(graphProblems(w))).toContain('-: The graph loops back on itself (b → a). Use a Repeat node for loops.');
    expect(topologicalOrder(w)).toBeNull();
  });

  it('wants every node reachable from Start', () => {
    const w = wf([start, shell('a'), shell('orphan')], [edge('start', 'a')]);
    expect(messages(graphProblems(w))).toContain('orphan: Nothing leads to "orphan" from Start.');
  });

  it('orders nodes so every source precedes its targets, ties by declaration', () => {
    const w = wf([start, shell('b'), shell('a')], [edge('start', 'a'), edge('start', 'b'), edge('a', 'b')]);
    expect(topologicalOrder(w)).toEqual(['start', 'a', 'b']);
  });

  it('keeps a repeat body closed: entered only by each, and never left', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 3 } };
    const good = wf([start, rep, shell('body'), shell('after')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')]);
    expect(graphProblems(good)).toEqual([]);
    expect([...repeatBodies(good).get('loop')!]).toEqual(['body']);
    expect(bodyOf(good).get('body')).toBe('loop');
    expect(bodyOf(good).has('after')).toBe(false);

    const leaks = wf([start, rep, shell('body'), shell('after')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('body', 'after'), edge('loop', 'after', 'done')]);
    expect(messages(graphProblems(leaks))).toContain('body: "body" runs inside the repeat "loop" and cannot lead outside it; connect from the repeat\'s done port instead.');

    const entered = wf([start, rep, shell('body'), shell('side')],
      [edge('start', 'loop'), edge('start', 'side'), edge('loop', 'body', 'each'), edge('side', 'body')]);
    expect(messages(graphProblems(entered))).toContain('side: "side" leads into the repeat body of "loop" from outside; only the each port may.');
  });

  it('wants collect to name a body node, or a single leaf to collect', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const twoLeaves = wf([start, rep, shell('x'), shell('y')],
      [edge('start', 'loop'), edge('loop', 'x', 'each'), edge('loop', 'y', 'each')]);
    expect(messages(graphProblems(twoLeaves))).toContain('loop: The repeat body has more than one last node (x, y); set "collect" to the one whose output to keep.');
    const wrongCollect = wf([start, { ...rep, params: { times: 2, collect: 'start' } }, shell('x')],
      [edge('start', 'loop'), edge('loop', 'x', 'each')]);
    expect(messages(graphProblems(wrongCollect))).toContain('loop: "collect" names "start", which is not inside this repeat.');
  });

  it('refuses a repeat inside a repeat, and an until naming a node outside the body', () => {
    const outer = { id: 'outer', kind: 'repeat', label: 'Outer', position: { x: 0, y: 0 }, params: { times: 2 } };
    const inner = { id: 'inner', kind: 'repeat', label: 'Inner', position: { x: 0, y: 0 }, params: { times: 2 } };
    const nested = wf([start, outer, inner, shell('x')],
      [edge('start', 'outer'), edge('outer', 'inner', 'each'), edge('inner', 'x', 'each')]);
    expect(messages(graphProblems(nested))).toContain('inner: A repeat inside a repeat is not supported.');

    const until = { ...outer, params: { times: 2, until: { check: 'ok', node: 'start' } } };
    const w = wf([start, until, shell('x')], [edge('start', 'outer'), edge('outer', 'x', 'each')]);
    expect(messages(graphProblems(w))).toContain('outer: "until" may only look at nodes inside the repeat; "start" is outside.');
  });

  it('requires exactly one of times or forSeconds', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: {} };
    const w = wf([start, rep, shell('x')], [edge('start', 'loop'), edge('loop', 'x', 'each')]);
    expect(messages(graphProblems(w))).toContain('loop: A repeat needs either "times" or "forSeconds".');
  });

  it('caps the node count', () => {
    const many = Array.from({ length: MAX_NODES }, (_, i) => shell(`n${i}`));
    expect(() => Workflow.parse({ name: 'big', description: 'x', nodes: [start, ...many] })).toThrow();
  });
});
