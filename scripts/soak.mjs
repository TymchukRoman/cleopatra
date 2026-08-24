#!/usr/bin/env node
/**
 * The uptime half of Phase 0's gate.
 *
 * "Survives a week of uptime" cannot be compressed — it is elapsed time. What can
 * be done is start the clock, and record enough that the claim is evidence rather
 * than a feeling: a health probe on an interval, appended to a JSONL log with the
 * gap since the last probe.
 *
 * The gap is the interesting column. A machine that slept shows up as a probe
 * gap far larger than the interval, which is exactly the failure D-01 warns about
 * — the digest that never arrives because a lid closed — and it is invisible in a
 * plain "still up" log.
 *
 * Usage:  node scripts/soak.mjs <port> [intervalSeconds]
 * Read:   node scripts/soak.mjs --report
 */
import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

const STATE_DIR = process.env.CLEOPATRA_STATE
  ?? join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'Cleopatra');
const LOG = join(STATE_DIR, 'soak.jsonl');

function report() {
  if (!existsSync(LOG)) {
    console.log('No soak log yet. Start one with: node scripts/soak.mjs <port>');
    return;
  }
  const lines = readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (lines.length === 0) { console.log('Soak log is empty.'); return; }

  const first = lines[0];
  const last = lines.at(-1);
  const spanMs = Date.parse(last.at) - Date.parse(first.at);
  const ok = lines.filter((l) => l.ok).length;
  const gaps = lines.filter((l) => l.gapMs && l.gapMs > l.intervalMs * 3);

  const days = spanMs / 86_400_000;
  console.log(`\nSoak report`);
  console.log(`  started      ${first.at}`);
  console.log(`  last probe   ${last.at}`);
  console.log(`  elapsed      ${days.toFixed(2)} days`);
  console.log(`  probes       ${lines.length} (${ok} healthy, ${lines.length - ok} failed)`);
  console.log(`  suspend gaps ${gaps.length}`);
  for (const g of gaps.slice(0, 5)) {
    console.log(`     ${g.at} — ${(g.gapMs / 60_000).toFixed(1)} min gap (machine likely slept)`);
  }
  console.log(
    days >= 7 && lines.length - ok === 0 && gaps.length === 0
      ? `\n  ✓ Phase 0's uptime gate is met.`
      : `\n  Gate not met yet — needs 7 days with no failed probes and no suspend gaps.`,
  );
}

if (process.argv.includes('--report')) {
  report();
  process.exit(0);
}

const port = Number(process.argv[2] ?? 8787);
const intervalMs = Number(process.argv[3] ?? 300) * 1000;

mkdirSync(dirname(LOG), { recursive: true });
console.log(`soaking http://127.0.0.1:${port} every ${intervalMs / 1000}s -> ${LOG}`);

/**
 * The gap is measured from the last probe on record, not from this process.
 *
 * Starting the clock at `Date.now()` hides the outage that matters most: the
 * soak itself stopping. It was found doing exactly that — the log went silent
 * for 8.6 hours, the script was restarted, and the report cheerfully said
 * "0 suspend gaps". That is the same blind spot this file exists to catch,
 * pointed at itself.
 */
let lastAt = (() => {
  try {
    const lines = readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean);
    const last = lines.at(-1);
    return last ? Date.parse(JSON.parse(last).at) : Date.now();
  } catch {
    return Date.now();   // no log yet: this is the first probe
  }
})();

async function probe() {
  const now = Date.now();
  const gapMs = now - lastAt;
  lastAt = now;

  let ok = false;
  let detail = '';
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(10_000) });
    ok = res.ok;
    detail = ok ? (await res.json()).bind?.health ?? '' : `status ${res.status}`;
  } catch (err) {
    detail = String(err instanceof Error ? err.message : err).slice(0, 120);
  }

  appendFileSync(LOG, `${JSON.stringify({ at: new Date(now).toISOString(), ok, gapMs, intervalMs, detail })}\n`);
}

await probe();
setInterval(() => { void probe(); }, intervalMs);
