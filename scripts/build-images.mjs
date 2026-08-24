#!/usr/bin/env node
/**
 * Builds the sandbox images.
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
 * Usage:
 *   node scripts/build-images.mjs            # cleo-fetch and cleo-exec
 *   node scripts/build-images.mjs --browser  # those two plus cleo-browser
 *   node scripts/build-images.mjs --check    # report what is missing, build nothing
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const SANDBOX = join(process.cwd(), 'sandbox');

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

if (checkOnly) {
  for (const image of IMAGES) {
    const has = present.has(image.name);
    const note = has ? 'built' : image.optional ? 'not built (optional)' : 'MISSING';
    console.log(`  ${has ? '✓' : image.optional ? '·' : '✗'} ${image.name.padEnd(14)} ${note}`);
  }
  const missing = IMAGES.filter((i) => !i.optional && !present.has(i.name));
  if (missing.length > 0) {
    console.log('\n  Build them with: node scripts/build-images.mjs');
  }
  process.exit(0);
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

console.log('\nsandbox images ready.');
