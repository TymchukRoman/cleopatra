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

import {
  templateReferences, renderTemplate, referenceProblems, untrustedNodes, taintProblems,
  staticPayloads, validateWorkflow, firstNumber, resultText, type WorkflowRun,
} from '../src/workflow.js';

const http = (id: string, endpoint = 'api') =>
  ({ id, kind: 'http', label: id, position: { x: 0, y: 0 }, params: { endpoint } });
const notify = (id: string, text: string) =>
  ({ id, kind: 'notify', label: id, position: { x: 0, y: 0 }, params: { text } });
const script = (id: string, files: Record<string, string>) =>
  ({ id, kind: 'script', label: id, position: { x: 0, y: 0 }, params: { language: 'python', code: 'print(1)', files } });
const prompt = (id: string, profile: string, text: string) =>
  ({ id, kind: 'prompt', label: id, position: { x: 0, y: 0 }, params: { profile, prompt: text } });

describe('templates', () => {
  it('finds each reference once, in order, and ignores anything that is not one', () => {
    expect(templateReferences('{{ inputs.a }} and {{inputs.b}} and {{ inputs.a }} and {{ not a ref }}'))
      .toEqual(['inputs.a', 'inputs.b']);
  });

  it('renders through a resolver and reports what it could not resolve', () => {
    const out = renderTemplate('Hi {{ inputs.name }}, {{ nodes.x.output }}', (ref) => ref === 'inputs.name' ? 'Ada' : null);
    expect(out.text).toBe('Hi Ada, {{ nodes.x.output }}');
    expect(out.missing).toEqual(['nodes.x.output']);
  });

  it('refuses a reference to nothing, and one to a node that runs later', () => {
    const w = wf(
      [start, shell('a', 'echo {{ inputs.nope }} {{ nodes.b.output }} {{ nodes.a.bogus }}'), shell('b')],
      [edge('start', 'a'), edge('a', 'b')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toContain('a: "{{ inputs.nope }}" names an input this workflow does not declare.');
    expect(msgs).toContain('a: "{{ nodes.b.output }}" refers to "b", which does not run before "a".');
    expect(msgs).toContain('a: "{{ nodes.a.bogus }}" asks for "bogus"; a node offers output, number, exitCode or file.');
  });

  it('lets a node after a repeat read the collection, but not the body directly', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const w = wf(
      [start, rep, shell('body'), shell('after', 'echo {{ nodes.loop.outputs }} {{ nodes.loop.count }} {{ nodes.body.output }}')],
      [edge('start', 'loop'), edge('loop', 'body', 'each'), edge('loop', 'after', 'done')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toEqual(['after: "{{ nodes.body.output }}" refers to "body", which runs inside a repeat; read "{{ nodes.loop.outputs }}" instead.']);
  });

  it('accepts the run facts', () => {
    const w = wf([start, notify('n', '{{ run.id }} {{ run.startedAt }} {{ workflow.name }} {{ now }}')], [edge('start', 'n')]);
    expect(referenceProblems(w)).toEqual([]);
  });
});

describe('taint', () => {
  it('marks http and outside prompts untrusted, and follows data flow through scripts', () => {
    const w = wf(
      [start, http('fetch'), script('parse', { raw: '{{ nodes.fetch.output }}' }), script('pure', { x: 'literal' }),
        prompt('web', 'web', 'read'), prompt('host', 'host', 'do')],
      [edge('start', 'fetch'), edge('fetch', 'parse'), edge('parse', 'pure'), edge('pure', 'web'), edge('web', 'host')],
    );
    expect([...untrustedNodes(w)].sort()).toEqual(['fetch', 'parse', 'web']);
  });

  it('refuses a shell or host prompt that reads an untrusted value', () => {
    const w = wf(
      [start, http('fetch'), shell('danger', 'echo {{ nodes.fetch.output }}'), prompt('p', 'host', 'use {{ nodes.fetch.number }}')],
      [edge('start', 'fetch'), edge('fetch', 'danger'), edge('danger', 'p')],
    );
    const msgs = messages(taintProblems(w));
    expect(msgs).toContain('danger: "{{ nodes.fetch.output }}" came from outside (fetch); a script on this PC may only use trusted values.');
    expect(msgs).toContain('p: "{{ nodes.fetch.number }}" came from outside (fetch); a prompt with host tools may only use trusted values.');
  });

  it('allows a condition to test an untrusted output, because the result is a boolean', () => {
    const iff = { id: 'iff', kind: 'if', label: 'If', position: { x: 0, y: 0 }, params: { when: { check: 'contains', node: 'fetch', phrase: 'done' } } };
    const w = wf([start, http('fetch'), iff, shell('yes')], [edge('start', 'fetch'), edge('fetch', 'iff'), edge('iff', 'yes', 'true')]);
    expect(taintProblems(w)).toEqual([]);
  });

  it('a repeat is as trusted as what it collects', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2 } };
    const w = wf([start, rep, http('poll'), shell('after', 'echo {{ nodes.loop.outputs }}')],
      [edge('start', 'loop'), edge('loop', 'poll', 'each'), edge('loop', 'after', 'done')]);
    expect(untrustedNodes(w).has('loop')).toBe(true);
    expect(messages(taintProblems(w))).toContain('after: "{{ nodes.loop.outputs }}" came from outside (loop); a script on this PC may only use trusted values.');
  });
});

describe('static payloads', () => {
  it('lists shell scripts and http bodies that contain no template', () => {
    const post = { ...http('post'), params: { endpoint: 'api', body: '{"a":1}' } };
    const dyn = { ...http('dyn'), params: { endpoint: 'api', body: '{"a":"{{ inputs.x }}"}' } };
    const w = wf([start, shell('s', 'echo static'), shell('d', 'echo {{ now }}'), post, dyn],
      [edge('start', 's'), edge('s', 'd'), edge('d', 'post'), edge('post', 'dyn')]);
    expect(staticPayloads(w)).toEqual([
      { node: 's', kind: 'shell', text: 'echo static' },
      { node: 'post', kind: 'http', text: '{"a":1}' },
    ]);
  });
});

describe('validateWorkflow', () => {
  it('turns schema issues into problems keyed by node', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, { ...shell('a'), params: { language: 'bash', script: 'x' } }] });
    expect(v.ok).toBe(false);
    expect(v.workflow).toBeNull();
    expect(v.problems.some((p) => p.node === 'a' && p.field === 'params.language')).toBe(true);
  });

  it('returns the parsed workflow and its static payloads when clean', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a')], edges: [edge('start', 'a')] });
    expect(v.ok).toBe(true);
    expect(v.workflow?.limits.wallClockMinutes).toBe(30);
    expect(v.staticPayloads).toEqual([{ node: 'a', kind: 'shell', text: 'echo hi' }]);
  });

  it('returns graph, reference and taint problems together', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x',
      nodes: [start, http('f'), shell('a', 'echo {{ nodes.f.output }} {{ inputs.zz }}'), shell('orphan')],
      edges: [edge('start', 'f'), edge('f', 'a')] });
    const msgs = messages(v.problems);
    expect(msgs.some((m) => m.startsWith('orphan:'))).toBe(true);
    expect(msgs.some((m) => m.includes('inputs.zz'))).toBe(true);
    expect(msgs.some((m) => m.includes('came from outside'))).toBe(true);
  });
});

describe('results', () => {
  it('reads the first number out of an output', () => {
    expect(firstNumber('temp 47.5 C, was 44')).toBe(47.5);
    expect(firstNumber('-3')).toBe(-3);
    expect(firstNumber('none')).toBeNull();
  });

  it('the result text is the last node in order that produced output', () => {
    const w = wf([start, shell('a'), shell('b'), notify('n', 'hi')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'n')]);
    const res = (output: string) => ({ ok: true, skipped: false, output, number: null, exitCode: 0, file: null, untrusted: false, port: 'out' as const, error: null, startedAt: 't', endedAt: 't' });
    const run: WorkflowRun = { id: 'r', name: 'demo', version: 1, trigger: 'ui', args: {}, status: 'done',
      nodes: { start: res(''), a: res('first'), b: res(''), n: res('hi') }, error: null, awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: 't', endedAt: 't' };
    expect(resultText(run, w)).toBe('hi');
    run.nodes['n'] = res('');
    expect(resultText(run, w)).toBe('first');
  });
});

describe('references that are not templates (final review, Important 5)', () => {
  // A condition or an artifact names a node in a field, not in `{{ }}`. The
  // same rules apply, or a condition that can never be true saves cleanly and
  // answers false forever at run time.
  const iff = (node: string, when: Record<string, unknown>) =>
    ({ id: node, kind: 'if', label: node, position: { x: 0, y: 0 }, params: { when } });
  const keep = (id: string, from: string) =>
    ({ id, kind: 'artifact', label: id, position: { x: 0, y: 0 }, params: { path: 'x.txt', from } });

  it('an if that looks at a node that is not there, or runs later, is a problem on the if', () => {
    const w = wf(
      [start, iff('a', { check: 'ok', node: 'ghost' }), iff('b', { check: 'contains', node: 'later', phrase: 'x' }), shell('later')],
      [edge('start', 'a'), edge('a', 'b', 'true'), edge('b', 'later', 'true')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toContain('a: "when" looks at "ghost", which is not a node.');
    expect(msgs).toContain('b: "when" looks at "later", which does not run before "b".');
  });

  it('a condition on an input the workflow does not declare is a problem', () => {
    const rep = { id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params: { times: 2, until: { check: 'input', name: 'nope' } } };
    const w = wf(
      [start, iff('a', { check: 'input', name: 'missing' }), rep, shell('body')],
      [edge('start', 'a'), edge('a', 'loop', 'true'), edge('loop', 'body', 'each')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toContain('a: "when" names an input this workflow does not declare: "missing".');
    expect(msgs).toContain('loop: "until" names an input this workflow does not declare: "nope".');
  });

  it('an artifact that keeps a file from a node that is not there, or runs later, is a problem', () => {
    const w = wf(
      [start, keep('k1', 'ghost'), keep('k2', 'later'), shell('later')],
      [edge('start', 'k1'), edge('k1', 'k2'), edge('k2', 'later')],
    );
    const msgs = messages(referenceProblems(w));
    expect(msgs).toContain('k1: "from" names "ghost", which is not a node.');
    expect(msgs).toContain('k2: "from" names "later", which does not run before "k2".');
  });

  it('a condition and an artifact that name a node that ran before them are fine', () => {
    const w = wf(
      [start, shell('a'), iff('b', { check: 'ok', node: 'a' }), keep('k', 'a')],
      [edge('start', 'a'), edge('a', 'b'), edge('b', 'k', 'true')],
      );
    expect(messages(referenceProblems(w))).toEqual([]);
  });
});

describe('taint through an artifact (review minors)', () => {
  it('an artifact that keeps a file from an untrusted node is untrusted', () => {
    const keep = { id: 'k', kind: 'artifact', label: 'k', position: { x: 0, y: 0 }, params: { path: 'x.bin', from: 'h' } };
    const w = wf([start, http('h'), keep], [edge('start', 'h'), edge('h', 'k')]);
    expect(untrustedNodes(w).has('k')).toBe(true);
  });
});

describe('retries (round 2)', () => {
  it('a node that talks to the world may retry up to five times; the default is none', () => {
    const w = wf([start, { ...shell('a'), params: { language: 'cmd', script: 'echo hi', retries: 3, retryDelaySeconds: 5 } }], [edge('start', 'a')]);
    const a = w.nodes[1]!;
    if (a.kind !== 'shell') throw new Error('kind');
    expect(a.params.retries).toBe(3);
    expect(a.params.retryDelaySeconds).toBe(5);
    const plain = wf([start, shell('b')], [edge('start', 'b')]).nodes[1]!;
    if (plain.kind !== 'shell') throw new Error('kind');
    expect(plain.params.retries).toBe(0);
    expect(() => wf([start, { ...shell('c'), params: { language: 'cmd', script: 'x', retries: 9 } }], [edge('start', 'c')])).toThrow();
  });
});

describe('the extract node (round 2)', () => {
  const extract = (id: string, params: Record<string, unknown>) => ({ id, kind: 'extract', label: id, position: { x: 0, y: 0 }, params });

  it('reads a JSON path or a pattern from an earlier node, and wants exactly one of them', () => {
    const ok = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a'), extract('temp', { from: 'a', json: 'sensors[0].celsius' })], edges: [edge('start', 'a'), edge('a', 'temp')] });
    expect(ok.problems).toEqual([]);
    const both = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a'), extract('temp', { from: 'a', json: 'x', regex: 'y' })], edges: [edge('start', 'a'), edge('a', 'temp')] });
    expect(messages(both.problems)).toContain('temp: An extract takes a JSON path or a pattern, not both.');
    const neither = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a'), extract('temp', { from: 'a' })], edges: [edge('start', 'a'), edge('a', 'temp')] });
    expect(messages(neither.problems)).toContain('temp: An extract needs a JSON path or a pattern.');
  });

  it('refuses a pattern that is not one, and a path it cannot read', () => {
    const bad = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a'), extract('p', { from: 'a', regex: '(unclosed' }), extract('q', { from: 'a', json: 'a..b' })], edges: [edge('start', 'a'), edge('a', 'p'), edge('p', 'q')] });
    const msgs = messages(bad.problems);
    expect(msgs.some((m) => m.startsWith('p: "(unclosed" is not a pattern'))).toBe(true);
    expect(msgs).toContain('q: "a..b" is not a JSON path. Write it like items[0].name.');
  });

  it('must read a node that runs before it, and carries that node\'s taint', () => {
    const later = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, extract('x', { from: 'a', json: 'k' }), shell('a')], edges: [edge('start', 'x'), edge('x', 'a')] });
    expect(messages(later.problems)).toContain('x: "from" names "a", which does not run before "x".');
    const w = wf([start, http('h'), extract('x', { from: 'h', json: 'k' })], [edge('start', 'h'), edge('h', 'x')]);
    expect(untrustedNodes(w).has('x')).toBe(true);
    const leak = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, http('h'), extract('x', { from: 'h', json: 'k' }), shell('run', 'echo {{ nodes.x.output }}')], edges: [edge('start', 'h'), edge('h', 'x'), edge('x', 'run')] });
    expect(leak.ok).toBe(false);
  });
});

describe('repeat bounds from an input (round 2)', () => {
  const rep = (params: Record<string, unknown>) => ({ id: 'loop', kind: 'repeat', label: 'Loop', position: { x: 0, y: 0 }, params });
  const inputs = [{ kind: 'number', name: 'minutes', label: 'Minutes' }, { kind: 'text', name: 'word', label: 'Word' }];

  it('a count, a duration or an interval may name a number input', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', inputs, nodes: [start, rep({ forSeconds: '{{ inputs.minutes }}', everySeconds: 5 }), shell('x')], edges: [edge('start', 'loop'), edge('loop', 'x', 'each')] });
    expect(v.problems).toEqual([]);
  });

  it('refuses an input that is not declared, or is not a number', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', inputs, nodes: [start, rep({ times: '{{ inputs.word }}', everySeconds: '{{ inputs.nope }}' }), shell('x')], edges: [edge('start', 'loop'), edge('loop', 'x', 'each')] });
    const msgs = messages(v.problems);
    expect(msgs).toContain('loop: "times" reads "word", which is not a number input.');
    expect(msgs).toContain('loop: "everySeconds" reads "nope", which this workflow does not declare.');
  });
});

describe('http path and query (round 2)', () => {
  it('a path and query values may carry templates, checked like any other', () => {
    const node = { id: 'poll', kind: 'http', label: 'Poll', position: { x: 0, y: 0 }, params: { endpoint: 'api', path: 'history/{{ nodes.a.output }}', query: { page: '{{ inputs.nope }}' } } };
    const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a'), node], edges: [edge('start', 'a'), edge('a', 'poll')] });
    expect(messages(v.problems)).toEqual(['poll: "{{ inputs.nope }}" names an input this workflow does not declare.']);
  });

  it('a path may not climb out of the endpoint or name another host', () => {
    const node = (path: string) => ({ id: 'poll', kind: 'http', label: 'Poll', position: { x: 0, y: 0 }, params: { endpoint: 'api', path } });
    for (const path of ['../admin', 'https://elsewhere.example/x', '//elsewhere.example/x']) {
      const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, node(path)], edges: [edge('start', 'poll')] });
      expect(v.ok, path).toBe(false);
    }
  });
});

describe('calling another workflow (round 2)', () => {
  const call = (id: string, workflow: string, args: Record<string, string> = {}) => ({ id, kind: 'workflow', label: id, position: { x: 0, y: 0 }, params: { workflow, args } });

  it('a call takes a workflow name and templated arguments, checked like any template', () => {
    const v = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a'), call('c', 'child', { word: '{{ nodes.a.output }}', bad: '{{ inputs.nope }}' })], edges: [edge('start', 'a'), edge('a', 'c')] });
    expect(messages(v.problems)).toEqual(['c: "{{ inputs.nope }}" names an input this workflow does not declare.']);
    expect(validateWorkflow({ name: 'demo', description: 'x', nodes: [start, call('c', 'demo')], edges: [edge('start', 'c')] }).problems.map((p) => p.message))
      .toContain('A workflow cannot call itself.');
  });

  it('without knowing the child, its result counts as outside content; with it, as the child says', () => {
    const w = wf([start, call('c', 'child'), shell('use', 'echo {{ nodes.c.output }}')], [edge('start', 'c'), edge('c', 'use')]);
    expect(untrustedNodes(w).has('c')).toBe(true);
    expect(taintProblems(w)).toHaveLength(1);
    expect(untrustedNodes(w, { childOutputTrusted: () => true }).has('c')).toBe(false);
    expect(taintProblems(w, { childOutputTrusted: () => true })).toEqual([]);
  });

  it('an input a caller filled from outside is outside content inside the called workflow', () => {
    const child = wf([start, shell('run', 'echo {{ inputs.word }}'), { id: 's', kind: 'script', label: 's', position: { x: 0, y: 0 }, params: { language: 'python', code: 'x', files: { w: '{{ inputs.word }}' } } }],
      [edge('start', 'run'), edge('run', 's')]);
    expect(taintProblems(child)).toEqual([]);
    const tainted = taintProblems(child, { untrustedInputs: new Set(['word']) });
    expect(messages(tainted)).toEqual(['run: "{{ inputs.word }}" was filled from outside by the workflow that called this one; a script on this PC may only use trusted values.']);
    expect(untrustedNodes(child, { untrustedInputs: new Set(['word']) }).has('s')).toBe(true);
  });

  it('names the arguments of a call that carry outside content', async () => {
    const { untrustedArgs } = await import('../src/workflow.js');
    const w = wf([start, http('h'), shell('a'), call('c', 'child', { page: '{{ nodes.h.output }}', word: '{{ nodes.a.output }}' })], [edge('start', 'h'), edge('h', 'a'), edge('a', 'c')]);
    expect([...untrustedArgs(w, 'c')]).toEqual(['page']);
  });
});

describe('a template check leaves nothing behind (round 2, found while testing calls)', () => {
  it('validating one workflow with a template cannot blind the next validation to an untrusted reference', () => {
    // hasTemplates used .test() on the shared /g regex, leaving lastIndex past
    // the match; matchAll then started every later templateReferences there.
    const withTemplate = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, shell('a', 'echo {{ nodes.start.output }} and some padding text here')], edges: [edge('start', 'a')] });
    expect(withTemplate.ok).toBe(true);
    const leak = validateWorkflow({ name: 'demo', description: 'x', nodes: [start, http('h'), shell('run', 'echo {{ nodes.h.output }}')], edges: [edge('start', 'h'), edge('h', 'run')] });
    expect(leak.ok).toBe(false);
    expect(templateReferences('{{ inputs.a }}')).toEqual(['inputs.a']);
  });
});
