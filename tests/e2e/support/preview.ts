import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

/**
 * A seeded, throwaway gateway for the browser suites.
 *
 * Its own state directory and its own password, so a visual or spacing check
 * never touches the owner's database. Seeded, because an empty screen is the
 * one place spacing is always fine: a card with no rows never shows you that
 * the rows are flush against its border.
 *
 * Spawned as a child process rather than imported, so the gateway's scheduler,
 * sockets and file handles all die with it — importing it into the test worker
 * left crons ticking after the suite finished.
 */
export interface Preview {
  url: string;
  password: string;
  stop: () => Promise<void>;
}

export async function seedPreview(port: number): Promise<Preview> {
  const child: ChildProcess = spawn(
    process.execPath,
    [join(process.cwd(), 'scripts', 'preview-seed.mjs'), String(port)],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;

  // Polled rather than waiting on a line of output: the seed prints when it is
  // done, but "answering" is the condition that actually matters.
  for (;;) {
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`preview did not come up on ${url}`);
    }
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) break;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  return {
    url,
    password: 'preview-password',
    stop: async () => {
      child.kill();
      await new Promise((r) => setTimeout(r, 300));
    },
  };
}
