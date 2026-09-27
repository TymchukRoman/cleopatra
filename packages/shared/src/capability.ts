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
  // The optional local engine (D-42). Absent is the normal state.
  | 'engine.local'
  | 'channel.telegram'
  | 'channel.discord'
  | 'storage.sync'
  | 'ui.auth'
  | 'remote.tailscale'
  | 'calendar'
  | 'sandbox.docker'
  /**
   * The optional vision model (ledger #119).
   *
   * It comes from ollama and degrades to nothing rather than failing — an
   * image stays listed and openable, just unread. It is invisible without a
   * row, and "why can she not read my screenshot" has no other answer.
   */
  | 'vision'
  /**
   * Places a message can go that are not conversations (ledger #156, #159).
   *
   * Output only, both of them — see `channels/sinks.ts` for why neither is a
   * `ChannelAdapter`.
   */
  | 'sink.desktop'
  | 'sink.slack'
  /** Her voice — Windows SAPI, so it is present or it is not (D-23). */
  | 'voice.out'
  // Hearing a voice note, which D-35 permits and D-23 does not forbid: no
  // microphone, no wake word — a message the owner recorded and sent.
  | 'voice.in';

export type CapabilityState =
  /** Configured and working. */
  | { status: 'ready' }
  /** Nothing is wrong — the owner simply has not set this up. Never an error. */
  /**
   * `setupHref` was removed (D-55).
   *
   * Every capability computed one, nothing rendered it, and all nine values
   * pointed at routes that do not exist — there is no `/connections/*` and no
   * `/setup` in a sixteen-destination hash router. It was the third instance of
   * the shape that shipped `restartPending` twice: computed on every health
   * check, carried across the wire, and drawn nowhere.
   *
   * What the owner actually needs is *what to do*, which `Capabilities.tsx`
   * already holds as prose keyed by capability id, next to the field where the
   * credential is typed. A link to a page that does not exist is worse than no
   * link, so the field is gone rather than repaired.
   */
  | { status: 'unconfigured'; needs: string[] }
  /** Configured, but running in a reduced mode. */
  | { status: 'degraded'; reason: string }
  /** Configured and broken. This one is an error. */
  | { status: 'failed'; reason: string };

export interface CapabilityReport {
  id: CapabilityId;
  /** Owner-facing name. Never the internal id (Design §10). */
  label: string;
  state: CapabilityState;
  /**
   * `checkedAt` was removed (D-59).
   *
   * It was `Date.now()` at serialisation — the time the report was *asked for*,
   * presented as the time the capability was *checked*. For most probes those
   * are the same instant, but `sandbox.docker` answers from `lastKnown()`,
   * which returns a cached verdict and refreshes in the background: its state
   * can be minutes old while the timestamp says now.
   *
   * Drawn nowhere, so nobody was misled — which is exactly what was true of
   * `setupHref` until it was removed for the same reason (D-55). A field that
   * would lie the moment someone rendered it is worse than an absent one, and
   * making it truthful means threading a real probe time out of a cached
   * probe for a line no screen has asked for.
   */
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
