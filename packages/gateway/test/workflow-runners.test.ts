import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateWorkflow, type Workflow, type WorkflowRun, type Node } from '@cleo/shared';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { GrantBook, payloadHash } from '../src/workflows/grants.js';
import {
  shellRunner, scriptRunner, promptRunner, httpRunner, notifyRunner, artifactRunner, scriptFile,
} from '../src/workflows/runners.js';
import type { StepContext } from '../src/workflows/engine.js';
import type { HostExecRequest, HostExecOutcome } from '../src/tiers/host-exec.js';

let store: Store; let approvals: ApprovalBook; let endpoints: EndpointBook; let grants: GrantBook;
let workspace: string; let runDir: string; let raised: string[]; let execs: HostExecRequest[];

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
function workflow(node: unknown, inputs: unknown[] = []): { w: Workflow; node: Node } {
  const v = validateWorkflow({ name: 'demo', description: 'x', inputs, nodes: [start, node], edges: [{ from: 'start', port: 'out', to: (node as { id: string }).id }] });
  if (!v.ok) throw new Error(v.problems.map((p) => p.message).join(' '));
  return { w: v.workflow!, node: v.workflow!.nodes[1]! };
}
function ctx(w: Workflow, node: Node, args: Record<string, string> = {}, extra: Partial<StepContext> = {}): StepContext {
  const run: WorkflowRun = { id: 'run1', name: 'demo', version: 1, trigger: 'ui', args, status: 'running', nodes: {}, error: null, awaitingNode: null, awaitingApprovalId: null, pausedMs: 0, startedAt: 't', endedAt: null };
  const render = (t: string): string => t.replace(/\{\{\s*inputs\.(\w+)\s*\}\}/g, (_m, k: string) => args[k] ?? '');
  return { run, workflow: w, node, render, result: () => undefined, runDir, signal: new AbortController().signal, report: () => {}, inRepeatBody: false, approvedBy: null, ...extra };
}
const hostExec = (respond: (req: HostExecRequest) => HostExecOutcome = () => ({ kind: 'ran', tier: 1, stdout: 'out', stderr: '', exitCode: 0 })) =>
  ({ run: async (req: HostExecRequest) => { execs.push(req); return respond(req); } });

beforeEach(() => {
  store = Store.open(':memory:');
  approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  endpoints = new EndpointBook(store);
  endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'x' });
  endpoints.add({ name: 'status', url: 'https://hub.local/status', method: 'GET', description: 'x' });
  workspace = mkdtempSync(join(tmpdir(), 'wf-ws-'));
  runDir = mkdtempSync(join(tmpdir(), 'wf-run-'));
  raised = []; execs = [];
  grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace, onApprovalRaised: (id) => { raised.push(id); } });
});

describe('shell', () => {
  const deps = (h = hostExec()) => ({ hostExec: h, workspace, grants, approvals, store, onApprovalRaised: (id: string) => { raised.push(id); } });

  it('writes the rendered script to the run directory and launches it hidden through HostExec', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'powershell', script: 'Write-Output {{ inputs.word }}' } }, [{ kind: 'text', name: 'word', label: 'W' }]);
    const out = await shellRunner(deps()).run(ctx(w, node, { word: 'hi' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'out', exitCode: 0 });
    const file = join(runDir, 's.ps1');
    expect(readFileSync(file, 'utf8')).toBe(scriptFile('powershell', 'Write-Output hi'));
    expect(execs[0]!.command).toBe(`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${file}"`);
    expect(execs[0]!.cwd).toBe(workspace);
    expect(execs[0]!.timeoutMs).toBe(60_000);
    expect(execs[0]!.approvedBy).toBeUndefined();
    // The quotes must reach cmd.exe as written (D-149; the e2e run found them escaped).
    expect(execs[0]!.verbatim).toBe(true);
  });

  it('a cmd script is launched with call, so a path with a space survives cmd.exe', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } });
    await shellRunner(deps()).run(ctx(w, node));
    expect(execs[0]!.command).toBe(`call "${join(runDir, 's.cmd')}"`);
    expect(execs[0]!.verbatim).toBe(true);
  });

  it('a rendered script is classified, not the template (Review Focus 1)', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'type {{ inputs.path }}' } }, [{ kind: 'text', name: 'path', label: 'P' }]);
    const out = await shellRunner(deps()).run(ctx(w, node, { path: 'C:\\Users\\me\\.ssh\\id_rsa' }));
    expect(out.kind).toBe('awaiting-approval');
    const approval = approvals.get((out as { approvalId: string }).approvalId)!;
    expect(approval.tool).toBe('workflow_step');
    expect(approval.payload).toMatchObject({ node: 's', script: 'type C:\\Users\\me\\.ssh\\id_rsa' });
    // Row 319: the card shows every payload field, and a hash is not something
    // a person can check. The exact payload is compared instead.
    expect(approval.payload).not.toHaveProperty('hash');
    expect(execs).toEqual([]);
  });

  it('runs a tier-3 script on a standing grant and passes the approval to HostExec', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install left-pad' } });
    const [ap] = grants.reconcile(w, grants.needs(w, [{ node: 's', kind: 'shell', text: 'npm install left-pad' }]));
    grants.decided(approvals.approve(ap!.id));
    const out = await shellRunner(deps()).run(ctx(w, node));
    expect(out.kind).toBe('ran');
    expect(execs[0]!.approvedBy).toBe(ap!.id);
  });

  it('honours a run-time approval only for the same hash', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install {{ inputs.p }}' } }, [{ kind: 'text', name: 'p', label: 'P' }]);
    const first = await shellRunner(deps()).run(ctx(w, node, { p: 'a' }));
    const id = (first as { approvalId: string }).approvalId;
    approvals.approve(id);
    const resumed = await shellRunner(deps()).run(ctx(w, node, { p: 'a' }, { approvedBy: id }));
    expect(resumed.kind).toBe('ran');
    const different = await shellRunner(deps()).run(ctx(w, node, { p: 'b' }, { approvedBy: id }));
    expect(different.kind).toBe('awaiting-approval');
  });

  it('honours an approval raised before the hash left the payload, for the same script only', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install {{ inputs.p }}' } }, [{ kind: 'text', name: 'p', label: 'P' }]);
    const old = approvals.request({
      taskId: 'workflow-run:old', claudeSessionId: null, tool: 'workflow_step', rationale: 'r',
      payload: { workflow: w.name, node: 's', kind: 'shell', language: 'cmd', script: 'npm install a', hash: payloadHash('shell', 'npm install a') },
    });
    approvals.approve(old.id);
    expect((await shellRunner(deps()).run(ctx(w, node, { p: 'a' }, { approvedBy: old.id }))).kind).toBe('ran');
    expect((await shellRunner(deps()).run(ctx(w, node, { p: 'b' }, { approvedBy: old.id }))).kind).toBe('awaiting-approval');
  });

  it('inside a repeat body it blocks instead of parking', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'npm install x' } });
    const out = await shellRunner(deps()).run(ctx(w, node, {}, { inRepeatBody: true }));
    expect(out.kind).toBe('blocked');
  });

  it('reports a non-zero exit as a failure with stderr, and a timeout as a sentence', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'exit 2' } });
    const bad = await shellRunner(deps(hostExec(() => ({ kind: 'ran', tier: 2, stdout: '', stderr: 'nope', exitCode: 2 })))).run(ctx(w, node));
    expect(bad).toMatchObject({ kind: 'ran', ok: false, exitCode: 2, error: 'nope' });
    const timed = await shellRunner(deps(hostExec(() => ({ kind: 'failed', reason: 'Timed out after 60000ms.' })))).run(ctx(w, node));
    expect(timed).toMatchObject({ kind: 'ran', ok: false, error: 'Timed out after 60000ms.' });
  });

  it('records the script text in the ledger before it runs', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } });
    await shellRunner(deps()).run(ctx(w, node));
    const entry = store.readAudit(10).find((a) => a.action === 'workflow.shell');
    expect(entry?.detail).toMatchObject({ node: 's', tier: 1, script: 'echo hi' });
  });
});

describe('script and tool', () => {
  it('hands rendered files to the executor and returns its text', async () => {
    const { w, node } = workflow({ id: 'c', kind: 'script', label: 'c', position: { x: 0, y: 0 }, params: { language: 'python', code: 'print(1)', files: { samples: '{{ inputs.s }}' } } }, [{ kind: 'text', name: 's', label: 'S' }]);
    const seen: unknown[] = [];
    const runner = scriptRunner({ executor: () => ({ run: async (spec: unknown, input: unknown) => { seen.push(spec, input); return { ok: true, text: '42', runId: 'x', durationMs: 1 }; } }) });
    const out = await runner.run(ctx(w, node, { s: '1\n2' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: '42' });
    expect(seen[0]).toMatchObject({ name: 'wf_script', language: 'python', produces: 'text', inputs: [{ kind: 'text', name: 'samples' }] });
    expect(seen[1]).toMatchObject({ values: { samples: '1\n2' } });
  });

  it('a sandbox that is not there is a failed node with a sentence, not a crash', async () => {
    const { w, node } = workflow({ id: 'c', kind: 'script', label: 'c', position: { x: 0, y: 0 }, params: { language: 'node', code: 'x' } });
    const runner = scriptRunner({ executor: () => ({ run: async () => ({ ok: false, error: 'Docker is not running, so there is nowhere safe to run this.', runId: 'x', durationMs: 1 }) }) });
    expect(await runner.run(ctx(w, node))).toMatchObject({ kind: 'ran', ok: false, error: 'Docker is not running, so there is nowhere safe to run this.' });
  });
});

describe('prompt', () => {
  it('maps the profile explicitly and blocks when the turn wanted an approval', async () => {
    const turns: unknown[] = [];
    const agent = { turn: async (req: unknown) => { turns.push(req); return { ok: true, text: 'answer', awaitingApproval: false }; }, stop: () => true };
    const { w, node } = workflow({ id: 'p', kind: 'prompt', label: 'p', position: { x: 0, y: 0 }, params: { profile: 'web', prompt: 'read {{ inputs.u }}', tools: ['fetch_page'], effort: 'low' } }, [{ kind: 'text', name: 'u', label: 'U' }]);
    const out = await promptRunner({ agent: agent as never }).run(ctx(w, node, { u: 'x' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'answer' });
    expect(turns[0]).toMatchObject({ profile: 'web-research', jobProfile: 'workflow', background: true, prompt: 'read x', options: { tools: ['mcp__cleo__fetch_page'], effort: 'low' } });

    const blocked = { turn: async () => ({ ok: false, text: '', awaitingApproval: true, error: 'needs approval' }), stop: () => true };
    const out2 = await promptRunner({ agent: blocked as never }).run(ctx(w, node, { u: 'x' }));
    expect(out2).toMatchObject({ kind: 'blocked' });
    expect((out2 as { reason: string }).reason).toContain('approval');
  });
});

describe('http', () => {
  const deps = (respond: () => Response) => ({ endpoints, grants, approvals, store, onApprovalRaised: (id: string) => { raised.push(id); }, fetchImpl: (async () => respond()) as unknown as typeof fetch });

  it('GETs without asking and returns the body', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status' } });
    const out = await httpRunner(deps(() => new Response('{"on":true}', { status: 200 }))).run(ctx(w, node));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: '{"on":true}' });
  });

  it('a POST with a template asks at run time with the rendered body', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'lights', body: '{"level":"{{ inputs.l }}"}' } }, [{ kind: 'text', name: 'l', label: 'L' }]);
    const out = await httpRunner(deps(() => new Response('ok'))).run(ctx(w, node, { l: '5' }));
    expect(out.kind).toBe('awaiting-approval');
    expect(approvals.get((out as { approvalId: string }).approvalId)!.payload).toMatchObject({ method: 'POST', url: 'https://hub.local/on', body: '{"level":"5"}' });
  });

  it('saves a file when asked, and an unknown endpoint fails the node', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status', saveAs: 'file' } });
    const out = await httpRunner(deps(() => new Response(Buffer.from([1, 2, 3])))).run(ctx(w, node));
    expect(out.kind).toBe('ran');
    expect(existsSync((out as { file: string }).file)).toBe(true);
    const { w: w2, node: n2 } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status' } });
    const gone = await httpRunner({ ...deps(() => new Response('x')), endpoints: new EndpointBook(Store.open(':memory:')) }).run(ctx(w2, n2));
    expect(gone).toMatchObject({ kind: 'ran', ok: false });
  });
});

describe('notify and artifact', () => {
  it('notify sends the rendered text as a workflow message to the chosen channel', async () => {
    const sent: unknown[] = [];
    const notifier = { notify: async (card: unknown, kind: string, only: unknown) => { sent.push([card, kind, only]); return []; } };
    const { w, node } = workflow({ id: 'n', kind: 'notify', label: 'n', position: { x: 0, y: 0 }, params: { text: 'hi {{ inputs.x }}', channel: 'telegram' } }, [{ kind: 'text', name: 'x', label: 'X' }]);
    const out = await notifyRunner({ notifier: notifier as never }).run(ctx(w, node, { x: 'there' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'hi there' });
    expect(sent[0]).toEqual([{ text: 'hi there' }, 'workflow', 'telegram']);
  });

  it('artifact writes inside workflows/<name>/ with a sanitised path, or copies a file', async () => {
    const { w, node } = workflow({ id: 'a', kind: 'artifact', label: 'a', position: { x: 0, y: 0 }, params: { path: 'report {{ inputs.when }}.md', content: '# hi' } }, [{ kind: 'text', name: 'when', label: 'W' }]);
    const out = await artifactRunner({ workspace }).run(ctx(w, node, { when: '2026-09-25T10:00:00Z' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true, output: 'workflows/demo/report 2026-09-25T10-00-00Z.md' });
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'report 2026-09-25T10-00-00Z.md'), 'utf8')).toBe('# hi');

    const src = join(runDir, 'pic.bin'); writeFileSync(src, 'bytes');
    const { w: w2, node: n2 } = workflow({ id: 'k', kind: 'artifact', label: 'k', position: { x: 0, y: 0 }, params: { path: 'pic.png', from: 'start' } });
    const copied = await artifactRunner({ workspace }).run(ctx(w2, n2, {}, { result: () => ({ ok: true, skipped: false, output: '', number: null, exitCode: null, file: src, untrusted: true, port: 'out', error: null, startedAt: 't', endedAt: 't' }) }));
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'pic.png'), 'utf8')).toBe('bytes');
    expect(copied).toMatchObject({ kind: 'ran', ok: true });

    const { w: w3, node: n3 } = workflow({ id: 'e', kind: 'artifact', label: 'e', position: { x: 0, y: 0 }, params: { path: '..\\..\\escape.md', content: 'x' } });
    const escaped = await artifactRunner({ workspace }).run(ctx(w3, n3));
    // Separators become "-", leading dots are stripped, inner dots stay (".md" must survive).
    expect(readFileSync(join(workspace, 'workflows', 'demo', '-..-escape.md'), 'utf8')).toBe('x');
    expect(escaped.kind).toBe('ran');
  });
});

describe('stop reaches the child (final review, Important 2)', () => {
  const plain = () => ({ hostExec: hostExec(), workspace, grants, approvals, store, onApprovalRaised: () => {} });

  it('shell hands the run signal to HostExec', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo hi' } });
    const signal = new AbortController().signal;
    await shellRunner(plain()).run(ctx(w, node, {}, { signal }));
    expect(execs[0]!.signal).toBe(signal);
  });

  it('script hands the run signal to the executor', async () => {
    const { w, node } = workflow({ id: 'c', kind: 'script', label: 'c', position: { x: 0, y: 0 }, params: { language: 'node', code: 'x' } });
    const seen: unknown[] = [];
    const signal = new AbortController().signal;
    const runner = scriptRunner({ executor: () => ({ run: async (_spec: unknown, input: unknown) => { seen.push(input); return { ok: true, text: '', runId: 'x', durationMs: 1 }; } }) });
    await runner.run(ctx(w, node, {}, { signal }));
    expect((seen[0] as { signal?: AbortSignal }).signal).toBe(signal);
  });
});

describe('script files Windows reads correctly (review minors)', () => {
  const plain = () => ({ hostExec: hostExec(), workspace, grants, approvals, store, onApprovalRaised: () => {} });

  it('a PowerShell file carries a BOM and asks for UTF-8 output, so non-ASCII survives both ways', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'powershell', script: 'Write-Output "41 C"' } });
    await shellRunner(plain()).run(ctx(w, node));
    const text = readFileSync(join(runDir, 's.ps1'), 'utf8');
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain('[Console]::OutputEncoding');
    expect(text.endsWith('Write-Output "41 C"')).toBe(true);
  });

  it('a cmd file has CRLF line ends and switches to UTF-8 before the script', async () => {
    const { w, node } = workflow({ id: 's', kind: 'shell', label: 's', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo one\n:label\necho two' } });
    await shellRunner(plain()).run(ctx(w, node));
    const text = readFileSync(join(runDir, 's.cmd'), 'utf8');
    expect(text).toBe('@echo off\r\nchcp 65001 >nul\r\necho one\r\n:label\r\necho two');
  });
});

describe('http reads a bounded body (review minors)', () => {
  const deps = (body: string, opts: { maxFileBytes?: number } = {}) => ({
    endpoints, grants, approvals, store, onApprovalRaised: () => {}, ...opts,
    fetchImpl: (async () => new Response(body, { status: 200 })) as typeof fetch,
  });

  it('a text answer past the output ceiling is read only that far and fails the node', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status' } });
    const out = await httpRunner(deps('x'.repeat(300_000))).run(ctx(w, node));
    expect(out).toMatchObject({ kind: 'ran', ok: false, error: 'It answered with more than 200 KB, which is more than a result should be.' });
  });

  it('a file answer past its cap is refused rather than buffered', async () => {
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status', saveAs: 'file' } });
    const out = await httpRunner(deps('y'.repeat(5_000), { maxFileBytes: 1_000 })).run(ctx(w, node));
    expect(out).toMatchObject({ kind: 'ran', ok: false, error: 'The file it answered with is larger than 1 KB.' });
    expect(existsSync(join(runDir, 'h.bin'))).toBe(false);
  });
});

describe.runIf(process.platform === 'win32')('non-ASCII through a real shell (review minors)', () => {
  it('a degree sign written by PowerShell and by cmd comes back as a degree sign', async () => {
    const { HostExec } = await import('../src/tiers/host-exec.js');
    const real = { hostExec: new HostExec(store), workspace, grants, approvals, store, onApprovalRaised: () => {} };
    const ps = workflow({ id: 'p', kind: 'shell', label: 'p', position: { x: 0, y: 0 }, params: { language: 'powershell', script: "Write-Output 'It is 41°C'" } });
    expect(await shellRunner(real).run(ctx(ps.w, ps.node))).toMatchObject({ kind: 'ran', ok: true, output: expect.stringContaining('41°C') });
    const cmd = workflow({ id: 'c', kind: 'shell', label: 'c', position: { x: 0, y: 0 }, params: { language: 'cmd', script: 'echo It is 41°C' } });
    expect(await shellRunner(real).run(ctx(cmd.w, cmd.node))).toMatchObject({ kind: 'ran', ok: true, output: expect.stringContaining('41°C') });
  }, 30_000);
});

describe('http path and query (round 2)', () => {
  const seen: string[] = [];
  const deps = () => ({
    endpoints, grants, approvals, store, onApprovalRaised: (id: string) => { raised.push(id); },
    fetchImpl: (async (url: string | URL) => { seen.push(String(url)); return new Response('ok', { status: 200 }); }) as unknown as typeof fetch,
  });

  it('continues the endpoint address, and a value cannot add a slash of its own', async () => {
    seen.length = 0;
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'status', path: 'history/{{ inputs.id }}', query: { page: '{{ inputs.page }}' } } },
      [{ kind: 'text', name: 'id', label: 'Id' }, { kind: 'text', name: 'page', label: 'Page' }]);
    const out = await httpRunner(deps()).run(ctx(w, node, { id: '../../admin', page: '2 & 3' }));
    expect(out).toMatchObject({ kind: 'ran', ok: true });
    expect(seen[0]).toBe('https://hub.local/status/history/..%2F..%2Fadmin?page=2+%26+3');
  });

  it('a fixed path on a write endpoint is approved on save for the whole address, and runs on that grant', async () => {
    seen.length = 0;
    const { w, node } = workflow({ id: 'h', kind: 'http', label: 'h', position: { x: 0, y: 0 }, params: { endpoint: 'lights', path: 'hall', query: { level: '80' }, body: '{}' } });
    const v = validateWorkflow(w);
    const [need] = grants.needs(w, v.staticPayloads);
    expect(need?.payload).toMatchObject({ url: 'https://hub.local/on/hall?level=80' });
    grants.decided(approvals.approve(grants.reconcile(w, [need!])[0]!.id));
    const out = await httpRunner(deps()).run(ctx(w, node));
    expect(out).toMatchObject({ kind: 'ran', ok: true });
    expect(seen[0]).toBe('https://hub.local/on/hall?level=80');
  });
});

describe('saving to the Library, run after run (owner report, round 3)', () => {
  // "A node that takes the result of the earlier steps and writes it to a
  // file shown in the Library": each run replaces it, adds to it, or keeps
  // a new one.
  const at = new Date(2026, 8, 26, 8, 0);
  const save = (mode: string, content: string) => workflow({ id: 's', kind: 'artifact', label: 's', position: { x: 0, y: 0 }, params: { path: 'songs.md', content, mode } });

  it('appends each run to the same file, a line at a time', async () => {
    for (const text of ['first', 'second']) {
      const { w, node } = save('append', text);
      expect(await artifactRunner({ workspace, now: () => at }).run(ctx(w, node))).toMatchObject({ kind: 'ran', ok: true, output: 'workflows/demo/songs.md' });
    }
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'songs.md'), 'utf8')).toBe('first\nsecond\n');
  });

  it('keeps a new file each run, named for the day and the time, never over another', async () => {
    const { w, node } = save('new', 'one');
    expect(await artifactRunner({ workspace, now: () => at }).run(ctx(w, node))).toMatchObject({ output: 'workflows/demo/songs-2026-09-26-0800.md' });
    expect(await artifactRunner({ workspace, now: () => at }).run(ctx(w, node))).toMatchObject({ output: 'workflows/demo/songs-2026-09-26-0800-2.md' });
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'songs-2026-09-26-0800.md'), 'utf8')).toBe('one');
  });

  it('replaces the file when nothing else is said, as it always did', async () => {
    const { w, node } = workflow({ id: 's', kind: 'artifact', label: 's', position: { x: 0, y: 0 }, params: { path: 'songs.md', content: 'new' } });
    expect(node.kind === 'artifact' && node.params.mode).toBe('replace');
    mkdirSync(join(workspace, 'workflows', 'demo'), { recursive: true });
    writeFileSync(join(workspace, 'workflows', 'demo', 'songs.md'), 'old');
    await artifactRunner({ workspace }).run(ctx(w, node));
    expect(readFileSync(join(workspace, 'workflows', 'demo', 'songs.md'), 'utf8')).toBe('new');
  });
});
