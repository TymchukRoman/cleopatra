import { join } from 'node:path';
import { readLock } from './stop.js';
import { OperatorToken } from '../http/operator-token.js';

/**
 * How the CLI reaches the running gateway (D-149, spec §6).
 *
 * The operator token in the state directory, the port from the lock file,
 * loopback only. No gateway means no client: `cleo run <workflow>` must go
 * through the gateway so the run lands in the ledger, the cards and the
 * approvals, and doing it in-process would mean a second writer on the store.
 */
export class GatewayError extends Error {
  constructor(message: string, readonly status: number, readonly fields?: Record<string, string>, readonly problems?: unknown[]) {
    super(message); this.name = 'GatewayError';
  }
}

export class GatewayClient {
  constructor(private readonly baseUrl: string, private readonly token: string) {}

  static fromState(stateDir: string): GatewayClient | null {
    const token = OperatorToken.read(stateDir);
    if (!token) return null;
    const port = readLock(join(stateDir, 'cleopatra.lock'))?.port ?? 8787;
    return new GatewayClient(`http://127.0.0.1:${port}`, token);
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new GatewayError('Cleo is not answering. Start it with `cleo start`.', 0);
    }
    if (!res.ok) {
      const parsed = await res.json().catch(() => ({})) as { error?: string; fields?: Record<string, string>; problems?: unknown[] };
      throw new GatewayError(parsed.error ?? res.statusText, res.status, parsed.fields, parsed.problems);
    }
    return res.json() as Promise<T>;
  }
}
