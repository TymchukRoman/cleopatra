import { z } from 'zod';

import type { Store } from '../store/store.js';
import type { ToolRegistry } from './tools.js';
import type { ApprovalBook } from '../tiers/approvals.js';

/**
 * Endpoints the owner registered, callable by name (D-49).
 *
 * The instrument that turns every service the owner already uses into something
 * Cleopatra can reach — a webhook, a home-automation bridge, a status API, an
 * "add to my list" endpoint — without a bespoke tool per service and without a
 * dependency per vendor.
 *
 * ## Registered by name, called by name
 *
 * The tool takes an endpoint *name*, never a URL. That is the whole security
 * design. `fetch_page` can already GET any address, so restricting reads would
 * be theatre; what is new here is a **method other than GET**, and an
 * unrestricted POST tool is a confused deputy with an outbound socket. Binding
 * calls to a table the owner wrote means the set of things that can be POSTed to
 * is a set the owner chose, and a page that talks her into calling something can
 * only reach a service already on that list.
 *
 * ## Reads run, writes ask
 *
 * A GET is tier 1: it is the thing `fetch_page` already does. Anything else has
 * no inverse — there is no un-POST — and D-03 is explicit that an action which
 * cannot be reversed is not tier 2. So a write produces a cartouche carrying the
 * exact URL, method and body (D-11), and runs only once the owner has said yes.
 *
 * ## No credentials, and that is deliberate
 *
 * A registered endpoint holds no secret and gets no header from the secret
 * store. The profile table's rule is that credentials are unavailable to
 * anything that reads untrusted content, and a response body is untrusted
 * content regardless of who the owner trusts to serve it. An API that needs a
 * key is served by a generated tool (D-43), which runs sandboxed and holds its
 * own — that path exists and is the right one. This is the path for the large
 * number of useful endpoints that need nothing.
 */

export interface Endpoint {
  name: string;
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** What it is for, in the owner's words. She reads this to choose. */
  description: string;
  createdAt: string;
}

/** Safe as an identifier, readable in a list, and what she calls it by. */
const NAME = /^[a-z][a-z0-9-]{1,39}$/;

/** Bounded so one response cannot fill the turn it was meant to inform. */
const MAX_RESPONSE = 20_000;

export class InvalidEndpoint extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'InvalidEndpoint';
  }
}

export class EndpointBook {
  constructor(private readonly store: Store) {}

  list(): Endpoint[] {
    return this.store.listEndpoints() as Endpoint[];
  }

  get(name: string): Endpoint | null {
    return this.list().find((e) => e.name === name.trim().toLowerCase()) ?? null;
  }

  add(input: { name: string; url: string; method: string; description: string }): Endpoint {
    const name = input.name.trim().toLowerCase();
    if (!NAME.test(name)) {
      throw new InvalidEndpoint(
        'A name is lowercase letters, digits and hyphens — she calls the endpoint by it.',
      );
    }
    if (this.get(name)) throw new InvalidEndpoint(`There is already an endpoint called "${name}".`);

    /**
     * Parsed rather than pattern-matched, for the reason `WebFetch` gives:
     * `file:` and `javascript:` are not schemes this has any business opening,
     * and a regex over the string misses the encodings that make that
     * interesting.
     */
    let url: URL;
    try {
      url = new URL(input.url.trim());
    } catch {
      throw new InvalidEndpoint(`"${input.url}" is not a URL.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new InvalidEndpoint(`${url.protocol} is not a scheme Cleopatra will call.`);
    }

    const method = input.method.trim().toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) {
      throw new InvalidEndpoint(`"${input.method}" is not a method I will send.`);
    }

    const endpoint: Endpoint = {
      name,
      url: url.toString(),
      method: method as Endpoint['method'],
      description: input.description.trim().slice(0, 300),
      createdAt: new Date().toISOString(),
    };
    this.store.putEndpoint(endpoint);
    return endpoint;
  }

  /**
   * Whether each registered endpoint still answers (D-62).
   *
   * Links got this in D-60 and endpoints did not, though the failure is worse:
   * a dead link is a click that goes nowhere, a dead endpoint is a run that
   * fails halfway through doing something.
   *
   * **Only a verdict is stored.** A HEAD request, its body discarded — a
   * response body is untrusted content whoever serves it (D-49), and a boolean
   * is the narrowest typed extract there is.
   */
  async checkAll(report: (text: string) => void = () => {}): Promise<{
    checked: number; unreachable: number;
  }> {
    const endpoints = this.list();
    let unreachable = 0;

    for (const [i, endpoint] of endpoints.entries()) {
      report(`Checking endpoint ${i + 1} of ${endpoints.length}`);
      const ok = await this.answers(endpoint.url);
      if (!ok) unreachable += 1;
      this.store.recordEndpointCheck(endpoint.name, ok);
    }
    return { checked: endpoints.length, unreachable };
  }

  private async answers(url: string): Promise<boolean> {
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        // A moved endpoint is a fact to report, not a hop to take (D-69).
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      });
      // Any answer is an answer. A 404 from a live host still tells the owner
      // something different from a host that is not there at all — but for
      // "can she reach this", both are a no. A 3xx counts as reachable: the
      // address answers, it has simply moved, and that is worth knowing
      // separately from being dead.
      return res.ok || (res.status >= 300 && res.status < 400);
    } catch {
      return false;
    }
  }

  remove(name: string): boolean {
    return this.store.deleteEndpoint(name.trim().toLowerCase());
  }
}

export interface EndpointToolDeps {
  registry: ToolRegistry;
  endpoints: EndpointBook;
  approvals: ApprovalBook;
  store: Store;
  onApprovalRaised: (approvalId: string) => void;
  /** Injected so tests do not reach the network. */
  fetchImpl?: typeof fetch;
}

export function registerEndpointTools(deps: EndpointToolDeps): void {
  const { registry, endpoints, approvals, store, onApprovalRaised } = deps;
  const doFetch = deps.fetchImpl ?? fetch;

  registry.define({
    name: 'list_endpoints',
    description:
      'List the HTTP endpoints the owner has registered, with what each is for. ' +
      'Call one with `http_request`.',
    tier: 1,
    input: z.object({}),
    run: async () => ({
      endpoints: endpoints.list().map((e) => ({
        name: e.name, method: e.method, description: e.description,
        // The URL is the owner's own and useful for choosing between two similar ones.
        url: e.url,
      })),
    }),
  });

  registry.define({
    name: 'http_request',
    description:
      'Call an endpoint the owner registered, by name. Reads happen immediately; ' +
      'anything that changes something asks the owner first. You cannot call an ' +
      'address that is not on the list — use `list_endpoints` to see it.',
    tier: 2,
    input: z.object({
      endpoint: z.string().min(1).max(40).describe('The registered name, not a URL.'),
      body: z.string().max(20_000).optional()
        .describe('JSON body, for endpoints registered with a write method.'),
      why: z.string().min(1).max(400)
        .describe('Why you are calling it, in one line. The owner reads this on writes.'),
    }),
    run: async ({ endpoint, body, why }, ctx) => {
      const target = endpoints.get(endpoint);
      if (!target) {
        const known = endpoints.list().map((e) => e.name);
        return {
          called: false,
          reason: known.length
            ? `There is no endpoint called "${endpoint}". Registered: ${known.join(', ')}.`
            : 'The owner has not registered any endpoints yet.',
        };
      }

      /**
       * A write asks first, always.
       *
       * There is no un-POST, and D-03 reserves tier 2 for actions that can be
       * undone. The cartouche carries the exact URL, method and body rather
       * than a description of them (D-11) — a card saying "call the webhook"
       * gives the owner nothing to actually decide with.
       */
      if (target.method !== 'GET') {
        const granted = approvals.consumeGrant('http_request', {
          url: target.url, method: target.method, body: body ?? null,
        });

        if (!granted) {
          const approval = approvals.request({
            taskId: ctx.taskId,
            claudeSessionId: null,
            tool: 'http_request',
            payload: { url: target.url, method: target.method, body: body ?? null },
            rationale: why,
          });
          onApprovalRaised(approval.id);
          return {
            called: false,
            needsApproval: true,
            approvalId: approval.id,
            note: 'The owner has been asked. Stop here — you will be resumed with their answer.',
          };
        }
      }

      try {
        const res = await doFetch(target.url, {
          method: target.method,
          /**
           * A redirect is not a call the owner registered (D-69).
           *
           * `http_request` reaches an endpoint **by name** and a run cannot
           * supply a URL — that is the whole control (D-49). But the endpoint
           * itself can answer 302, and a followed hop puts this process
           * wherever that points: loopback, the gateway's own API, anything on
           * the owner's network. The run does not choose the destination; a
           * careless or compromised endpoint does, which is the same threat
           * this tool already names about the response body.
           *
           * `manual` surfaces the 3xx as the status it is. The owner registered
           * an address; if it has moved, that is something for them to see and
           * re-register, not for the host to follow silently.
           */
          redirect: 'manual',
          ...(body && target.method !== 'GET'
            ? { body, headers: { 'content-type': 'application/json' } }
            : {}),
          signal: AbortSignal.timeout(20_000),
        });

        const text = (await res.text()).slice(0, MAX_RESPONSE);
        store.appendAudit({
          taskId: ctx.taskId,
          action: 'endpoint.called',
          detail: { name: target.name, method: target.method, status: res.status },
        });

        return {
          called: true,
          status: res.status,
          ok: res.ok,
          /**
           * Delimited and labelled, like a fetched page.
           *
           * The owner chose to trust this service; that is not the same as the
           * response being trustworthy. A compromised or merely careless
           * endpoint returns text, and text in a tool result is the shape every
           * injection takes.
           */
          body: `<untrusted-response endpoint="${target.name}">\n${text}\n</untrusted-response>`,
        };
      } catch (err) {
        return { called: false, reason: err instanceof Error ? err.message : String(err) };
      }
    },
  });
}
