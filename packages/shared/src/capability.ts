/**
 * The capability registry contract (D-37).
 *
 * D-36 requires Cleopatra to start with zero credentials configured. That is only
 * real if there is ONE mechanism deciding what works — otherwise "not configured"
 * leaks back in as scattered null checks and, eventually, as a `throw` on startup.
 *
 * Every capability reports its own state. The UI renders from it, `cleo status`
 * prints it, `cleo doctor` audits it. Nothing decides readiness anywhere else.
 */

export type CapabilityId =
  | 'engine.claude'
  // Optional model engines (D-42). Absent is the normal state.
  | 'engine.omniroute'
  | 'engine.local'
  | 'channel.telegram'
  | 'channel.discord'
  | 'storage.sync'
  | 'ui.auth'
  | 'remote.tailscale'
  | 'calendar'
  | 'sandbox.docker'
  /** Her voice — Windows SAPI, so it is present or it is not (D-23). */
  | 'voice.out';

export type CapabilityState =
  /** Configured and working. */
  | { status: 'ready' }
  /** Nothing is wrong — the owner simply has not set this up. Never an error. */
  | { status: 'unconfigured'; needs: string[]; setupHref: string }
  /** Configured, but running in a reduced mode. */
  | { status: 'degraded'; reason: string }
  /** Configured and broken. This one is an error. */
  | { status: 'failed'; reason: string };

export interface CapabilityReport {
  id: CapabilityId;
  /** Owner-facing name. Never the internal id (Design §10). */
  label: string;
  state: CapabilityState;
  checkedAt: string;
}

export function isUsable(state: CapabilityState): boolean {
  return state.status === 'ready' || state.status === 'degraded';
}

/**
 * `unconfigured` must never render as a failure — an unconfigured Cleopatra reads
 * as new, not broken (Design §8).
 */
export function isProblem(state: CapabilityState): boolean {
  return state.status === 'failed';
}
