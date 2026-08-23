import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../store/store.js';
import { SecretStore } from '../secrets/secret-store.js';
import { defaultProtector } from '../secrets/protector.js';

/**
 * `cleo doctor` — audits the deployment (Blueprint §8).
 *
 * Named under our own CLI because `claude doctor` already exists (D-29).
 *
 * Split into gathering (impure, platform-specific) and evaluation (pure, tested).
 * The judgements are the part worth testing and the part most likely to be wrong,
 * and they should not require a Windows machine to exercise.
 *
 * The rule that shapes the levels: **`unconfigured` is amber at worst, never red.**
 * A fresh install is new, not broken (D-36) — a doctor that shouts red at someone
 * who has done nothing wrong trains them to ignore it.
 */

export type Level = 'green' | 'amber' | 'red';

export interface Check {
  id: string;
  label: string;
  level: Level;
  detail: string;
}

export interface RawFacts {
  nodeMajor: number;
  claudeVersion: string | null;
  stateDirExists: boolean;
  hasPassword: boolean;
  envFilesFound: string[];
  dockerAvailable: boolean;
  sleepDisabled: boolean;
  storageConfigured: boolean;
  backupKeyPresent: boolean;
}

export function evaluateChecks(f: RawFacts): Check[] {
  const checks: Check[] = [];

  checks.push(
    f.nodeMajor % 2 === 0 && f.nodeMajor >= 22
      ? { id: 'node-version', label: 'Node runtime', level: 'green', detail: `Node ${f.nodeMajor}` }
      : {
          id: 'node-version',
          label: 'Node runtime',
          level: 'amber',
          detail: `Node ${f.nodeMajor} is not an LTS line. Fine for development; a 24/7 service should be on an even-numbered major.`,
        },
  );

  checks.push(
    f.claudeVersion
      ? { id: 'claude-cli', label: 'Claude CLI', level: 'green', detail: `claude ${f.claudeVersion}` }
      : {
          id: 'claude-cli',
          label: 'Claude CLI',
          level: 'red',
          detail: 'The `claude` CLI is not on PATH. Cleopatra has no engine without it.',
        },
  );

  checks.push(
    f.stateDirExists
      ? { id: 'state-dir', label: 'State directory', level: 'green', detail: 'present' }
      : { id: 'state-dir', label: 'State directory', level: 'red', detail: 'missing — run `npm run setup`' },
  );

  checks.push(
    f.hasPassword
      ? { id: 'ui.password', label: 'Dashboard password', level: 'green', detail: 'set' }
      : {
          id: 'ui.password',
          label: 'Dashboard password',
          level: 'amber',
          detail: 'Not set yet. Binding loopback only and refusing the tailnet until it is (D-41).',
        },
  );

  checks.push(
    f.envFilesFound.length === 0
      ? { id: 'no-env-file', label: 'No .env in tree', level: 'green', detail: 'none found' }
      : {
          id: 'no-env-file',
          label: 'No .env in tree',
          level: 'red',
          detail: `Found ${f.envFilesFound.join(', ')}. Credentials belong in the secret store — a file of secrets is a file that gets committed (D-39).`,
        },
  );

  checks.push(
    f.sleepDisabled
      ? { id: 'power-plan', label: 'Machine stays awake', level: 'green', detail: 'sleep disabled' }
      : {
          id: 'power-plan',
          label: 'Machine stays awake',
          level: 'red',
          detail: 'Standby is enabled. A closed lid stops the digest, the heartbeat, and every scheduled job — silently.',
        },
  );

  checks.push(
    f.dockerAvailable
      ? { id: 'docker', label: 'Docker', level: 'green', detail: 'reachable' }
      : {
          id: 'docker',
          label: 'Docker',
          level: 'amber',
          detail: 'Not reachable. Needed from Phase 1 for the sandbox tier; harmless before then.',
        },
  );

  // Local-only is a supported mode (D-40), so this only matters once backups exist.
  checks.push(
    !f.storageConfigured
      ? { id: 'age-key', label: 'Backup encryption key', level: 'green', detail: 'backups off — nothing to encrypt' }
      : f.backupKeyPresent
        ? { id: 'age-key', label: 'Backup encryption key', level: 'green', detail: 'present' }
        : {
            id: 'age-key',
            label: 'Backup encryption key',
            level: 'red',
            detail: 'Backups are configured but no encryption key is set. Transcripts would be pushed in the clear.',
          },
  );

  return checks;
}

function gather(stateDir: string): RawFacts {
  const tryExec = (cmd: string, args: string[]): string | null => {
    try {
      // stderr ignored deliberately: a probe for an absent tool should report
      // "not reachable", not paste the tool's own error into the report.
      return execFileSync(cmd, args, {
        encoding: 'utf8', timeout: 8_000, windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return null;
    }
  };

  let hasPassword = false;
  let storageConfigured = false;
  let backupKeyPresent = false;
  const dbPath = join(stateDir, 'cleopatra.sqlite');
  if (existsSync(dbPath)) {
    const store = Store.open(dbPath);
    const secrets = new SecretStore(store, defaultProtector());
    hasPassword = secrets.has('ui.password');
    storageConfigured = secrets.has('storage.gitRemote');
    backupKeyPresent = secrets.has('storage.backupKey');
    store.close();
  }

  const envFilesFound = (() => {
    try {
      return readdirSync(process.cwd()).filter((f) => f === '.env' || f.startsWith('.env.'));
    } catch {
      return [];
    }
  })();

  const sleepDisabled = (() => {
    if (process.platform !== 'win32') return true;
    const out = tryExec('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "(powercfg /q SCHEME_CURRENT SUB_SLEEP STANDBYIDLE | Select-String 'Current AC Power Setting Index').ToString()",
    ]);
    // 0x00000000 means "never" for the AC standby timeout.
    return out === null ? true : /0x0{8}/.test(out);
  })();

  return {
    nodeMajor: Number(process.versions.node.split('.')[0]),
    claudeVersion: tryExec('claude', ['--version'])?.split(' ')[0] ?? null,
    stateDirExists: existsSync(stateDir),
    hasPassword,
    envFilesFound,
    dockerAvailable: tryExec('docker', ['version', '--format', '{{.Server.Version}}']) !== null,
    sleepDisabled,
    storageConfigured,
    backupKeyPresent,
  };
}

export async function doctor(stateDir: string): Promise<Check[]> {
  return evaluateChecks(gather(stateDir));
}

const GLYPH: Record<Level, string> = { green: '✓', amber: '⚠', red: '✗' };

export function formatDoctorReport(checks: Check[]): string {
  const lines = checks.map((c) => `  ${GLYPH[c.level]} ${c.label.padEnd(24)} ${c.detail}`);
  const red = checks.filter((c) => c.level === 'red').length;
  const amber = checks.filter((c) => c.level === 'amber').length;

  const verdict =
    red > 0
      ? `\n${red} problem${red === 1 ? '' : 's'} to fix.`
      : amber > 0
        ? `\nNothing broken. ${amber} thing${amber === 1 ? '' : 's'} not set up yet.`
        : '\nAll green.';

  return [
    'cleo doctor',
    ...lines,
    verdict,
    ...checks.filter((c) => c.level !== 'green').map((c) => `  → ${c.id}: ${c.detail}`),
  ].join('\n');
}
