import type { CapabilityReport } from './api.js';

/**
 * Whether chat can run a turn: some engine it can use is ready.
 *
 * It used to be the Claude row alone, so with the subscription login missing
 * the box said "Connect Claude first" while the engine was set to Local and
 * the local model was answering. A local turn drives `claude` against ollama
 * with nothing but environment, and needs no login (CLAUDE.md, engine facts).
 */
const CHAT_ENGINES = new Set(['engine.claude', 'engine.local']);

export function chatCanRun(caps: readonly CapabilityReport[]): boolean {
  return caps.some((c) => CHAT_ENGINES.has(c.id) && c.state.status === 'ready');
}
