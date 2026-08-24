#!/usr/bin/env node
/**
 * Feature audit — asks whether the running app calls the code, not whether the
 * code passes its tests.
 *
 * The distinction has bitten three times: the channel adapters, the scheduler,
 * and tier-3 approvals were each fully built, fully tested, and unreachable from
 * `cleo start`. A unit test proves a module behaves; only the composition root
 * proves anything calls it.
 *
 * Three verdicts, and the middle one is the point:
 *
 *   WORKS    reachable from the gateway entrypoint, and probed live where it can be
 *   UNWIRED  the code exists and passes its tests, but nothing in the running
 *            app calls it — so the feature does not exist for a user
 *   SKIPPED  deliberately not set up (needs an account, a file, or elapsed time)
 *
 * Reachability alone is not enough and is the trap this file fell into once
 * already: `sched/schedule.ts` looked wired because `tiers/approvals.ts` imports
 * `inQuietHours` from it, while no `Cron` existed anywhere. Where the honest
 * question is "does anything CONSTRUCT this", it is asked directly.
 *
 * Usage: node scripts/audit.mjs [port]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PORT = Number(process.argv[2] ?? 8787);
const BASE = `http://127.0.0.1:${PORT}`;
const SRC = join(process.cwd(), 'packages', 'gateway', 'src');
const UI = join(process.cwd(), 'packages', 'ui', 'src');
const readUi = (p) => { try { return readFileSync(join(UI, p), 'utf8'); } catch { return ''; } };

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

/** Source of every file the app reaches — for "does anything actually call X" checks. */
const REACHABLE_SRC = [...REACHABLE].map(read).join('\n');
/**
 * Does anything actually CALL this?
 *
 * A plain substring, not a regex. Every pattern here is a literal call site like
 * `new Workflow(` — and escaping a paren through a shell, a Python rewrite and a
 * JS string literal produced three different wrong answers before this became a
 * substring check.
 */
const calls = (needle) => REACHABLE_SRC.includes(needle);

const results = [];
const add = (area, feature, verdict, detail) => results.push({ area, feature, verdict, detail });

function wired(area, feature, module, detail, extra) {
  // Reached AND, where one is given, actually invoked. Being imported for a type
  // is not being used.
  const ok = REACHABLE.has(module) && (extra === undefined || calls(extra));
  add(area, feature, ok ? 'WORKS' : 'UNWIRED',
    ok ? detail : `${module} exists and is tested, but nothing in the running app calls it.`);
  return ok;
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

/**
 * Every route the dashboard reads must be MOUNTED.
 *
 * Checked against the source rather than by probing, and the reason is worth
 * recording: the auth hook runs before routing, so an unauthenticated request to
 * a route that does not exist answers 401 exactly like one that does. A probe
 * here would have reported seven happy ticks for seven missing endpoints.
 */
const GATEWAY_SRC = read('gateway.ts');
for (const [name, path] of [
  ['Approvals', '/api/approvals'], ['Jobs', '/api/jobs'], ['Memory', '/api/memory'],
  ['Proposals', '/api/proposals'], ['Undo', '/api/reverts'], ['Tasks', '/api/tasks'],
  ['Audit', '/api/audit'], ['Steer', '/api/tasks/:id/steer'],
  ['Links', '/api/links'], ['Tools', '/api/tools'], ['Projects', '/api/projects'],
  ['Repos', '/api/repos'], ['Conversations', '/api/conversations'],
  ['Activities', '/api/activities'], ['Backup', '/api/backup'],
]) {
  const mounted = GATEWAY_SRC.includes(`'${path}'`);
  const res = mounted ? await probe(path.replace(/:id.*/, 'probe')) : { status: 0 };
  add('API', `${name} endpoint`, mounted ? 'WORKS' : 'UNWIRED',
    mounted ? `${path} mounted, answers ${res.status || 'n/a'}` : 'route is not mounted');
}

// ---- wiring checks --------------------------------------------------------

wired('Channels', 'Telegram adapter', 'channels/telegram.ts', 'started at boot; verified live');
add('Channels', 'Discord adapter', 'SKIPPED', 'wired identically to Telegram; no token by choice.');
wired('Channels', 'Allowlist gate', 'channels/gate.ts', 'runs before anything parses content');
wired('Channels', 'Slash commands', 'channels/commands.ts', 'dispatched before any model call');
wired('Channels', 'Inbound pipeline', 'channels/pipeline.ts', 'message -> task -> turn -> reply');
wired('Channels', 'Owner notifications', 'channels/notifier.ts', 'fan-out to every running channel',
  'new OwnerNotifier\(');
add('Channels', 'Voice transcription', 'SKIPPED', 'written and tested; needs a local whisper model.');

wired('Engine', 'One shared run path', 'agent/agent.ts', 'chat and channels use the same turn',
  'new Agent\(');
wired('Engine', 'Runner + ceilings', 'runner/run.ts', 'spawns claude, enforces turn/token/wall-clock');
wired('Engine', 'Toolset verification', 'runner/toolset.ts', 'aborts on an unexpected toolset');
wired('Engine', 'Model/effort router', 'router/router.ts', 'metadata-only routing');
wired('Engine', 'Quota governor', 'quota/governor.ts', 'admission checked before each run');
wired('Engine', 'Provider fallback', 'runner/fallback.ts', 'health tracked, degradation announced',
  'chooseProvider\(');
wired('Engine', 'Sub-agent selection', 'quality/subagents.ts', 'job profile picks the role and brief',
  'selectSubAgent\(');
wired('Engine', 'Skills library', 'quality/skills.ts', 'loaded at boot, assembled per profile',
  'new SkillLibrary\(');

wired('Tools', 'MCP bridge + run tokens', 'mcp/bridge.ts', 'per-run token bound to a profile');
wired('Tools', 'Tool registry + profiles', 'mcp/tools.ts', 'profile decides availability');
wired('Tools', 'Registered capabilities', 'mcp/register.ts', 'host_exec, workspace_*, notify_owner');
wired('Tools', 'Web fetch', 'mcp/fetch-tool.ts', 'fetch_page runs in cleo-fetch', 'new WebFetch\(');
wired('Tools', 'Web search', 'mcp/fetch-tool.ts', 'web_search returns titles and links only',
  "name: 'web_search'");
wired('Tools', 'Sandboxed exec', 'mcp/sandbox-exec.ts', 'sandbox_exec for untrusted data',
  'new SandboxExec\(');
wired('Tools', 'Extract boundary', 'mcp/extract.ts', 'strict at every depth, bounds preserved');
wired('Sandbox', 'Container runtime', 'sandbox/runtime.ts', 'one container per task, destroyed after');
add('Tools', 'Calendar', 'SKIPPED', 'client written and tested; no Google project by choice.');

wired('Safety', 'Danger classifier', 'tiers/danger.ts', 'tier-3 commands are refused');
wired('Safety', 'Host execution', 'tiers/host-exec.ts', 'command lines only, audited');
wired('Safety', 'Revert', 'tiers/revert.ts', 'tier-2 writes record a receipt', 'reverts.record');

wired('Memory', 'Layered namespaces', 'memory/memory-store.ts', 'profile/preferences/quarantine/episodic',
  'new MemoryStore\(');
wired('Memory', 'Sessions / resume', 'memory/sessions.ts', 'per-surface sessions, resumed by id',
  'new SessionModel\(');
wired('Memory', 'Time awareness', 'memory/time.ts', 'clock in every turn', 'timeContext\(');
wired('Memory', 'Review-gated proposals', 'memory/proposals.ts', 'remember() proposes, owner approves',
  'new ProposalBook\(');
wired('Memory', 'Dreaming', 'memory/dreaming.ts', 'weekly consolidation, at most one proposal',
  'dream\(');
wired('Memory', 'Context budgets', 'memory/context-budget.ts', 'per task type, quarantine ineligible',
  'assembleContext\(');

/**
 * The check reachability cannot answer. `sched/schedule.ts` is imported by
 * `tiers/approvals.ts` for quiet hours, so a naive reachability test calls it
 * wired while no cron exists anywhere.
 */
const anyCron = /new Cron\(/.test(REACHABLE_SRC);
add('Proactivity', 'Scheduler running', anyCron ? 'WORKS' : 'UNWIRED',
  anyCron ? 'cron jobs are constructed at boot'
    : 'croner primitives are tested but the app never constructs a Cron.');
wired('Proactivity', 'Morning digest', 'jobs/digest.ts', 'composed daily, skipped when empty',
  'composeDigest\(');
wired('Proactivity', 'Follow-ups / watches', 'jobs/followups.ts', 'heartbeat raises what is due',
  'new TrackerBook\(');
wired('Proactivity', 'Steerable runs', 'jobs/steering.ts', 'notes land at the next turn boundary',
  'new SteerableRun\(');
wired('Proactivity', 'Auto-pause', 'jobs/automations.ts', 'an unread digest stops itself',
  'shouldAutoPause\(');

wired('Engines', 'Engine profiles', 'engines/engine.ts', 'subscription untouched; others per-spawn',
  'new EngineRegistry\(');
wired('Engines', 'OmniRoute', 'engines/omniroute.ts', 'optional; degraded until a provider connects',
  'new OmniRoute\(');
wired('Engines', 'Local model', 'engines/local.ts', 'tool-less classification on ollama',
  'new LocalModel\(');
wired('Engines', 'Auto model choice', 'router/classifier.ts', 'local verdict, owner-authored text only',
  'classify\(');

wired('Links', 'Typed link extract', 'links/link-extract.ts', 'enum icon, no prose field');
wired('Links', 'Quick links', 'links/links.ts', 'fetch, classify, file; never lost', 'new LinkBook\(');

wired('Tools', 'Tool spec', 'tools-creator/spec.ts', 'declarative inputs, no markup');
wired('Tools', 'Tool generation', 'tools-creator/generate.ts', 'saved only when it parses',
  'new ToolGenerator\(');
wired('Tools', 'Sandboxed tool runs', 'tools-creator/execute.ts', 'tar in, base64 out, no network');
wired('Tools', 'Tools are MCP tools', 'tools-creator/registry.ts', 'granted to code-work only',
  'new GeneratedTools\(');

wired('Repos', 'Registered repositories', 'repos/repos.ts', 'explicit, confined, git or git init',
  'new RepoBook\(');
wired('Repos', 'Repo tools', 'repos/repo-tools.ts', 'same tier engine as host_exec',
  'registerRepoTools\(');
wired('Repos', 'Agent roles', 'agents/roles.ts', 'planner, coder, reviewer, tester');
wired('Repos', 'Multi-agent workflow', 'agents/workflow.ts', 'bounded handoffs, reported',
  'new Workflow\(');

wired('Storage', 'SQLite store', 'store/store.ts', 'single writer, migrations, audit ledger');
wired('Storage', 'Durable queue', 'queue/queue.ts', 'dedupe, retry, orphan recovery');
wired('Storage', 'Backup sync', 'sync/storage-sync.ts', 'nightly, encrypted; local-only is a mode',
  'resolveSync\(');
wired('Storage', 'Secret store', 'secrets/secret-store.ts', 'DPAPI-wrapped');

wired('Approvals', 'Cartouche renderer', 'channels/cartouche.ts', 'exact payload, Approve/Deny');
wired('Approvals', 'Delivery + decisions', 'agent/approval-flow.ts', 'card delivered, decided, resumed',
  'new ApprovalFlow\(');

// Is an approval ever CREATED? The audit's original sharpest finding.
const anyRequest = /approvals\.request\(/.test(read('mcp/register.ts'));
add('Approvals', 'Tier-3 raises an approval', anyRequest ? 'WORKS' : 'UNWIRED',
  anyRequest ? 'a dangerous command produces a cartouche'
    : 'ApprovalBook exists and the API is mounted, but nothing calls request().');

// Does approving actually run the thing?
const anyGrant = /consumeGrant\(/.test(read('mcp/register.ts'));
add('Approvals', 'Approving carries it out', anyGrant ? 'WORKS' : 'UNWIRED',
  anyGrant ? 'a one-shot grant on the exact payload is redeemed on retry'
    : 'approving marks the record and the command is refused again on retry.');

/**
 * ---- declared but never reached ------------------------------------------
 *
 * Everything above this line is a hand-written checklist, and a hand-written
 * checklist has exactly the failure mode you would expect: it audits what
 * somebody remembered to add to it.
 *
 * That is not hypothetical. `cleo-browser` shipped as a Dockerfile, an agent, a
 * container profile and a `network: 'broad'` entry, and nothing anywhere ran it.
 * The audit reported "0 built but unwired" the whole time, because it had no
 * line for the browser at all. A checklist cannot catch the thing nobody
 * thought to list.
 *
 * So these three sweeps are *derived*. Each takes a table the product already
 * declares — sandbox images, run profiles' tool lists, navigation destinations —
 * and asks whether anything reaches every entry. Adding a new image, tool or
 * screen puts it under audit automatically, including when the person adding it
 * forgets this file exists.
 */

/** Every sandbox image the spec declares must be run by something. */
const IMAGE_NAMES = [...read('sandbox/spec.ts').matchAll(/'(cleo-[a-z]+)':\s*\{/g)].map((m) => m[1]);
for (const image of IMAGE_NAMES) {
  const used = calls(`image: '${image}'`);
  add('Sandbox', `${image} is used`, used ? 'WORKS' : 'UNWIRED',
    used ? 'something in the running app runs this image'
      : `the image and its agent exist, but nothing in the running app runs it.`);
}

/** Every tool a profile offers must actually be defined. */
const PROFILE_TOOLS = new Set(
  [...read('mcp/tools.ts').matchAll(/tools:\s*\[([^\]]*)\]/gs)]
    .flatMap((m) => [...m[1].matchAll(/'([a-z_]+)'/g)].map((t) => t[1])),
);
const undefinedTools = [...PROFILE_TOOLS].filter((tool) => !calls(`name: '${tool}'`));
add('Tools', 'Every offered tool exists', undefinedTools.length === 0 ? 'WORKS' : 'UNWIRED',
  undefinedTools.length === 0
    ? `${PROFILE_TOOLS.size} tools offered by the profile table, all registered`
    : `offered but never defined: ${undefinedTools.join(', ')}`);

/**
 * Every navigation destination must render something.
 *
 * The other half of the same failure: a screen in the rail that renders nothing
 * is a dead link, and the one thing nobody clicks is the one nobody notices is
 * dead.
 */
const SHELL = readUi('Shell.tsx');
const DESTINATIONS = [...readUi('nav.ts').matchAll(/\{ id: '([a-z]+)'/g)].map((m) => m[1]);
const deadLinks = DESTINATIONS.filter((id) => !SHELL.includes(`view === '${id}'`));
add('UI', 'Every destination renders', deadLinks.length === 0 ? 'WORKS' : 'UNWIRED',
  deadLinks.length === 0
    ? `${DESTINATIONS.length} destinations, all wired to a view`
    : `in the rail but rendering nothing: ${deadLinks.join(', ')}`);

wired('Projects', 'Project workspaces', 'projects/projects.ts', 'repos, links, facts and chats in one place',
  'new ProjectBook\(');
wired('Projects', 'Project tools', 'projects/project-tools.ts', 'she can read and add to a project herself',
  'registerProjectTools\(');
wired('Continuity', 'Conversations kept', 'chat/chat.ts', 'transcript is the record, not the model’s memory',
  'chats.record\(');
wired('Continuity', 'Activity ledger', 'activity/activity.ts', 'work outlives the request that started it',
  'activities.run\(');
wired('Continuity', 'Live feed', 'activity/activity.ts', 'SSE, replayed on connect',
  "'/api/activities/stream'");
wired('Web', 'Browser', 'mcp/fetch-tool.ts', 'browse_page renders JavaScript, never authenticated',
  "name: 'browse_page'");

// ---- report ---------------------------------------------------------------

const GLYPH = { WORKS: '✓', UNWIRED: '○', SKIPPED: '·' };
let area = '';
console.log('\nCleopatra feature audit\n');
for (const r of results) {
  if (r.area !== area) { area = r.area; console.log(`  ${area}`); }
  console.log(`    ${GLYPH[r.verdict]} ${r.feature.padEnd(28)} ${r.detail}`);
}

const works = results.filter((r) => r.verdict === 'WORKS').length;
const skipped = results.filter((r) => r.verdict === 'SKIPPED').length;
const unwired = results.filter((r) => r.verdict === 'UNWIRED');
console.log(`\n  ${works} working · ${unwired.length} built but unwired · ${skipped} skipped\n`);

if (unwired.length) {
  console.log('  Unwired means: the code exists and passes its tests, but nothing in');
  console.log('  the running app calls it — so the feature does not exist for a user.\n');
  for (const r of unwired) console.log(`    ○ ${r.area} / ${r.feature}`);
  console.log('');
}
// exitCode rather than exit(): libuv asserts when the process is torn down with
// fetch handles still closing, and a crash at the end of a clean audit reads as
// a failure of the thing being audited.
process.exitCode = unwired.length > 0 ? 1 : 0;
