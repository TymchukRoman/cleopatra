import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HIDDEN, HIDDEN_DETACHED } from '../src/util/hidden.js';

/**
 * NOT ONE CHILD PROCESS PUTS A WINDOW ON THE OWNER'S SCREEN.
 *
 * Reported three times now, in three different places, and each time the fix
 * was "add `windowsHide` to the site that was missed". This is the test that
 * makes the fourth one impossible.
 *
 * The audit that found the third instance had a hole worth recording: it
 * grepped for `execFile(` and reported the tree clean, while `speak.ts` was
 * spawning PowerShell through `const run = promisify(execFile)`. A grep for the
 * original name cannot see a call to `run`, so this scans for **any** call that
 * launches something, by looking at what a file imports from
 * `node:child_process` and following the local names it binds them to.
 */

const SRC = join(process.cwd(), 'packages', 'gateway', 'src');

/** Every `.ts` under the gateway's source, tests excluded. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...sources(full));
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

const LAUNCHERS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];

/**
 * The local names a file has bound to a child-process launcher.
 *
 * Covers the three shapes this tree actually uses: a plain import, an aliased
 * import (`spawn as nodeSpawn`), and a promisified wrapper assigned to a new
 * name — the one the last audit missed.
 */
function launcherNames(source: string): string[] {
  const names = new Set<string>();

  const imported = /import\s*\{([^}]*)\}\s*from\s*'node:child_process'/.exec(source);
  if (!imported) return [];

  for (const clause of imported[1]!.split(',')) {
    const parts = clause.trim().split(/\s+as\s+/);
    const original = parts[0]?.trim();
    const local = (parts[1] ?? parts[0])?.trim();
    if (original && local && LAUNCHERS.includes(original)) names.add(local);
  }

  // `const run = promisify(execFile)` and `const run = promisify(exec)`.
  for (const m of source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*promisify\(\s*(\w+)\s*\)/g)) {
    if (names.has(m[2]!)) names.add(m[1]!);
  }

  return [...names];
}

/** The argument text of a call, from its opening paren to the matching close. */
function callArgs(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return source.slice(open);
}

interface Site {
  file: string;
  line: number;
  text: string;
}

function launchSites(): Site[] {
  const found: Site[] = [];
  for (const file of sources(SRC)) {
    const source = readFileSync(file, 'utf8');
    const names = launcherNames(source);
    if (names.length === 0) continue;

    for (const name of names) {
      // A call, not a re-export or a type position. Preceded by whitespace, an
      // operator or an opening bracket, and followed by `(`.
      const calls = new RegExp(`(?<![.\\w])${name}\\s*\\(`, 'g');
      for (const m of source.matchAll(calls)) {
        const open = m.index! + m[0].length - 1;
        // Its own definition — `const run = promisify(execFile)` — is not a call.
        const before = source.slice(Math.max(0, m.index! - 24), m.index!);
        if (/promisify\(\s*$/.test(before)) continue;

        found.push({
          file: file.replace(process.cwd(), '').replace(/\\/g, '/'),
          line: source.slice(0, m.index).split('\n').length,
          text: callArgs(source, open),
        });
      }
    }
  }
  return found;
}

describe('every child process is launched without a window', () => {
  const sites = launchSites();

  it('finds the launch sites at all, including the promisified one', () => {
    // A scan that silently matches nothing is a test that cannot fail, which is
    // the failure mode this whole file exists to prevent.
    expect(sites.length).toBeGreaterThan(6);
    expect(
      sites.some((s) => s.file.endsWith('channels/speak.ts')),
      'the promisified wrapper in speak.ts was not seen — the scan has the hole it was written to close',
    ).toBe(true);
  });

  it('passes windowsHide at every one of them', () => {
    const naked = sites
      // `open` and `xdg-open` are the macOS and Linux branches of one `if`;
      // neither platform has a console window to suppress.
      .filter((s) => !/'(?:open|xdg-open)'/.test(s.text))
      .filter((s) => !s.text.includes('windowsHide') && !/\bHIDDEN(?:_DETACHED)?\b/.test(s.text))
      .map((s) => `${s.file}:${s.line}`);

    expect(naked, 'these put a console window on the owner’s screen').toEqual([]);
  });
});

describe('the shared options say what they mean', () => {
  it('hides the window', () => {
    expect(HIDDEN.windowsHide).toBe(true);
  });

  it('keeps hiding it when the child must outlive us', () => {
    // The configuration that flashes is `detached` *without* `windowsHide`: a
    // detached child has no console at all, so each console grandchild
    // allocates a visible one of its own.
    expect(HIDDEN_DETACHED.detached).toBe(true);
    expect(HIDDEN_DETACHED.windowsHide).toBe(true);
  });
});
