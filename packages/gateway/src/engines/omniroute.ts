import type { CapabilityState } from '@cleo/shared';

/**
 * OmniRoute — an optional model router (D-42).
 *
 * Measured on this machine before anything was built on it: the server starts in
 * roughly sixty seconds and then answers `/v1/models` with a catalog of 115, but
 * **every free provider refuses** — the DuckDuckGo gateway returns an anti-abuse
 * challenge, Felo returns 400, and the `auto/*:pro` pools log "matched no
 * connected models".
 *
 * So the state that matters here is `degraded`, and it exists because of that
 * measurement. A router that lists a hundred models and can reach none of them
 * would otherwise report `ready` and fail every single run — which is the exact
 * shape of lie this project keeps refusing to tell about its own capabilities.
 * Nothing else in the system depends on OmniRoute for that reason.
 */

export interface OmniRouteOptions {
  baseUrl: string | null;
  token: string | null;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
}

export interface ModelInfo {
  id: string;
  /** True when the id names a provider rather than one of the `auto/*` pools. */
  concrete: boolean;
}

const PROBE_TIMEOUT_MS = 5_000;

export class OmniRoute {
  private cached: CapabilityState;

  constructor(private readonly options: OmniRouteOptions) {
    this.cached = options.baseUrl
      ? { status: 'degraded', reason: 'not probed yet' }
      : { status: 'unconfigured', needs: ['omniroute.baseUrl'], setupHref: '/connections/engines' };
  }

  private get fetch(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }

  private headers(): Record<string, string> {
    return this.options.token ? { authorization: `Bearer ${this.options.token}` } : {};
  }

  async models(): Promise<ModelInfo[]> {
    if (!this.options.baseUrl) return [];
    try {
      const res = await this.fetch(`${this.options.baseUrl}/v1/models`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (!res.ok) return [];

      const body = await res.json() as { data?: { id?: unknown }[] };
      return (body.data ?? [])
        .map((m) => String(m.id ?? ''))
        .filter(Boolean)
        // `auto/*` are routing pools, not models. Counting them as available is
        // how "115 models" became "nothing works" — a pool with no connected
        // provider behind it still shows up in the catalog.
        .map((id) => ({ id, concrete: !id.startsWith('auto/') }));
    } catch {
      return [];
    }
  }

  async capability(): Promise<CapabilityState> {
    if (!this.options.baseUrl) {
      this.cached = { status: 'unconfigured', needs: ['omniroute.baseUrl'], setupHref: '/connections/engines' };
      return this.cached;
    }

    const models = await this.models();
    if (models.length === 0) {
      this.cached = {
        status: 'degraded',
        reason: 'configured, but the server is not answering — start it with `omniroute serve`',
      };
      return this.cached;
    }

    if (!models.some((m) => m.concrete)) {
      this.cached = {
        status: 'degraded',
        reason: 'answering, but only routing pools are listed — no provider is connected',
      };
      return this.cached;
    }

    this.cached = { status: 'ready' };
    return this.cached;
  }

  /**
   * The last known state, without waiting on the network.
   *
   * The capability registry is synchronous and read on every dashboard render,
   * while OmniRoute takes about a minute to start. Same pattern as the sandbox:
   * cached, refreshed in the background, stale for a few seconds but never absent.
   */
  lastKnown(): CapabilityState {
    void this.capability().catch(() => { /* the cached value stands */ });
    return this.cached;
  }
}
