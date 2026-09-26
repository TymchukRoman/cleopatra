import type { Activity } from './api.js';

/**
 * A turn of this conversation still going on the server that this page is
 * not waiting on (owner report, round 3).
 *
 * A turn outlives the page that asked: the server finishes and keeps it
 * whether or not anyone is watching. A page reloaded mid-turn showed the
 * question, no answer and nothing working, and its Stop reached nothing.
 * This is how it knows there is one: the turn's activity names the
 * conversation from the start.
 */
export function turnElsewhere(running: Activity[], conversationId: string | null, busy: boolean): Activity | null {
  if (busy || !conversationId) return null;
  return running.find((a) => a.kind === 'chat' && a.state === 'running' && a.ref === conversationId) ?? null;
}
