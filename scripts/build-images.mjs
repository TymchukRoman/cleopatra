#!/usr/bin/env node
/**
 * Prepares the sandbox: the two networks, then the images.
 *
 * These existed only on the machine they were first built on. Three Dockerfiles
 * were committed, `npm run setup` never mentioned them, and nothing else built
 * them — so a fresh clone reached a working UI (the Phase 0 gate) with every
 * sandboxed capability quietly broken: no `fetch_page`, no `web_search`, no
 * `sandbox_exec`, and no generated tool able to run.
 *
 * `cleo-browser` is opt-in because it is built on the Playwright base image and
 * that is a couple of gigabytes. The two small ones are the ones the product
 * needs to work at all.
 *
 * ## The networks, which nothing created either (D-70)
 *
 * `sandbox/compose.yml` declares `cleo-broad` and `cleo-allowlist` and calls the
 * split "the security model" — and nothing ever ran compose, so on any machine
 * but the one they were made by hand on, every container failed to start with
 * "network not found". Created here rather than by compose because this script
 * is the one thing that has to run before the sandbox works, and a second tool
 * to install is a second thing to forget.
 *
 * `cleo-allowlist` is `internal: true` in compose — no route off the host — and
 * `--internal` is that same property. Getting this wrong is not a broken build,
 * it is `cleo-exec` silently gaining egress, so it is asserted below rather
 * than assumed.
 *
 * Usage:
 *   node scripts/build-images.mjs            # cleo-fetch and cleo-exec
 *   node scripts/build-images.mjs --browser  # those two plus cleo-browser
 *   node scripts/build-images.mjs --check    # report what is missing, build nothing
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const SANDBOX = join(process.cwd(), 'sandbox');

/** Named, because a literal one inside a quoted split is a parse error. */
const NEWLINE = String.fromCharCode(10);

/**
 * The two networks, and the one property that matters about each.
 *
 * `internal` is the whole of D-02's egress split: a container that may hold
 * task data gets no route off the host, and one that reads the open web gets no
 * credentials. A network created without `--internal` looks identical in
 * `docker network ls` and quietly removes half the model.
 */
const NETWORKS = [
  { name: 'cleo-broad', internal: false, why: 'reaches the internet; holds no credentials' },
  { name: 'cleo-allowlist', internal: true, why: 'no route off the host; may hold task data' },
];

const IMAGES = [
  { name: 'cleo-fetch', file: 'cleo-fetch.Dockerfile', optional: false },
  { name: 'cleo-exec', file: 'cleo-exec.Dockerfile', optional: false },
  { name: 'cleo-browser', file: 'cleo-browser.Dockerfile', optional: true },
];

const wantBrowser = process.argv.includes('--browser');
const checkOnly = process.argv.includes('--check');

function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', windowsHide: true, ...opts });
}

if (docker(['version', '--format', '{{.Server.Version}}']).status !== 0) {
  console.error('Docker is not reachable. Start Docker Desktop and try again.');
  process.exit(checkOnly ? 0 : 1);
}

/** Which images the daemon already holds. */
const present = new Set(
  (docker(['images', '--format', '{{.Repository}}']).stdout ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean),
);

/** Which networks the daemon already has, and whether each is internal. */
function networkState() {
  const names = new Set(
    (docker(['network', 'ls', '--format', '{{.Name}}']).stdout ?? '')
      .split(NEWLINE).map((l) => l.trim()).filter(Boolean),
  );
  return NETWORKS.map((n) => {
    if (!names.has(n.name)) return { ...n, present: false, correct: false };
    const inspected = docker(['network', 'inspect', n.name, '--format', '{{.Internal}}']);
    return {
      ...n,
      present: true,
      correct: (inspected.stdout ?? '').trim() === String(n.internal),
    };
  });
}

if (checkOnly) {
  for (const net of networkState()) {
    const note = !net.present ? 'MISSING'
      : net.correct ? `ready — ${net.why}`
        : `WRONG: internal should be ${net.internal}`;
    console.log(`  ${net.present && net.correct ? '✓' : '✗'} ${net.name.padEnd(14)} ${note}`);
  }
  for (const image of IMAGES) {
    const has = present.has(image.name);
    const note = has ? 'built' : image.optional ? 'not built (optional)' : 'MISSING';
    console.log(`  ${has ? '✓' : image.optional ? '·' : '✗'} ${image.name.padEnd(14)} ${note}`);
  }
  const missing = IMAGES.filter((i) => !i.optional && !present.has(i.name));
  const unready = networkState().filter((n) => !n.present || !n.correct);
  if (missing.length > 0 || unready.length > 0) {
    console.log('\n  Build them with: node scripts/build-images.mjs');
  }
  process.exit(0);
}

/**
 * The networks first (D-70).
 *
 * An image is no use without somewhere to run it: a container asking for a
 * network that does not exist fails to start at all, which is how every
 * sandboxed capability was broken on any machine but the one these were
 * made by hand on.
 */
for (const net of networkState()) {
  if (net.present && net.correct) {
    console.log(`· ${net.name} ready`);
    continue;
  }
  if (net.present && !net.correct) {
    // Recreated rather than left alone: an allowlist network with egress is
    // the one failure that looks like success in every listing.
    console.log(`recreating ${net.name} — it has the wrong egress`);
    docker(['network', 'rm', net.name]);
  }
  console.log(`creating ${net.name}…`);
  const made = docker(['network', 'create', ...(net.internal ? ['--internal'] : []), net.name]);
  if (made.status !== 0) {
    console.error(`${net.name} could not be created: ${(made.stderr ?? '').trim()}`);
    process.exit(1);
  }
}

for (const image of IMAGES) {
  if (image.optional && !wantBrowser) {
    console.log(`· ${image.name} skipped — pass --browser to build it`);
    continue;
  }

  console.log(`building ${image.name}…`);
  const built = docker(
    ['build', '-f', join(SANDBOX, image.file), '-t', `${image.name}:latest`, SANDBOX],
    { stdio: 'inherit' },
  );
  if (built.status !== 0) {
    console.error(`\n${image.name} did not build.`);
    process.exit(1);
  }
}

console.log('\nsandbox ready — networks and images.');
