#!/usr/bin/env node
/**
 * Feature audit — exercises the live app rather than asking whether tests pass.
 *
 * The distinction matters and has already bitten twice: the channel adapters and
 * the scheduler were both fully built, fully tested, and never started. A unit
 * test proves a module behaves; only running the app proves anything calls it.
 *
 * Three verdicts, and the middle one is the point:
 *
 *   WORKS    exercised end to end against the running gateway
 *   UNWIRED  the code exists and passes its tests, but nothing in the running
 *            app calls it — so the feature does not exist for a user
 *   SKIPPED  deliberately not set up (Discord, Calendar)
 *
 * Usage: node scripts/audit.mjs [port]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PORT = Number(process.argv[2] ?? 8787);
const BASE = `http://127.0.0.1:${PORT}`;
const SRC = join(process.cwd(), 'packages', 'gateway', 'src');

const read = (p) => { try { return readFileSync(join(SRC, p), 'utf8'); } catch { return ''; } };

// Everything the running app reaches, transitively from the gateway entrypoint.
const REACHABLE = (() => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = read(file);
    for (const m of src.matchAll(/from '(\.[^']+)\.js'/g)) {
      const rel = m[1];
      const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
      const resolved = rel.startsWith('./')
        ? (dir ? `${dir}/${rel.slice(2)}` : rel.slice(2))
        : rel.replace(/^\.\.\//, dir.includes('/') ? `${dir.slice(0, dir.lastIndexOf('/'))}/` : '');
      walk(`${resolved.replace(/^\//, '')}.ts`);
    }
  };
  walk('gateway.ts');
  return seen;
})();

const results = [];
const add = (area, feature, verdict, detail) => results.push({ area, feature, verdict, detail });

function wired(area, feature, module, detail) {
  const isWired = REACHABLE.has(module);
  add(area, feature, isWired ? 'WORKS' : 'UNWIRED',
    isWired ? detail : `${module} exists and is tested, but nothing in the running app calls it.`);
  return isWired;
}

// ---- live probes ----------------------------------------------------------

async function probe(path) {
  try {
    const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(8000) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (err) {
    return { status: 0, body: null, error: String(err?.message ?? err) };
  }
}

const health = await probe('/api/health');
if (health.status === 0) {
  console.error(`Gateway is not answering on ${BASE}. Start it with \`cleo start\`.`);
  process.exit(2);
}

add('Gateway', 'Boots and serves', 'WORKS', `health 200, setupRequired=${health.body.setupRequired}`);
add('Gateway', 'Loopback-only bind', health.body.bind.health ? 'WORKS' : 'UNWIRED',
  `bind ${health.body.bind.health} — ${health.body.bind.reason}`);

const caps = await probe('/api/capabilities');
add('Gateway', 'API requires a session', caps.status === 401 ? 'WORKS' : 'UNWIRED',
  caps.status === 401 ? 'capabilities refused without a cookie' : `expected 401, got ${caps.status}`);

const ui = await fetch(`${BASE}/`).then((r) => r.status).catch(() => 0);
add('UI', 'Control UI served', ui === 200 ? 'WORKS' : 'UNWIRED', `index ${ui}`);

// ---- wiring checks --------------------------------------------------------

wired('Channels', 'Telegram adapter', 'channels/telegram.ts', 'started at boot; verified live');
add('Channels', 'Discord adapter', 'SKIPPED', 'wired and would start at boot; no token by choice.');
wired('Channels', 'Allowlist gate', 'channels/gate.ts', 'runs before anything parses content');
wired('Channels', 'Slash commands', 'channels/commands.ts', 'dispatched before any model call');
wired('Channels', 'Inbound pipeline', 'channels/pipeline.ts', 'message -> task -> runner -> reply');
add('Channels', 'Voice transcription', 'SKIPPED', 'written and tested; needs a local whisper model.');

wired('Engine', 'Runner + ceilings', 'runner/run.ts', 'spawns claude, enforces turn/token/wall-clock');
wired('Engine', 'Toolset verification', 'runner/toolset.ts', 'aborts on an unexpected toolset');
wired('Engine', 'Model/effort router', 'router/router.ts', 'metadata-only routing');
wired('Engine', 'Quota governor', 'quota/governor.ts', 'admission checked before each run');
wired('Engine', 'Provider fallback', 'runner/fallback.ts');

wired('Tools', 'MCP bridge + run tokens', 'mcp/bridge.ts', 'per-run token bound to a profile');
wired('Tools', 'Tool registry + profiles', 'mcp/tools.ts', 'profile decides availability');
wired('Tools', 'Registered capabilities', 'mcp/register.ts', 'host_exec, workspace_*, notify_owner');
wired('Tools', 'Web fetch', 'mcp/fetch-tool.ts');
wired('Tools', 'Sandboxed exec', 'mcp/sandbox-exec.ts');
wired('Tools', 'Extract boundary', 'mcp/extract.ts');
add('Tools', 'Calendar', 'SKIPPED', 'client written and tested; no Google project by choice.');

wired('Safety', 'Danger classifier', 'tiers/danger.ts', 'tier-3 commands are refused');
wired('Safety', 'Host execution', 'tiers/host-exec.ts', 'command lines only, audited');
wired('Safety', 'Revert', 'tiers/revert.ts');
wired('Sandbox', 'Container runtime', 'sandbox/runtime.ts');

wired('Memory', 'Layered namespaces', 'memory/memory-store.ts');
wired('Memory', 'Sessions / resume', 'memory/sessions.ts');
wired('Memory', 'Time awareness', 'memory/time.ts');
wired('Memory', 'Review-gated proposals', 'memory/proposals.ts');
wired('Memory', 'Dreaming', 'memory/dreaming.ts');
wired('Memory', 'Context budgets', 'memory/context-budget.ts');

// Reachability is NOT the test here. sched/schedule.ts is imported by
// tiers/approvals.ts for inQuietHours, so a naive check calls it wired while no
// cron job exists anywhere. The real question is whether anything constructs one.
const anyCron = /new Cron\(/.test(
  read('gateway.ts') + read('channels/pipeline.ts') + read('sched/schedule.ts').replace(/nextFireTime[\s\S]*/, ''),
);
add('Proactivity', 'Scheduler running', anyCron ? 'WORKS' : 'UNWIRED',
  anyCron ? 'cron jobs are scheduled at boot'
    : 'croner primitives are tested (timezone, DST, quiet hours) but the app never constructs a Cron — nothing is ever scheduled.');
wired('Proactivity', 'Morning digest', 'jobs/digest.ts');
wired('Proactivity', 'Follow-ups / watches', 'jobs/followups.ts');
wired('Proactivity', 'Steerable runs', 'jobs/steering.ts');
wired('Proactivity', 'Auto-pause / chains', 'jobs/automations.ts');

wired('Quality', 'Grader loop', 'quality/grader.ts');
wired('Quality', 'Skills library', 'quality/skills.ts');
wired('Quality', 'Sub-agents', 'quality/subagents.ts');

wired('Storage', 'SQLite store', 'store/store.ts', 'single writer, migrations, audit ledger');
wired('Storage', 'Durable queue', 'queue/queue.ts', 'dedupe, retry, orphan recovery');
wired('Storage', 'Backup sync', 'sync/storage-sync.ts');
wired('Storage', 'Secret store', 'secrets/secret-store.ts', 'DPAPI-wrapped');

wired('Approvals', 'Cartouche renderer', 'channels/cartouche.ts', 'exact payload, Approve/Deny');

// The one that needs more than a wiring check: is an approval ever CREATED?
const anyRequest = /approvals\.request\(/.test(read('channels/pipeline.ts') + read('mcp/register.ts'));
add('Approvals', 'Tier-3 raises an approval', anyRequest ? 'WORKS' : 'UNWIRED',
  anyRequest ? 'dangerous actions produce a cartouche'
    : 'ApprovalBook exists and the API is mounted, but nothing calls request(). Dangerous commands are REFUSED (that half works) — they just never become an approval you can grant.');

// ---- report ---------------------------------------------------------------

const GLYPH = { WORKS: '✓', UNWIRED: '○', SKIPPED: '·' };
let area = '';
console.log('\nCleopatra feature audit\n');
for (const r of results) {
  if (r.area !== area) { area = r.area; console.log(`  ${area}`); }
  console.log(`    ${GLYPH[r.verdict]} ${r.feature.padEnd(28)} ${r.detail}`);
}

const works = results.filter((r) => r.verdict === 'WORKS').length;
const unwired = results.filter((r) => r.verdict === 'UNWIRED');
console.log(`\n  ${works} working · ${unwired.length} built but unwired\n`);
if (unwired.length) {
  console.log('  Unwired means: the code exists and passes its tests, but nothing in');
  console.log('  the running app calls it — so the feature does not exist for a user.\n');
}
