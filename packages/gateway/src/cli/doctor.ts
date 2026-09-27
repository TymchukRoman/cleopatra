import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Store } from '../store/store.js';
import { SecretStore } from '../secrets/secret-store.js';
import { verifySnapshot } from '../sync/restore.js';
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

/** Resolved against this module, never `process.cwd()` — same rule as the gateway. */
const CONFIG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export type Level = 'green' | 'amber' | 'red';

export interface Check {
  id: string;
  label: string;
  level: Level;
  detail: string;
}

/** Splits command output into lines, on either line ending. */
const LINE_BREAK = new RegExp(String.fromCharCode(92) + 'r?' + String.fromCharCode(92) + 'n');

export interface RawFacts {
  nodeMajor: number;
  claudeVersion: string | null;
  stateDirExists: boolean;
  hasPassword: boolean;
  envFilesFound: string[];
  dockerAvailable: boolean;
  /**
   * What the sandbox actually needs, beyond a running daemon (D-70).
   *
   * `dockerAvailable` was the whole check, so a fresh clone read "Docker ✓
   * reachable" while every container failed to start: the images were built by
   * a script nothing ran, and the networks were declared in a compose file
   * nothing ran either. Green over a sandbox that could not start anything is
   * the failure `cleo-browser` already taught once.
   */
  sandboxMissing: string[];
  sleepDisabled: boolean;
  storageConfigured: boolean;
  backupKeyPresent: boolean;
  /**
   * Whether the backup could actually be read back (D-68).
   *
   * D-06 said this was a `cleo doctor` check and it never was — the decision
   * named a mechanism that had not been built. A backup nobody has proved they
   * can restore is a hope, and the day you find out is the day you need it.
   */
  restoreCheck: { ok: boolean; detail: string } | null;
  /**
   * Tools the CLI reports as available under our own deny list.
   *
   * Null when the probe could not run at all — no CLI, no local engine, no
   * network. Empty is the correct answer and the one the deployment depends on
   * (D-31).
   */
  leakedTools: string[] | null;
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

  /**
   * The sandbox tier, end to end (D-70).
   *
   * Only asked when the daemon answers — "Docker is down" is one problem to
   * report, not four.
   */
  if (f.dockerAvailable) {
    checks.push(
      f.sandboxMissing.length === 0
        ? { id: 'sandbox-ready', label: 'Sandbox', level: 'green', detail: 'networks and images ready' }
        : {
            id: 'sandbox-ready',
            label: 'Sandbox',
            level: 'red',
            detail: `Missing ${f.sandboxMissing.join(', ')}. Nothing can fetch, watch or browse `
              + 'until `node scripts/build-images.mjs` has run.',
          },
    );
  }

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

  /**
   * Can the backup actually be read back? (D-68)
   *
   * D-06 named this as a doctor check and it did not exist, so "an untested
   * restore is not a backup" was written down and never enforced. Amber rather
   * than red when there is no snapshot yet: a configured remote that has not
   * pushed once is a new install, not a fault.
   */
  if (f.restoreCheck) {
    checks.push(
      f.restoreCheck.ok
        ? { id: 'backup-restore', label: 'Backup can be restored', level: 'green', detail: f.restoreCheck.detail }
        : {
            id: 'backup-restore',
            label: 'Backup can be restored',
            level: f.restoreCheck.detail.startsWith('No snapshot') ? 'amber' : 'red',
            detail: f.restoreCheck.detail,
          },
    );
  }

  /**
   * Did the lock engage? (D-31)
   *
   * `runner-settings.json` removes every native tool by name, and an enumeration
   * rots: CLI 2.1.241 added a `Workflow` tool the list had never heard of, and it
   * was available to every run. The runner catches that and refuses the run — so
   * the owner's first symptom was work failing, which is a terrible way to learn
   * that a dependency changed under you.
   *
   * Red rather than amber. Every run is refused while this is true, and the fix
   * is one line in a JSON file.
   */
  checks.push(
    f.leakedTools === null
      ? {
          id: 'toolset-lock',
          label: 'Tool lock',
          level: 'amber',
          detail: 'Could not check — no engine was reachable to ask.',
        }
      : f.leakedTools.length === 0
        ? { id: 'toolset-lock', label: 'Tool lock', level: 'green', detail: 'no native tools reachable' }
        : {
            id: 'toolset-lock',
            label: 'Tool lock',
            level: 'red',
            detail:
              `This CLI offers ${f.leakedTools.join(', ')}, which runner-settings.json does not deny. `
              + 'Every run will be refused until those names are added to permissions.deny.',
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
  let restoreCheck: { ok: boolean; detail: string } | null = null;
  const dbPath = join(stateDir, 'cleopatra.sqlite');
  if (existsSync(dbPath)) {
    const store = Store.open(dbPath);
    const secrets = new SecretStore(store, defaultProtector());
    hasPassword = secrets.has('ui.password');
    storageConfigured = secrets.has('storage.gitRemote');
    backupKeyPresent = secrets.has('storage.backupKey');
    /**
     * Proved, not assumed (D-68).
     *
     * Reads and decrypts in memory; writes nothing. Skipped entirely when
     * backups are off, because local-only is a supported mode (D-40) and there
     * is nothing to prove.
     */
    const passphrase = secrets.get('storage.backupKey');
    if (storageConfigured && passphrase) {
      restoreCheck = verifySnapshot(join(stateDir, 'backup'), passphrase);
    }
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

  /**
   * Asks the CLI what it would actually give a run.
   *
   * Against the local engine, so the probe costs no Claude quota — and if the
   * local engine is not running it returns null rather than guessing. One
   * `-p "hi"` with the real settings file is the only way to learn this: the
   * deny list is a claim, and `system/init` is the answer.
   */
  const leakedTools = (() => {
    const settings = join(CONFIG_DIR, 'runner-settings.json');
    if (!existsSync(settings)) return null;

    const emptyMcp = join(tmpdir(), `cleo-doctor-mcp-${process.pid}.json`);
    try {
      writeFileSync(emptyMcp, '{"mcpServers":{}}', 'utf8');
      const out = execFileSync('claude', [
        '-p', 'hi', '--output-format', 'stream-json', '--verbose',
        '--settings', settings, '--strict-mcp-config', '--mcp-config', emptyMcp,
      ], {
        encoding: 'utf8', timeout: 30_000, windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: {
          ...process.env,
          ANTHROPIC_BASE_URL: process.env['CLEO_LOCAL_SHIM_URL'] ?? 'http://127.0.0.1:11435',
          ANTHROPIC_AUTH_TOKEN: 'local',
          ANTHROPIC_MODEL: process.env['CLEO_LOCAL_MODEL'] ?? 'qwen3:14b',
          ANTHROPIC_SMALL_FAST_MODEL: process.env['CLEO_LOCAL_MODEL'] ?? 'qwen3:14b',
        },
      });

      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line) as { type?: string; subtype?: string; tools?: unknown };
          if (event.type === 'system' && event.subtype === 'init') {
            return Array.isArray(event.tools) ? event.tools.map(String) : [];
          }
        } catch { /* not the line we want */ }
      }
      return null;
    } catch {
      // No CLI, no local engine, or it took too long. Not knowing is amber.
      return null;
    } finally {
      try { rmSync(emptyMcp, { force: true }); } catch { /* it was temporary */ }
    }
  })();

  return {
    nodeMajor: Number(process.versions.node.split('.')[0]),
    claudeVersion: tryExec('claude', ['--version'])?.split(' ')[0] ?? null,
    stateDirExists: existsSync(stateDir),
    hasPassword,
    envFilesFound,
    dockerAvailable: tryExec('docker', ['version', '--format', '{{.Server.Version}}']) !== null,
    /**
     * The two networks and the two images the sandbox cannot start without.
     *
     * `cleo-browser` is left out: it is opt-in and large, and reporting it red
     * would make an ordinary install look broken (D-70).
     */
    sandboxMissing: (() => {
      const listed = (kind: 'network' | 'images'): Set<string> => new Set(
        (tryExec('docker', kind === 'network'
          ? ['network', 'ls', '--format', '{{.Name}}']
          : ['images', '--format', '{{.Repository}}']) ?? '')
          .split(LINE_BREAK).map((l) => l.trim()).filter(Boolean),
      );

      const networks = listed('network');
      const images = listed('images');
      return [
        ...['cleo-broad', 'cleo-allowlist'].filter((n) => !networks.has(n)),
        ...['cleo-fetch', 'cleo-exec'].filter((i) => !images.has(i)),
      ];
    })(),
    sleepDisabled,
    storageConfigured,
    backupKeyPresent,
    restoreCheck,
    leakedTools,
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
