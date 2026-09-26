import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { isLoopback } from '../http/operator-token.js';

/**
 * The process that draws overlays (D-150).
 *
 * One Windows PowerShell process, WPF, launched with `child_process` like
 * everything else on the host (D-26), holding every open panel: a window
 * that is always on top, frameless, transparent to taste. It never touches
 * another program's window; it draws its own, and it reads what to draw from
 * the gateway every moment or so.
 *
 * It is started when the first overlay opens and leaves by itself when none
 * are open or the gateway has gone. Its token lives in memory, is new at
 * every start, reaches it through the environment, and opens
 * `/api/overlay-host/*` from loopback and nothing else: a panel on the
 * desktop is not a session, and it is not a run (D-01, D-02).
 */

export const OVERLAY_HOST_PREFIX = '/api/overlay-host';

/** The script, beside this module in `src/` and copied beside it into `dist/`. */
export const OVERLAY_HOST_SCRIPT = fileURLToPath(new URL('./overlay-host.ps1', import.meta.url));

export interface HostChild {
  pid?: number | undefined;
  kill(): boolean | void;
  once(event: 'exit', listener: () => void): unknown;
}
export type SpawnHost = (command: string, args: string[], env: NodeJS.ProcessEnv) => HostChild;

const realSpawn: SpawnHost = (command, args, env) => {
  const child = nodeSpawn(command, args, { windowsHide: true, stdio: 'ignore', env });
  // A missing PowerShell is an exit, not a crash of the gateway.
  child.on('error', () => child.emit('exit'));
  return child;
};

/**
 * A host that draws nothing and stays until stopped: the preview and the
 * browser suites set CLEOPATRA_OVERLAYS_HEADLESS=1, so opening an overlay on
 * a throwaway gateway never puts a window on the owner's desktop.
 */
export const headlessSpawn: SpawnHost = () => {
  const child = new EventEmitter() as EventEmitter & HostChild;
  child.kill = () => { child.emit('exit'); return true; };
  return child;
};

type Req = { url: string; headers: Record<string, unknown>; socket?: { remoteAddress?: string | undefined } };

/** Restarts allowed in a minute before the host is given up on as broken. */
const RESTARTS_PER_MINUTE = 3;

export interface OverlayHostDeps {
  /** Where the host reaches the gateway; null before it is listening. */
  baseUrl: () => string | null;
  /** How many overlays are open, read again when the host exits. */
  openCount: () => number;
  spawn?: SpawnHost | undefined;
  platform?: NodeJS.Platform;
  script?: string;
  log?: { warn: (obj: unknown, msg?: string) => void };
}

export class OverlayHost {
  private child: HostChild | null = null;
  private token: Buffer | null = null;
  private stopped = false;
  private restarts: number[] = [];

  constructor(private readonly deps: OverlayHostDeps) {}

  /** Whether panels can be drawn at all here: a WPF host needs Windows. */
  get available(): boolean {
    return Boolean(this.deps.spawn) || (this.deps.platform ?? process.platform) === 'win32';
  }

  get running(): boolean { return this.child !== null; }

  /** Starts the host when something is open and it is not already running. */
  sync(): void {
    if (this.stopped || this.child || !this.available) return;
    if (this.deps.openCount() === 0) return;
    const url = this.deps.baseUrl();
    if (!url) return;

    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < 60_000);
    if (this.restarts.length >= RESTARTS_PER_MINUTE) {
      this.deps.log?.warn({ restarts: this.restarts.length }, 'the overlay host keeps exiting; not starting it again this minute');
      return;
    }
    this.restarts.push(now);

    const token = randomBytes(32).toString('base64url');
    this.token = Buffer.from(token);
    const spawn = this.deps.spawn ?? realSpawn;
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA',
      '-File', this.deps.script ?? OVERLAY_HOST_SCRIPT,
    ], { ...process.env, CLEO_OVERLAY_URL: url, CLEO_OVERLAY_TOKEN: token });
    this.child = child;
    child.once('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      this.token = null;
      // It leaves when nothing is open; something opened while it was leaving
      // would otherwise never be drawn.
      setTimeout(() => this.sync(), 400).unref?.();
    });
  }

  /** The host's own request: its path, from loopback, with the token it was given. */
  allows(req: Req): boolean {
    const path = req.url.split('?')[0] ?? '';
    if (path !== OVERLAY_HOST_PREFIX && !path.startsWith(`${OVERLAY_HOST_PREFIX}/`)) return false;
    if (!this.token || !isLoopback(req.socket?.remoteAddress)) return false;
    const header = String(req.headers['authorization'] ?? '');
    if (!header.startsWith('Bearer ')) return false;
    const presented = Buffer.from(header.slice(7));
    return presented.length === this.token.length && timingSafeEqual(presented, this.token);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const child = this.child;
    this.child = null;
    this.token = null;
    child?.kill();
  }
}
