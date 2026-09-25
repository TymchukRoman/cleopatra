import { describe, it, expect, beforeEach } from 'vitest';
import { validateWorkflow, type Workflow } from '@cleo/shared';
import { Store } from '../src/store/store.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook } from '../src/mcp/endpoints.js';
import { GrantBook, payloadHash, WORKFLOW_STEP_TOOL } from '../src/workflows/grants.js';

let store: Store; let approvals: ApprovalBook; let endpoints: EndpointBook; let grants: GrantBook; let raised: string[];

const start = { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } };
function parse(nodes: unknown[], edges: unknown[]): { w: Workflow; statics: ReturnType<typeof validateWorkflow>['staticPayloads'] } {
  const v = validateWorkflow({ name: 'demo', description: 'x', nodes, edges });
  if (!v.ok) throw new Error(v.problems.map((p) => p.message).join(' '));
  return { w: v.workflow!, statics: v.staticPayloads };
}
const shell = (id: string, script: string, why?: string) =>
  ({ id, kind: 'shell', label: id, position: { x: 0, y: 0 }, params: { language: 'cmd', script, ...(why ? { why } : {}) } });
const http = (id: string, endpoint: string, body?: string) =>
  ({ id, kind: 'http', label: id, position: { x: 0, y: 0 }, params: { endpoint, ...(body !== undefined ? { body } : {}) } });

beforeEach(() => {
  store = Store.open(':memory:');
  approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  endpoints = new EndpointBook(store);
  endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'Hall lights' });
  endpoints.add({ name: 'status', url: 'https://hub.local/status', method: 'GET', description: 'Status' });
  raised = [];
  grants = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\\ws', onApprovalRaised: (id) => { raised.push(id); } });
});

describe('what needs a grant', () => {
  it('a tier-3 script and a write endpoint; not an echo, not a GET', () => {
    const { w, statics } = parse(
      [start, shell('install', 'npm install left-pad'), shell('fine', 'echo hi'), http('on', 'lights', '{"on":true}'), http('read', 'status')],
      [{ from: 'start', port: 'out', to: 'install' }, { from: 'install', port: 'out', to: 'fine' }, { from: 'fine', port: 'out', to: 'on' }, { from: 'on', port: 'out', to: 'read' }],
    );
    const needs = grants.needs(w, statics);
    expect(needs.map((n) => n.node)).toEqual(['install', 'on']);
    expect(needs[0]!.hash).toBe(payloadHash('shell', 'npm install left-pad'));
    // The grant keeps the hash; the card does not show it (row 319).
    expect(needs[0]!.payload).not.toHaveProperty('hash');
    expect(needs[1]!.payload).toMatchObject({ method: 'POST', url: 'https://hub.local/on', body: '{"on":true}' });
  });
});

describe('reconciling', () => {
  it('raises one approval per need with the exact text, and records a pending grant', () => {
    const { w, statics } = parse([start, shell('install', 'npm install left-pad', 'It needs the package.')], [{ from: 'start', port: 'out', to: 'install' }]);
    const out = grants.reconcile(w, grants.needs(w, statics));
    expect(out.length).toBe(1);
    expect(out[0]!.tool).toBe(WORKFLOW_STEP_TOOL);
    expect(out[0]!.payload).toMatchObject({ workflow: 'demo', node: 'install', script: 'npm install left-pad' });
    expect(out[0]!.rationale).toBe('It needs the package.');
    expect(raised).toEqual([out[0]!.id]);
    expect(store.workflows.grant('demo', 'install')?.status).toBe('pending');
  });

  it('raises nothing the second time for the same text', () => {
    const { w, statics } = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    grants.reconcile(w, grants.needs(w, statics));
    expect(grants.reconcile(w, grants.needs(w, statics))).toEqual([]);
  });

  it('a changed script drops the old grant and asks again', () => {
    const one = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const first = grants.reconcile(one.w, grants.needs(one.w, one.statics))[0]!;
    approvals.approve(first.id);
    grants.decided(approvals.get(first.id)!);
    expect(grants.granted('demo', 'install', payloadHash('shell', 'npm install left-pad'))).toBe(first.id);

    const two = parse([start, shell('install', 'npm install right-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const second = grants.reconcile(two.w, grants.needs(two.w, two.statics));
    expect(second.length).toBe(1);
    expect(grants.granted('demo', 'install', payloadHash('shell', 'npm install left-pad'))).toBeNull();
    expect(store.workflows.grant('demo', 'install')?.status).toBe('pending');
  });

  it('a node that stops needing a grant loses its row', () => {
    const one = parse([start, shell('s', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 's' }]);
    grants.reconcile(one.w, grants.needs(one.w, one.statics));
    const two = parse([start, shell('s', 'echo hi')], [{ from: 'start', port: 'out', to: 's' }]);
    grants.reconcile(two.w, grants.needs(two.w, two.statics));
    expect(store.workflows.grant('demo', 's')).toBeNull();
  });
});

describe('decisions', () => {
  it('approve grants, deny refuses, and a foreign approval is not ours', () => {
    const { w, statics } = parse([start, shell('a', 'npm install a'), shell('b', 'npm install b')],
      [{ from: 'start', port: 'out', to: 'a' }, { from: 'a', port: 'out', to: 'b' }]);
    const [pa, pb] = grants.reconcile(w, grants.needs(w, statics));
    expect(grants.decided(approvals.approve(pa!.id))).toBe(true);
    expect(grants.decided(approvals.deny(pb!.id, 'no'))).toBe(true);
    expect(grants.stateFor('demo')).toEqual({ pending: [], refused: ['b'] });
    expect(grants.granted('demo', 'a', payloadHash('shell', 'npm install a'))).toBe(pa!.id);
    expect(grants.granted('demo', 'a', payloadHash('shell', 'npm install a '))).toBeNull();

    const other = approvals.request({ taskId: 't', claudeSessionId: null, tool: 'host_exec', payload: { command: 'x' }, rationale: 'r' });
    expect(grants.decided(approvals.approve(other.id))).toBe(false);
  });
});

describe('a replaced question is withdrawn (review minors)', () => {
  it('saving different text denies the old pending approval, so it cannot be decided by mistake', () => {
    const first = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const [old] = grants.reconcile(first.w, grants.needs(first.w, first.statics));
    const second = parse([start, shell('install', 'npm install right-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const [fresh] = grants.reconcile(second.w, grants.needs(second.w, second.statics));
    expect(approvals.get(old!.id)).toMatchObject({ status: 'denied', denialReason: 'Replaced: the workflow was saved with different text for this step.' });
    expect(approvals.get(fresh!.id)?.status).toBe('pending');
  });

  it('a step whose approval was already decided is left alone', () => {
    const first = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const [old] = grants.reconcile(first.w, grants.needs(first.w, first.statics));
    grants.decided(approvals.approve(old!.id));
    const second = parse([start, shell('install', 'echo fine')], [{ from: 'start', port: 'out', to: 'install' }]);
    grants.reconcile(second.w, grants.needs(second.w, second.statics));
    expect(approvals.get(old!.id)?.status).toBe('approved');
  });
});

describe('a withdrawn question leaves no live buttons (gateway audit B5)', () => {
  it('says so to whoever delivered the card, with the denied approval', () => {
    const withdrawn: string[] = [];
    const book = new GrantBook({ store: store.workflows, approvals, endpoints, workspace: 'C:\ws', onApprovalRaised: () => {}, onWithdrawn: (a) => { withdrawn.push(`${a.id}:${a.status}`); } });
    const first = parse([start, shell('install', 'npm install left-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    const [old] = book.reconcile(first.w, book.needs(first.w, first.statics));
    const second = parse([start, shell('install', 'npm install right-pad')], [{ from: 'start', port: 'out', to: 'install' }]);
    book.reconcile(second.w, book.needs(second.w, second.statics));
    expect(withdrawn).toEqual([`${old!.id}:denied`]);
  });
});
