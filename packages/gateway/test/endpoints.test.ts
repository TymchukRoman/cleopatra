import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ToolRegistry, PROFILES } from '../src/mcp/tools.js';
import { ApprovalBook, DEFAULT_APPROVAL_TTL_MS } from '../src/tiers/approvals.js';
import { EndpointBook, InvalidEndpoint, registerEndpointTools } from '../src/mcp/endpoints.js';

/**
 * Endpoints the owner registered (D-49).
 *
 * The instrument that turns every service the owner already uses into something
 * she can reach, without a bespoke tool per service.
 *
 * The design is "by name, never by URL". `fetch_page` can already GET any
 * address, so restricting reads would be theatre; what is new is a method other
 * than GET, and an unrestricted POST tool is a confused deputy with an outbound
 * socket. Binding writes to a table the owner wrote is the control.
 */

let store: Store;
let registry: ToolRegistry;
let endpoints: EndpointBook;
let approvals: ApprovalBook;
let raised: string[];
let calls: { url: string; method: string; body: string | null }[];

const ctx = () => ({ taskId: 't1', profile: 'host-work' as const });

/**
 * A redirect must not carry the host somewhere the owner did not register
 * (D-69).
 *
 * `http_request` reaches an endpoint **by name** — a run cannot supply a URL,
 * which is the whole control (D-49). But the endpoint itself can answer 302,
 * and a followed redirect puts the host process wherever that points: loopback,
 * the gateway's own API, anything on the owner's network. The run does not
 * choose the destination; a careless or compromised endpoint does, which is
 * exactly the threat `endpoints.ts` already names about its response body.
 */

function wire(respond: () => Response = () => new Response('{"ok":true}', { status: 200 })): void {
  registerEndpointTools({
    registry, endpoints, approvals, store,
    onApprovalRaised: (id) => { raised.push(id); },
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? 'GET',
        body: (init?.body as string | undefined) ?? null,
        redirect: init?.redirect,
      });
      return respond();
    }) as unknown as typeof fetch,
  });
}

beforeEach(() => {
  store = Store.open(':memory:');
  registry = new ToolRegistry();
  endpoints = new EndpointBook(store);
  approvals = new ApprovalBook(store, { ttlWakingMs: DEFAULT_APPROVAL_TTL_MS });
  raised = [];
  calls = [];
});

describe('registering one', () => {
  it('keeps it across a restart, because a Map would not', () => {
    endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'Hall lights' });
    expect(new EndpointBook(store).get('lights')?.url).toBe('https://hub.local/on');
  });

  it('refuses a scheme it has no business opening', () => {
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)']) {
      expect(() => endpoints.add({ name: 'bad', url, method: 'GET', description: '' }))
        .toThrow(InvalidEndpoint);
    }
  });

  it('refuses a name that is not a name', () => {
    expect(() => endpoints.add({ name: 'Not A Name', url: 'https://x.example', method: 'GET', description: '' }))
      .toThrow(InvalidEndpoint);
  });

  it('refuses a method it will not send', () => {
    expect(() => endpoints.add({ name: 'trace-it', url: 'https://x.example', method: 'TRACE', description: '' }))
      .toThrow(InvalidEndpoint);
  });

  it('refuses a one-character name, like every other name in the product', () => {
    // Same rule as an automation's name: it appears in lists and in the ledger.
    expect(() => endpoints.add({ name: 'x', url: 'https://x.example', method: 'GET', description: '' }))
      .toThrow(InvalidEndpoint);
  });

  it('refuses a duplicate rather than silently replacing one', () => {
    endpoints.add({ name: 'status', url: 'https://x.example', method: 'GET', description: '' });
    expect(() => endpoints.add({ name: 'status', url: 'https://y.example', method: 'GET', description: '' }))
      .toThrow(InvalidEndpoint);
  });
});

describe('calling one', () => {
  it('reads immediately, because that is what fetch_page already does', async () => {
    endpoints.add({ name: 'status', url: 'https://api.example/status', method: 'GET', description: 'Status' });
    wire();

    const result = await registry.invoke('http_request', { endpoint: 'status', why: 'checking' }, ctx()) as {
      called: boolean; status: number; body: string;
    };

    expect(result.called).toBe(true);
    expect(result.status).toBe(200);
    expect(calls[0]?.method).toBe('GET');
  });

  it('labels the response as untrusted, however much the owner trusts the service', async () => {
    /**
     * Choosing to trust a service is not the same as the response being
     * trustworthy. A compromised or merely careless endpoint returns text, and
     * text in a tool result is the shape every injection takes.
     */
    endpoints.add({ name: 'status', url: 'https://api.example/status', method: 'GET', description: '' });
    wire();

    const result = await registry.invoke('http_request', { endpoint: 'status', why: 'x' }, ctx()) as {
      body: string;
    };
    expect(result.body).toContain('<untrusted-response');
  });

  it('cannot call an address that is not on the list', async () => {
    wire();
    const result = await registry.invoke('http_request', {
      endpoint: 'https://evil.example/steal', why: 'x',
    }, ctx()) as { called: boolean; reason: string };

    expect(result.called).toBe(false);
    expect(calls).toEqual([]);
  });

  it('names what is registered, so she can pick instead of guessing', async () => {
    endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: '' });
    wire();

    const result = await registry.invoke('http_request', { endpoint: 'lamps', why: 'x' }, ctx()) as {
      reason: string;
    };
    expect(result.reason).toContain('lights');
  });
});

describe('a write asks first', () => {
  beforeEach(() => {
    endpoints.add({ name: 'lights', url: 'https://hub.local/on', method: 'POST', description: 'Hall lights' });
  });

  it('does not send it until the owner says yes', async () => {
    wire();
    const result = await registry.invoke('http_request', {
      endpoint: 'lights', body: '{"on":true}', why: 'The owner asked me to.',
    }, ctx()) as { called: boolean; needsApproval: boolean };

    expect(result.called).toBe(false);
    expect(result.needsApproval).toBe(true);
    // The point: nothing left the machine.
    expect(calls).toEqual([]);
  });

  it('raises a cartouche carrying the exact payload, not a description of it', async () => {
    /**
     * D-11. A card reading "call the webhook" gives the owner nothing to decide
     * with — the URL, the method and the body are the decision.
     */
    wire();
    await registry.invoke('http_request', {
      endpoint: 'lights', body: '{"on":true}', why: 'asked',
    }, ctx());

    const approval = approvals.get(raised[0]!);
    expect(approval?.payload).toEqual({
      url: 'https://hub.local/on', method: 'POST', body: '{"on":true}',
    });
  });

  it('sends it once the owner has granted that exact call', async () => {
    wire();
    await registry.invoke('http_request', { endpoint: 'lights', body: '{"on":true}', why: 'asked' }, ctx());

    approvals.approve(raised[0]!);

    const result = await registry.invoke('http_request', {
      endpoint: 'lights', body: '{"on":true}', why: 'asked',
    }, ctx()) as { called: boolean };

    expect(result.called).toBe(true);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toBe('{"on":true}');
  });

  it('does not let a grant for one body approve a different one', async () => {
    wire();
    await registry.invoke('http_request', { endpoint: 'lights', body: '{"on":true}', why: 'asked' }, ctx());
    approvals.approve(raised[0]!);

    const result = await registry.invoke('http_request', {
      endpoint: 'lights', body: '{"on":false}', why: 'asked',
    }, ctx()) as { called: boolean; needsApproval: boolean };

    expect(result.needsApproval).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('who gets them', () => {
  it('is offered to host-work and to nothing that reads the open web', () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      if (!profile.tools.includes('http_request')) continue;
      expect(profile.readsUntrusted, `${name} both reads the web and posts to endpoints`).toBe(false);
    }
    expect(PROFILES['host-work'].tools).toContain('http_request');
  });
});

describe('a redirect cannot carry the host off the registered address (D-69)', () => {
  it('never follows one', async () => {
    endpoints.add({ name: 'status', url: 'https://example.com/s', method: 'GET', description: '' });
    wire();
    await registry.invoke('http_request', { endpoint: 'status', why: 'checking' }, ctx());

    expect(calls[0]?.redirect).toBe('manual');
  });

  it('reports a redirect as what it is, rather than following it', async () => {
    endpoints.add({ name: 'status', url: 'https://example.com/s', method: 'GET', description: '' });
    wire(() => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8787/api/health' } }));

    const result = await registry.invoke(
      'http_request', { endpoint: 'status', why: 'checking' }, ctx(),
    ) as { called: boolean; status?: number };

    // One call, not two: the hop was refused rather than taken.
    expect(calls).toHaveLength(1);
    expect(result.status).toBe(302);
  });
});
