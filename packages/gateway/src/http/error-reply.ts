/**
 * What a route that throws answers (gateway audit A7).
 *
 * A plain `Error` thrown by our own code carries a sentence written for the
 * owner ("Workflows are not ready yet.") and keeps it. An error with a
 * `code` came from below (SQLite, the file system, a socket) and its message
 * carries paths and internals: the owner gets a sentence, the log gets the
 * rest. A 4xx is the caller's mistake and is passed through unlogged.
 */
export interface ErrorReply { status: number; body: { error: string }; log: boolean }

const GENERIC = 'Something went wrong on my side. The details are in the log.';

export function errorReply(err: unknown): ErrorReply {
  const e = err as { message?: unknown; statusCode?: unknown; code?: unknown };
  const message = typeof e?.message === 'string' && e.message ? e.message : GENERIC;
  const status = typeof e?.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
  if (status < 500) return { status, body: { error: message }, log: false };
  const fromBelow = typeof e?.code === 'string' && e.code.length > 0;
  return { status, body: { error: fromBelow ? GENERIC : message }, log: true };
}
