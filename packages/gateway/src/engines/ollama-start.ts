import { spawn as nodeSpawn, type SpawnOptions, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import type { Logger } from 'pino';
import { HIDDEN_DETACHED } from '../util/hidden.js';

/**
 * Starts ollama when nothing answers, and never stops it (D-51).
 *
 * The local engine is the dependable non-Claude path — the classifier and link
 * classification are built on it — and it was reachable only when the owner had
 * remembered to start it from a terminal. `probeLocalEngine` already asks every
 * sixty seconds whether anything is listening; the probe finding nothing is the
 * exact moment something should be done about it, and until now nothing was.
 *
 * ## Why it never kills
 *
 * An ollama that Cleopatra started is indistinguishable from one the owner
 * started for their own work. Owning the child — living and dying with her —
 * is tidier and takes the owner's model down with `cleo stop`, which is a
 * surprise the first time it happens and a data-losing one if something was
 * mid-generation. So the child is `detached`, `unref`'d, given no stdio, and
 * never signalled. There is deliberately no `stop()` on this class.
 *
 * Host control is `child_process` only (D-26); this adds no dependency.
 *
 * ## Why it gives up
 *
 * A machine without ollama installed would otherwise spawn-and-fail every sixty
 * seconds forever. Five attempts, ten minutes apart, is long enough to cover a
 * slow first start and short enough that the owner is not waiting on a retry
 * clock. The counter resets the moment ollama is seen alive, so a crash next
 * week is a fresh problem rather than one that inherited an old verdict.
 */

export type EnsureOutcome =
  | 'already-running'
  | 'started'
  | 'waiting'
  | 'not-local'
  | 'not-installed'
  | 'given-up';

export interface OllamaStarterOptions {
  /** Where ollama should be listening. Only a loopback host is ever started. */
  url: string | null;
  log: Logger;
  /** Finds the binary. Injected so a test need not have ollama installed. */
  locate?: () => string | null;
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
}

/**
 * How long to wait before concluding a spawned ollama is not coming up.
 *
 * A cold start loads no model — `ollama serve` binds its port and waits — so
 * this is generous rather than tuned. The cost of being wrong in this direction
 * is one extra process that exits immediately because the port is taken.
 */
const GRACE_MS = 5 * 60_000;

/** Attempts before it stops trying and says why. */
const MAX_ATTEMPTS = 5;

/**
 * Is this an address on this machine?
 *
 * Starting a daemon is a local act. Pointed at another host, the right answer
 * is to report it unreachable — spawning here would bind a port nobody is
 * looking at and report success for a machine that is still down.
 */
export function isLoopback(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

/**
 * How to launch what was found.
 *
 * Node has refused to `spawn` a `.cmd` or `.bat` without a shell since the fix
 * for CVE-2024-27980 — it throws `EINVAL`. This code caught that and reported
 * `not-installed`, which was the one thing ollama certainly was on a machine
 * where it had arrived as a shim: the owner could run it perfectly from a
 * terminal and Cleo said it was not there.
 *
 * A shell is used only for the shim case, and only on a path this code resolved
 * itself by walking PATH — never on anything a caller supplied.
 */
export function spawnShapeFor(binary: string): { shell: boolean } {
  return { shell: /\.(?:cmd|bat)$/i.test(binary) };
}

/** `ollama` on PATH, as an absolute path, or null. */
function findOllama(): string | null {
  const names = process.platform === 'win32' ? ['ollama.exe', 'ollama.cmd'] : ['ollama'];
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      try {
        if (existsSync(candidate)) return candidate;
      } catch { /* an unreadable PATH entry is not this function's problem */ }
    }
  }
  return null;
}

export class OllamaStarter {
  private attempts = 0;
  private lastAttempt = 0;
  /** Logged once rather than every sixty seconds. */
  private saidNotInstalled = false;

  constructor(private readonly options: OllamaStarterOptions) {}

  private get locate(): () => string | null {
    return this.options.locate ?? findOllama;
  }

  /** Is ollama on this machine at all? What separates "install it" from "press this". */
  installed(): boolean {
    return this.locate() !== null;
  }

  /**
   * Is there something here worth offering a button for?
   *
   * Both halves matter. Pointed at another machine the honest answer is "that
   * host is down" — starting a daemon here would bind a port nobody is looking
   * at and report success for a machine that is still off.
   */
  canStart(): boolean {
    const url = this.options.url;
    return Boolean(url) && isLoopback(url!) && this.installed();
  }

  /**
   * The owner pressed the button.
   *
   * Deliberately ignores the attempt budget and the grace period. Those exist
   * to stop a *timer* spawning-and-failing every sixty seconds forever; a
   * person pressing a button is new information — they have just installed it,
   * or fixed whatever was wrong — and making them wait out a counter nobody can
   * see is how a product gets described as ignoring you.
   *
   * It also resets the budget, because a hand start is a fresh beginning rather
   * than one more attempt against the old one.
   */
  async startNow(): Promise<EnsureOutcome> {
    this.attempts = 0;
    this.lastAttempt = 0;
    this.saidNotInstalled = false;
    return this.ensure(false);
  }

  /**
   * Called with the answer the probe just got.
   *
   * Taking the probe's result rather than fetching again keeps one source of
   * truth about whether ollama is up, and means this never adds a request.
   */
  async ensure(reachable: boolean): Promise<EnsureOutcome> {
    if (reachable) {
      // Seen alive. Whatever went wrong before is over.
      this.attempts = 0;
      this.saidNotInstalled = false;
      return 'already-running';
    }

    const url = this.options.url;
    if (!url || !isLoopback(url)) return 'not-local';

    const binary = this.locate();
    if (!binary) {
      if (!this.saidNotInstalled) {
        this.saidNotInstalled = true;
        this.options.log.info(
          'the local engine is configured but ollama is not on PATH — install it, or point ollama.baseUrl elsewhere',
        );
      }
      return 'not-installed';
    }

    if (this.attempts >= MAX_ATTEMPTS) return 'given-up';
    if (this.lastAttempt && Date.now() - this.lastAttempt < GRACE_MS) return 'waiting';

    this.attempts += 1;
    this.lastAttempt = Date.now();

    try {
      const child = (this.options.spawn ?? nodeSpawn)(binary, ['serve'], {
        ...spawnShapeFor(binary),
        // Never dies with Cleo (D-51). Both flags are the mechanism: `detached`
        // puts it in its own process group so a signal to Cleo's misses it, and
        // `unref` stops it holding the event loop open.
        ...HIDDEN_DETACHED,
        // A daemon holding Cleo's stdio keeps the console handle open, and
        // `cleo stop` then appears to hang waiting on a pipe nobody is reading.
        stdio: 'ignore',
      });
      // A launch can fail after spawn returns (EACCES, a binary removed since
      // `locate`), as an 'error' event. With no listener that event is thrown
      // into the process from the 60 s probe (audit A10).
      child.on('error', (err: Error) => { this.options.log.warn({ error: String(err) }, 'ollama failed to start'); });
      child.unref();
      this.options.log.info(
        { attempt: this.attempts, pid: child.pid },
        'started ollama — it will outlive Cleopatra, by design',
      );
      return 'started';
    } catch (err) {
      this.options.log.warn({ error: String(err) }, 'could not start ollama');
      return 'not-installed';
    }
  }

  /** What the last few attempts amount to, for `doctor` and the dashboard. */
  get state(): { attempts: number; gaveUp: boolean } {
    return { attempts: this.attempts, gaveUp: this.attempts >= MAX_ATTEMPTS };
  }
}
