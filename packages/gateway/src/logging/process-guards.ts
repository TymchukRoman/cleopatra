import { writeSync as fsWriteSync } from 'node:fs';

/**
 * What the service does when something escapes every handler (gateway audit A1).
 *
 * Node 22 exits on the first unhandled rejection. A personal assistant has
 * dozens of fire-and-forget paths (a notification, a card delivery, a run
 * settling), and one of them failing (Telegram answering 401, the database
 * busy inside a catch block) took the whole process down with nothing in the
 * log, because pino writes asynchronously and the exit came first.
 *
 * A rejection is a promise nobody waited for: its work is already lost, and
 * the rest of the process is not in a broken state because of it. It is
 * logged and she keeps running. An uncaught *exception* is different: it
 * unwound a stack mid-operation, and continuing is how state gets corrupted.
 * It is written synchronously (so it survives the exit) and the process exits
 * 1 for the supervisor to restart.
 */
export interface GuardLog {
  error(obj: unknown, msg: string): void;
  fatal(obj: unknown, msg: string): void;
}

export interface GuardTarget {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  on(event: 'uncaughtException', listener: (err: Error) => void): unknown;
}

export interface GuardOptions {
  exit?: (code: number) => void;
  /** A synchronous write to stderr; the async logger may not flush before exit. */
  writeSync?: (text: string) => void;
}

/** Enough to see a pattern; past this a flood would fill the log with one line. */
const LOGGED_REJECTIONS = 100;

export function installProcessGuards(target: GuardTarget, log: GuardLog, options: GuardOptions = {}): { rejections(): number } {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const writeSync = options.writeSync ?? ((text: string) => { try { fsWriteSync(2, text); } catch { /* nowhere left to write */ } });
  let rejections = 0;

  target.on('unhandledRejection', (reason) => {
    rejections += 1;
    if (rejections <= LOGGED_REJECTIONS) log.error({ err: reason, count: rejections }, 'unhandled rejection; kept running');
    else if (rejections === LOGGED_REJECTIONS + 1) log.error({ count: rejections }, 'unhandled rejections continue; no longer logging each');
  });

  target.on('uncaughtException', (err) => {
    writeSync(`[fatal] uncaught exception: ${err?.stack ?? String(err)}\n`);
    try { log.fatal({ err }, 'uncaught exception; exiting for the supervisor to restart'); } catch { /* the sync line already has it */ }
    exit(1);
  });

  return { rejections: () => rejections };
}
