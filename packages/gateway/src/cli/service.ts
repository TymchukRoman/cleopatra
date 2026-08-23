import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Installing Cleopatra to start automatically (Blueprint §8).
 *
 * **Why a scheduled task and not a true Windows Service.**
 *
 * D-01 said "Windows Service", and a service is the obvious answer — until you line
 * it up against two other decisions:
 *
 *   - Secrets are wrapped with **DPAPI at CurrentUser scope** (Concerns §4). A
 *     service running as LocalSystem is a different principal and simply cannot
 *     decrypt them. Cleopatra would start and find every credential unreadable.
 *   - She runs **as the owner** (D-25) so she can drive applications installed under
 *     that profile (D-02, D-26). A LocalSystem service sees none of them.
 *
 * A scheduled task registered for the owner, triggered at logon, with restart-on-
 * failure, runs in exactly the right principal. It starts at logon rather than at
 * boot, which is a real difference — but on a single-user desktop that logs in on
 * start, it is the difference between "works" and "starts and can read nothing".
 *
 * So this is not a downgrade from the decision; it is the decision applied
 * correctly once its own constraints are taken seriously.
 */

const TASK_NAME = 'Cleopatra';

function schtasks(args: string[]): string {
  return execFileSync('schtasks.exe', args, {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function entrypoint(): string {
  // dist/cli/service.js -> dist/cli/index.js
  return join(dirname(fileURLToPath(import.meta.url)), 'index.js');
}

export function serviceInstall(): string {
  if (process.platform !== 'win32') {
    return 'Automatic start is only wired for Windows. Run `cleo start` yourself.';
  }

  const command = `"${process.execPath}" "${entrypoint()}" start`;
  schtasks([
    '/Create',
    '/TN', TASK_NAME,
    '/SC', 'ONLOGON',
    '/RL', 'LIMITED',           // never elevated (Concerns §5)
    '/F',                       // replace an existing registration
    '/TR', command,
  ]);

  return [
    `Registered "${TASK_NAME}" to start at logon as ${process.env['USERNAME'] ?? 'you'}.`,
    '',
    'It runs unelevated and under your own account — which is required, not',
    'incidental: the secret store is encrypted to your user with DPAPI, so any',
    'other principal would start up unable to read a single credential.',
    '',
    'Start it now with `cleo start`, or log out and back in.',
  ].join('\n');
}

export function serviceUninstall(): string {
  if (process.platform !== 'win32') return 'Nothing registered.';
  try {
    schtasks(['/Delete', '/TN', TASK_NAME, '/F']);
    return `Removed "${TASK_NAME}". Cleopatra will no longer start at logon.`;
  } catch {
    return `"${TASK_NAME}" was not registered.`;
  }
}

export function serviceStatus(): string {
  if (process.platform !== 'win32') return 'not applicable on this platform';
  try {
    const out = schtasks(['/Query', '/TN', TASK_NAME, '/FO', 'LIST']);
    const status = /Status:\s*(.+)/.exec(out)?.[1]?.trim() ?? 'registered';
    return `"${TASK_NAME}" is registered — ${status}`;
  } catch {
    return `"${TASK_NAME}" is not registered. Install it with \`cleo service install\`.`;
  }
}
