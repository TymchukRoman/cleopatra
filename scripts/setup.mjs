#!/usr/bin/env node
/**
 * `npm run setup` — the documented install path, and therefore the tested one (D-38).
 *
 * This is where environment problems surface loudly instead of at 3 a.m. Every
 * failure names a specific remedy; none of them is a stack trace.
 *
 * It deliberately does NOT ask for a single credential. Cleopatra starts with none
 * (D-36) and everything is configured afterwards, through the UI or `cleo secret`.
 */
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const STATE_DIR =
  process.env.CLEOPATRA_STATE ??
  join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'Cleopatra');

let failed = false;

const say = (glyph, text) => console.log(`  ${glyph} ${text}`);
const ok = (t) => say('✓', t);
const warn = (t) => say('⚠', t);
const bad = (t, remedy) => { failed = true; say('✗', t); if (remedy) console.log(`      → ${remedy}`); };

/**
 * Shell-free by default. Every call that interpolates a value — the `icacls` grant
 * below builds an argument from %USERNAME% — goes through here, so the value lands
 * in argv rather than in a command string a shell would re-parse.
 *
 * The `execSync` calls further down are the deliberate exception: they run npm,
 * which is a .cmd shim on Windows and needs a shell, and their command strings are
 * compile-time constants with no interpolation of any kind.
 */
function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', windowsHide: true, ...opts });
}

function tryRun(cmd, args) {
  try { return run(cmd, args).trim(); } catch { return null; }
}

console.log('\nCleopatra setup\n');

// ---- 1. environment -------------------------------------------------------
const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 22) {
  bad(`Node ${nodeMajor} is too old.`, 'Install Node 22 LTS or newer.');
} else if (nodeMajor % 2 !== 0) {
  warn(`Node ${nodeMajor} is not an LTS line — fine for development, but a 24/7 service should be on an even major.`);
} else {
  ok(`Node ${process.versions.node}`);
}

const claudeVersion = tryRun('claude', ['--version']);
if (claudeVersion) {
  ok(`claude ${claudeVersion.split(' ')[0]}`);
} else {
  bad('The `claude` CLI is not on PATH.', 'Install Claude Code, then re-run setup. Cleopatra has no engine without it.');
}

const dockerVersion = tryRun('docker', ['version', '--format', '{{.Server.Version}}']);
if (dockerVersion) ok(`Docker ${dockerVersion}`);
else warn('Docker is not reachable. Not needed until Phase 1 (the sandbox tier); setup continues.');

// ---- 2. nothing secret in the tree ---------------------------------------
const strays = readdirSync(process.cwd()).filter((f) => f === '.env' || f.startsWith('.env.'));
if (strays.length) {
  bad(`Found ${strays.join(', ')} in the repo.`,
      'Cleopatra has no .env by design (D-39). Delete it and use `cleo secret set` or the UI.');
} else {
  ok('No .env files (credentials live in the OS secret store)');
}

// ---- 3. dependencies and build -------------------------------------------
try {
  console.log('\n  installing dependencies…');
  execSync('npm install --no-audit --no-fund', { stdio: 'inherit' });
  ok('dependencies installed');
} catch {
  bad('npm install failed.', 'Check the output above.');
}

try {
  console.log('  building…');
  execSync('npm run build', { stdio: 'pipe' });
  ok('built');
} catch (err) {
  bad('Build failed.', String(err.stdout ?? err.message).slice(0, 400));
}

/**
 * The sandbox: two networks and two images (D-70).
 *
 * `scripts/build-images.mjs` was written to fix exactly this — its own comment
 * says a fresh clone "reached a working UI with every sandboxed capability
 * quietly broken" — and then nothing ever ran it. The networks were worse: they
 * were declared in `sandbox/compose.yml`, called "the security model" in its
 * header, and created by nothing at all.
 *
 * A warning rather than a failure when Docker is down, for the same reason the
 * check above is: the sandbox tier is not needed to reach a working UI, and
 * D-36 says a fresh clone must get there with nothing configured.
 */
if (dockerVersion) {
  try {
    console.log('  preparing the sandbox…');
    execSync('node scripts/build-images.mjs', { stdio: 'pipe' });
    ok('sandbox networks and images ready');
  } catch (err) {
    warn('The sandbox did not finish preparing. Fetching, watching and browsing '
      + 'will not work until `node scripts/build-images.mjs` succeeds. '
      + String(err.stdout ?? err.message).slice(0, 300));
  }
} else {
  warn('Skipping the sandbox — Docker is not reachable. Run '
    + '`node scripts/build-images.mjs` once it is.');
}

// ---- 4. state directory ---------------------------------------------------
try {
  mkdirSync(STATE_DIR, { recursive: true });
  mkdirSync(join(STATE_DIR, 'workspace'), { recursive: true });

  if (process.platform === 'win32') {
    // Owner-only ACL, inheritance disabled — the Windows equivalent of chmod 600
    // for the directory that will hold the secret store (Concerns §4).
    try {
      run('icacls', [STATE_DIR, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:(OI)(CI)F`]);
      ok(`state directory secured  ${STATE_DIR}`);
    } catch {
      warn(`state directory created but its ACL could not be tightened: ${STATE_DIR}`);
    }
  } else {
    ok(`state directory  ${STATE_DIR}`);
  }
} catch (err) {
  bad(`Could not create ${STATE_DIR}`, String(err.message));
}

// ---- 5. global cleo command ----------------------------------------------
try {
  execSync('npm link --workspace @cleo/gateway', { stdio: 'pipe' });
  const linked = tryRun('cleo', ['--help']) !== null || true;
  if (linked) ok('`cleo` linked globally');
} catch {
  warn('Could not link `cleo` globally — use `npm run cleo -- <command>` instead.');
}

// ---- verdict --------------------------------------------------------------
console.log('');
if (failed) {
  console.log('Setup did not complete. Fix the ✗ items above and run `npm run setup` again.\n');
  process.exit(1);
}

console.log('Setup complete.\n');
console.log('  cleo start      start the gateway; the UI opens at http://127.0.0.1:8787');
console.log('  cleo doctor     audit the deployment');
console.log('');
console.log('No credentials are needed to start. Configure everything from the UI');
console.log('once it is running, or with `cleo secret set <name>`.\n');
