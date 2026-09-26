/**
 * A throwaway gateway with plausible data in it, for looking at the UI.
 *
 * Empty states are the easiest thing to get right and the least informative to
 * review: a table with no rows never shows you that the row is wrong. This fills
 * every surface with something realistic so a visual pass has something to see.
 *
 * Its own state directory and workspace, so it never touches the owner's
 * database or Library.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const port = Number(process.argv[2] ?? 8801);
// A throwaway gateway never draws on the owner's desktop (D-150).
process.env.CLEOPATRA_OVERLAYS_HEADLESS = '1';
// Nor asks a real model: a drafted workflow is the same one every time (D-151).
process.env.CLEOPATRA_AUTHOR_CANNED = '1';
const stateDir = mkdtempSync(join(tmpdir(), 'cleo-seed-'));
// Its own workspace too (round 3): a workflow that saves to the Library
// wrote into the owner's. Read when the gateway loads, so set before it does.
process.env.CLEOPATRA_WORKSPACE ??= join(stateDir, 'workspace');
const { Gateway } = await import('../packages/gateway/dist/gateway.js');
const { Store } = await import('../packages/gateway/dist/store/store.js');

// Something in the Library to look at (round 3): with a workspace of its
// own, the preview's Library was empty.
{
  const ws = process.env.CLEOPATRA_WORKSPACE;
  const put = (path, text) => { mkdirSync(join(ws, path, '..'), { recursive: true }); writeFileSync(join(ws, path), text); };
  put('notes/planning-2026-09-24.md', '# Planning\n\n- Ship the workflow author\n- Look at [[roadmap]] again\n');
  put('notes/roadmap.md', '# Roadmap\n\nFrom [[planning-2026-09-24]]: workflows, overlays, the Library.\n');
  put('reports/spend-september.csv', 'date,what,amount\n2026-09-01,hosting,12\n2026-09-08,domain,9\n2026-09-15,books,31\n');
  put('data/sensors.json', JSON.stringify({ living: { celsius: 21.4 }, office: { celsius: 23.1 } }, null, 2));
  put('workflows/top-songs/top-songs-2026-09-25-0800.md', '1. A song — An artist\n2. Another — Someone\n');
  put('workflows/top-songs/top-songs-2026-09-26-0800.md', '1. New one — Someone new\n2. A song — An artist\n');
  put('reports/chart.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
}

// Written straight into the store: the point is the shape of the screens, and
// driving twenty HTTP calls to get there would mostly test the HTTP calls.
const store = Store.open(join(stateDir, 'cleopatra.sqlite'));
const now = () => new Date().toISOString();

for (const link of [
  ['https://vercel.com/dashboard', 'Vercel dashboard', 'infra', 'Vercel', 'server'],
  ['https://neon.tech/app/projects', 'Neon', 'infra', 'Neon', 'server'],
  ['https://developer.mozilla.org/en-US/docs/Web/API/EPUB', 'EPUB on MDN', 'docs', 'MDN', 'book'],
  ['https://news.ycombinator.com/', 'Hacker News', 'social', 'Hacker News', 'people'],
  ['https://github.com/TymchukRoman', 'My GitHub', 'dev', 'GitHub', 'code'],
]) {
  store.upsertLink({
    id: randomUUID(), url: link[0], label: null, title: link[1],
    category: link[2], service: link[3], icon: link[4], classified: true,
  });
}
store.upsertLink({
  id: randomUUID(), url: 'https://intranet.example.internal/thing', label: null,
  title: 'intranet.example.internal', category: 'unsorted', service: 'intranet.example.internal',
  icon: 'globe', classified: false,
});

// A workflow with two host nodes that do nothing dangerous, so the screen has
// something to draw and something to run (D-149).
store.workflows.put({
  name: 'hello-twice', source: 'ui',
  spec: JSON.stringify({
    name: 'hello-twice', description: 'Says hello, then says it again.', inputs: [],
    nodes: [
      { id: 'start', kind: 'start', label: 'Start', position: { x: 0, y: 0 }, params: { trigger: { kind: 'manual' } } },
      { id: 'first', kind: 'shell', label: 'First hello', position: { x: 260, y: 0 }, params: { language: 'cmd', script: 'echo hello', timeoutSeconds: 30, onError: 'stop' } },
      { id: 'second', kind: 'shell', label: 'Second hello', position: { x: 520, y: 0 }, params: { language: 'cmd', script: 'echo hello again', timeoutSeconds: 30, onError: 'stop' } },
    ],
    edges: [{ from: 'start', port: 'out', to: 'first' }, { from: 'first', port: 'out', to: 'second' }],
    limits: { wallClockMinutes: 5 },
  }),
});

// Two overlays, one on the desktop and one kept closed (D-150).
store.overlays.create({
  title: 'Today',
  content: { kind: 'todo', items: [
    { id: 'r1', text: 'research tech', done: true },
    { id: 'r2', text: 'try to implement', done: false },
  ] },
});
store.overlays.create({
  title: 'PC temperature',
  content: { kind: 'metrics', rows: [{ label: 'CPU', value: '61 °C' }, { label: 'GPU', value: '55 °C' }] },
  open: false,
});

const conversationId = randomUUID();
store.createConversation({
  id: conversationId, title: 'Why is the import so slow?', surface: 'web',
  sessionKey: `chat:web:${conversationId}`,
});
store.appendMessage({
  conversationId, role: 'owner', text: 'Why does importing a 40MB EPUB take eleven minutes?',
});
store.appendMessage({
  conversationId, role: 'cleopatra',
  text: 'Because `parseChapters` is called once per chapter and re-reads the whole archive '
    + 'each time — so a 300-chapter book decompresses 40MB three hundred times.\n\n'
    + 'The fix is to open the zip once and pass the handle down. That is a small change to '
    + '`import/epub.ts` and it should take the eleven minutes to under twenty seconds.',
  meta: { turns: 4, tokens: 18_412, stoppedBy: 'end' },
});

const second = randomUUID();
store.createConversation({
  id: second, title: 'Boiler service — who did we use last year?', surface: 'web',
  sessionKey: `chat:web:${second}`,
});
store.appendMessage({ conversationId: second, role: 'owner', text: 'Who serviced the boiler last year?' });

for (const [state, source] of [
  ['done', 'channel:telegram'], ['done', 'webchat'], ['failed', 'job:digest'],
  ['running', 'webchat'], ['awaiting_approval', 'channel:telegram'], ['done', 'webchat'],
]) {
  const task = store.createTask({ source, payload: {} });
  if (state !== 'queued') {
    try {
      store.transition(task.id, 'routing');
      store.transition(task.id, 'running');
      if (state !== 'running') store.transition(task.id, state);
    } catch { /* the state machine refuses some of these; the rest still land */ }
  }
}

for (const entry of [
  ['host.exec', { command: 'npm test', exitCode: 0 }],
  ['link.add', { url: 'https://vercel.com/dashboard', category: 'infra' }],
  ['tool.run', { tool: 'csv_strip_empty', ok: true, durationMs: 812 }],
  ['backup.attempt', { pushed: true }],
]) {
  store.appendAudit({ taskId: null, action: entry[0], detail: entry[1] });
}

for (let day = 6; day >= 0; day--) {
  const at = new Date(Date.now() - day * 86_400_000).toISOString();
  for (let n = 0; n < [2, 5, 3, 8, 4, 9, 6][6 - day]; n++) {
    store.putActivity({
      id: randomUUID(), kind: ['chat', 'link.add', 'tool.run', 'job'][n % 4],
      label: ['Why is the import so slow?', 'Filing vercel.com', 'Running csv_strip_empty',
        'Morning digest'][n % 4],
      state: n % 7 === 3 ? 'failed' : 'done',
      detail: n % 7 === 3
        ? 'Stopped at its turn ceiling — it was still working. Ask again with more room.'
        : 'claude-opus-5 · 4 turns · 18,412 tokens · <$0.01',
      ref: null, steps: [],
      // A receipt, so the ledger shows what a run cost and why it went where it
      // did (D-08, D-49) rather than only that it happened.
      receipt: {
        engine: n % 5 === 2 ? 'local' : 'claude-subscription',
        model: n % 5 === 2 ? 'qwen3:14b' : 'claude-opus-5',
        effort: 'medium',
        why: n % 5 === 2
          ? 'Local engine selected by the owner.'
          : 'Judged to need several steps — standard tier.',
        turns: 4,
        tokens: 18_412,
        costUsd: n % 5 === 2 ? null : 0.0072,
        stoppedBy: n % 7 === 3 ? 'max_turns' : 'end',
      },
      taskId: null,
      createdAt: at, updatedAt: at,
    });
  }
}
store.putActivity({
  id: randomUUID(), kind: 'tool.generate', label: 'strip empty rows from a CSV',
  state: 'running', detail: null, ref: null,
  steps: [{ at: now(), text: 'Writing the program' }],
  receipt: null, taskId: null, createdAt: now(), updatedAt: now(),
});

store.putGeneratedTool({
  id: randomUUID(), name: 'csv_strip_empty',
  description: 'Removes rows from a CSV where the chosen column is empty.',
  language: 'python',
  inputs: [
    { kind: 'file', name: 'source', label: 'The CSV', accept: '.csv' },
    { kind: 'text', name: 'column', label: 'Which column must not be empty' },
    // An optional one, so the tool page shows both marks (issue 1).
    { kind: 'text', name: 'delimiter', label: 'Delimiter', optional: true },
    { kind: 'select', name: 'mode', label: 'What to do with the rest',
      options: ['drop', 'keep'], optional: true },
  ],
  code: 'import csv, sys\n\nwith open(sys.argv[1]) as f:\n    rows = list(csv.DictReader(f))\n'
    + 'kept = [r for r in rows if r.get(sys.argv[2])]\nprint(len(kept))\n',
  produces: 'file', createdAt: now(),
});

// A tier-3 approval, so the cartouche can be looked at. Persisted since the
// approvals table exists, which is the whole reason this is seedable at all.
store.putApproval({
  id: randomUUID(), taskId: randomUUID(), claudeSessionId: randomUUID(),
  tool: 'host_exec',
  payload: { command: 'npm install -g @vercel/cli' },
  rationale: 'You asked me to deploy the preview, and the Vercel CLI is not installed.',
  status: 'pending', wakingElapsedMs: 42 * 60 * 1000, decidedReason: null, createdAt: now(),
});
/**
 * A morning with something wrong (D-53).
 *
 * The attention band renders nothing when everything is healthy, which is right
 * and makes it invisible to a preview seeded only with success. These are the
 * three shapes it has to handle: a job that failed, a job that never ran, and a
 * watch that has quietly stopped working.
 */
// An automation that has run and said something, so the Jobs row has a result
// to show (D-57).
store.putCustomJob({
  name: 'weekly-summary', expression: '0 9 * * 1', prompt: 'Summarise the week.',
  enabled: true, createdAt: new Date().toISOString(),
  lastRunAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  lastResult: 'Three things moved: the boiler part shipped, the council replied about the permit, and nothing else needed you.',
  deliver: 'notify',
});

store.setSetting('job.lastError.backup', 'the remote refused the push: permission denied');
store.setSetting('job.lastRun.backup', new Date(Date.now() - 4 * 86_400_000).toISOString());
// Never run at all, so `overdue` is true without an error to explain it.
store.setSetting('job.lastRun.housekeeping', new Date(Date.now() - 30 * 86_400_000).toISOString());

store.close();

/**
 * The gateway starts *after* the seed, not before.
 *
 * Books that cache at construction — the approval book reads pending rows once,
 * at boot — cannot see a write made through a second handle afterwards. Seeding
 * first also exercises the thing that made approvals seedable at all: they are
 * restored from disk rather than living in a Map.
 */
await Gateway.start({ stateDir, port });

await fetch(`http://127.0.0.1:${port}/api/setup/password`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` },
  body: JSON.stringify({ password: 'preview-password' }),
});

console.log(`seeded preview on http://127.0.0.1:${port}  password: preview-password`);
console.log(`state: ${stateDir}`);
