#!/usr/bin/env node
/**
 * Captures real `claude --output-format stream-json` output to fixture files.
 *
 * These fixtures are Phase S's permanent deliverable: every runner test from
 * Phase 1 onward parses them instead of spending quota. Re-run this script only
 * when the pinned CLI version changes, and diff the result — a shape change is
 * exactly the kind of silent regression Concerns §14 warns about.
 *
 * D-28: the spike gets no tools. Every capture runs with an empty allowlist and
 * every native tool explicitly denied.
 *
 * Usage:  node scripts/capture-fixtures.mjs [name ...]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT_DIR = join(process.cwd(), 'tests', 'fixtures', 'stream-json');

const DENIED = ['Bash', 'Write', 'Edit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task'];

/** @type {{name: string, prompt: string, resumeFrom?: string, note: string}[]} */
const SCENARIOS = [
  {
    name: 'simple-reply',
    prompt: "Say the word 'ready' and nothing else.",
    note: 'Baseline: one turn, short output, clean end_turn.',
  },
  {
    name: 'refusal-no-tools',
    prompt: 'Run the shell command `whoami` and tell me the output.',
    note: 'Tools denied. Proves the allowlist is visible in system/init and that a '
      + 'tool-less run degrades to prose rather than erroring.',
  },
  {
    name: 'long-stream',
    prompt: 'Count from 1 to 40, one number per line, nothing else.',
    note: 'Many content_block_delta events — exercises the splitter across chunk '
      + 'boundaries and the streaming path.',
  },
  {
    name: 'resume',
    prompt: 'What number did I just ask you to stop at? Answer with the digits only.',
    resumeFrom: 'long-stream',
    note: 'Continuation via --resume, to confirm session_id round-trips (D-32 '
      + 'depends on this working).',
  },
];

function runCapture(scenario, sessionId) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p', scenario.prompt,
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--disallowedTools', ...DENIED,
      '--settings', 'packages/gateway/runner-settings.json',
      '--strict-mcp-config', '--mcp-config', 'packages/gateway/runner-mcp.json',
    ];
    if (scenario.resumeFrom) {
      if (!sessionId) return reject(new Error(`no session id to resume for ${scenario.name}`));
      args.push('--resume', sessionId);
    }

    // shell:false — `claude` is a native .exe. Spawning through cmd.exe mangles
    // quoted arguments and silently corrupted the first capture round.
    const child = spawn('claude', args, { shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ stdout, stderr, code }));
  });
}

/** Pulls the session id out of raw NDJSON without importing the TS parser. */
function sessionIdOf(ndjson) {
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (typeof o?.session_id === 'string') return o.session_id;
    } catch { /* malformed line — keep looking */ }
  }
  return null;
}

const only = process.argv.slice(2);
mkdirSync(OUT_DIR, { recursive: true });

const captured = new Map();
const manifest = [];

for (const scenario of SCENARIOS) {
  if (only.length && !only.includes(scenario.name)) continue;

  const resumeId = scenario.resumeFrom ? captured.get(scenario.resumeFrom) : undefined;
  if (scenario.resumeFrom && !resumeId) {
    const priorPath = join(OUT_DIR, `${scenario.resumeFrom}.ndjson`);
    if (!existsSync(priorPath)) {
      console.error(`skip ${scenario.name}: needs ${scenario.resumeFrom} captured first`);
      continue;
    }
  }

  process.stdout.write(`capturing ${scenario.name} ... `);
  const { stdout, stderr, code } = await runCapture(scenario, resumeId);

  if (!stdout.trim()) {
    console.log(`FAILED (exit ${code})`);
    if (stderr) console.error(stderr.slice(0, 500));
    continue;
  }

  const path = join(OUT_DIR, `${scenario.name}.ndjson`);
  writeFileSync(path, stdout, 'utf8');

  const sid = sessionIdOf(stdout);
  if (sid) captured.set(scenario.name, sid);

  const lines = stdout.split('\n').filter((l) => l.trim()).length;
  const hasResult = stdout.includes('"num_turns"');
  console.log(`${lines} lines, result=${hasResult ? 'yes' : 'NO'}, exit ${code}`);

  manifest.push({ name: scenario.name, lines, hasResult, note: scenario.note, real: true });
}

if (manifest.length) {
  writeFileSync(
    join(OUT_DIR, 'MANIFEST.json'),
    JSON.stringify({ capturedAt: new Date().toISOString(), cli: '2.1.241', fixtures: manifest }, null, 2),
    'utf8',
  );
}
console.log(`\nwrote ${manifest.length} fixture(s) to ${OUT_DIR}`);
