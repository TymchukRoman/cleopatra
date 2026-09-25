import { execFile } from 'node:child_process';
import { HIDDEN } from './hidden.js';

/**
 * Opens a file with the owner's default app, with no command line in between.
 *
 * `cmd /c start "" <path>` was the obvious call and a command injection: Node
 * quotes an argument only when it contains a space, and cmd reads `&` as "and
 * then run", so a file named `a&calc` in a folder without spaces ran calc when
 * the owner pressed Open (verified with `cmd /c echo a&ver`, which prints the
 * Windows version). A file's name can come from anywhere, a download or a
 * scanned attachment, so it is never parsed as a command.
 *
 * On Windows the path travels in an environment variable to
 * `Invoke-Item -LiteralPath` (the default action, as a double-click would;
 * Start-Process has no -LiteralPath in Windows PowerShell 5.1), which reads
 * no wildcards and no syntax at all.
 * Elsewhere `open` and `xdg-open` take it as one argument, with no shell.
 */
export type Exec = (file: string, args: string[], opts: { env?: NodeJS.ProcessEnv; timeout?: number }) => Promise<void>;

const defaultExec: Exec = (file, args, opts) => new Promise((resolve, reject) => {
  execFile(file, args, { ...HIDDEN, timeout: opts.timeout ?? 15_000, ...(opts.env ? { env: opts.env } : {}) }, (err) => (err ? reject(err) : resolve()));
});

export async function openPath(path: string, deps: { platform?: NodeJS.Platform; exec?: Exec } = {}): Promise<void> {
  const platform = deps.platform ?? process.platform;
  const exec = deps.exec ?? defaultExec;
  if (platform === 'win32') {
    await exec('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', 'Invoke-Item -LiteralPath $env:CLEO_OPEN_PATH',
    ], { env: { ...process.env, CLEO_OPEN_PATH: path } });
    return;
  }
  await exec(platform === 'darwin' ? 'open' : 'xdg-open', [path], {});
}
