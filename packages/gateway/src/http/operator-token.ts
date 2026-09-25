import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * How the CLI reaches a running gateway (D-149, spec §6).
 *
 * A third authentication route beside the session cookie and the run token,
 * and narrow by construction: honoured only on the workflow routes, only from
 * loopback, only in constant time. It adds no trust the state directory does
 * not already carry — that directory is owner-only and holds the database.
 * Rotated every start, so a leaked token is worth nothing after a restart.
 */

export const OPERATOR_TOKEN_FILE = 'operator.token';
export const OPERATOR_PATH_PREFIXES = ['/api/workflows', '/api/workflow-runs'] as const;

export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1' || address.startsWith('127.');
}

/** The prefix must end the path or be followed by `/`: `/api/workflowsx` is not ours. */
function onOperatorPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return OPERATOR_PATH_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

export class OperatorToken {
  private constructor(readonly value: string) {}

  static create(stateDir: string): OperatorToken {
    const value = randomBytes(32).toString('base64url');
    // The state directory is owner-only (checked by `cleo doctor`); mode 0o600
    // is belt-and-braces where the platform honours it.
    writeFileSync(join(stateDir, OPERATOR_TOKEN_FILE), value, { encoding: 'utf8', mode: 0o600 });
    return new OperatorToken(value);
  }

  static read(stateDir: string): string | null {
    const path = join(stateDir, OPERATOR_TOKEN_FILE);
    if (!existsSync(path)) return null;
    const value = readFileSync(path, 'utf8').trim();
    return value || null;
  }

  private matches(header: unknown): boolean {
    const value = String(header ?? '');
    if (!value.startsWith('Bearer ')) return false;
    const presented = Buffer.from(value.slice(7));
    const expected = Buffer.from(this.value);
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  }

  allows(req: { url: string; headers: Record<string, unknown>; socket?: { remoteAddress?: string | undefined } }): boolean {
    return onOperatorPath(req.url) && isLoopback(req.socket?.remoteAddress) && this.matches(req.headers['authorization']);
  }
}
