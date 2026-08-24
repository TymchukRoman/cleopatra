/**
 * A throwaway gateway with plausible data in it, for looking at the UI.
 *
 * Empty states are the easiest thing to get right and the least informative to
 * review: a table with no rows never shows you that the row is wrong. This fills
 * every surface with something realistic so a visual pass has something to see.
 *
 * Its own state directory, so it never touches the owner's database.
 */
import { Gateway } from '../packages/gateway/dist/gateway.js';
import { Store } from '../packages/gateway/dist/store/store.js';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const port = Number(process.argv[2] ?? 8801);
const stateDir = mkdtempSync(join(tmpdir(), 'cleo-seed-'));

/** A real git repository, so Repos has something registered. */
const repoRoot = mkdtempSync(join(tmpdir(), 'cleo-seed-repo-'));
execFileSync('git', ['init', '--initial-branch=main'], { cwd: repoRoot, windowsHide: true });
writeFileSync(join(repoRoot, 'export.js'), 'export function toXlsx(rows) { return rows; }\n');

// Written straight into the store: the point is the shape of the screens, and
// driving twenty HTTP calls to get there would mostly test the HTTP calls.
const store = Store.open(join(stateDir, 'cleopatra.sqlite'));
const now = () => new Date().toISOString();

const projectId = randomUUID();
store.putProject({
  id: projectId, name: 'Novella',
  summary: 'The reading app — Vercel, Postgres, an import pipeline nobody likes.',
  state: 'active', createdAt: now(),
});
store.putProject({
  id: randomUUID(), name: 'The house',
  summary: 'Quotes, dates, and the boiler.', state: 'active', createdAt: now(),
});

const repoId = randomUUID();
store.putRepo({ id: repoId, name: 'novella-web', root: repoRoot, addedAt: now() });
store.linkRepoToProject(projectId, repoId);

for (const fact of [
  ['decision', 'Deploy target', 'Vercel, europe-west1. Chosen for the preview URLs.', 'owner'],
  ['risk', 'Import pipeline is single-threaded', 'A 40MB EPUB takes eleven minutes.', 'cleopatra'],
  ['contact', 'DNS is with Marek', 'Anything touching the apex record goes through them.', 'owner'],
]) {
  store.putProjectFact({
    id: randomUUID(), projectId, kind: fact[0], title: fact[1],
    body: fact[2], source: fact[3], createdAt: now(),
  });
}

for (const link of [
  ['https://vercel.com/dashboard', 'Vercel dashboard', 'infra', 'Vercel', 'server', projectId],
  ['https://neon.tech/app/projects', 'Neon', 'infra', 'Neon', 'server', projectId],
  ['https://developer.mozilla.org/en-US/docs/Web/API/EPUB', 'EPUB on MDN', 'docs', 'MDN', 'book', null],
  ['https://news.ycombinator.com/', 'Hacker News', 'social', 'Hacker News', 'people', null],
  ['https://github.com/TymchukRoman', 'My GitHub', 'dev', 'GitHub', 'code', null],
]) {
  store.upsertLink({
    id: randomUUID(), url: link[0], label: null, title: link[1],
    category: link[2], service: link[3], icon: link[4], classified: true, projectId: link[5],
  });
}
store.upsertLink({
  id: randomUUID(), url: 'https://intranet.example.internal/thing', label: null,
  title: 'intranet.example.internal', category: 'unsorted', service: 'intranet.example.internal',
  icon: 'globe', classified: false, projectId: null,
});

const conversationId = randomUUID();
store.createConversation({
  id: conversationId, title: 'Why is the import so slow?', surface: 'web',
  projectId, sessionKey: `chat:web:${conversationId}`,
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
  projectId: null, sessionKey: `chat:web:${second}`,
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
  ['memory.write', { namespace: 'profile', name: 'about-you', bytes: 412 }],
]) {
  store.appendAudit({ taskId: null, action: entry[0], detail: entry[1] });
}

for (let day = 6; day >= 0; day--) {
  const at = new Date(Date.now() - day * 86_400_000).toISOString();
  for (let n = 0; n < [2, 5, 3, 8, 4, 9, 6][6 - day]; n++) {
    store.putActivity({
      id: randomUUID(), kind: ['chat', 'link.add', 'tool.run', 'workflow'][n % 4],
      label: ['Why is the import so slow?', 'Filing vercel.com', 'Running csv_strip_empty',
        'novella-web: add a CSV export'][n % 4],
      state: n % 7 === 3 ? 'failed' : 'done',
      detail: n % 7 === 3
        ? 'Stopped at its turn ceiling — it was still working. Ask again with more room.'
        : 'claude-opus-5 · 4 turns · 18,412 tokens · <$0.01',
      ref: null, projectId: null, steps: [],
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
  state: 'running', detail: null, ref: null, projectId: null,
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
store.putApproval({
  id: randomUUID(), taskId: randomUUID(), claudeSessionId: randomUUID(),
  tool: 'repo_exec',
  payload: { repoId, repo: 'novella-web', command: 'git push --force origin main' },
  rationale: 'The reviewer asked for a rebase and the branch has diverged.',
  status: 'pending', wakingElapsedMs: 5 * 60 * 1000, decidedReason: null, createdAt: now(),
});

// A finished multi-agent run, so a repo page has a session to read.
store.putWorkflow({
  id: randomUUID(), repoId, task: 'Add a CSV export alongside the XLSX one',
  state: 'done', stoppedBy: null, createdAt: now(),
  crew: ['planner', 'coder', 'reviewer', 'tester'],
  reason: 'Several steps, and the result has to be run to be believed.',
  steps: [
    { role: 'evaluator', instruction: 'Add a CSV export', state: 'done',
      output: '{"crew":["planner","coder","reviewer","tester"],"reason":"Several steps."}' },
    { role: 'planner', instruction: 'Add a CSV export', state: 'done',
      output: 'export.js already has toXlsx. Add toCsv beside it and re-use the row shape.',
      transcript: [
        { type: 'tool_use', id: 't1', name: 'repo_list', input: { repoId } },
        { type: 'tool_result', id: 't1', isError: false, content: 'export.js\npackage.json' },
        { type: 'text', text: 'toXlsx is already here. The CSV one belongs beside it.' },
      ] },
    { role: 'coder', assignmentId: 'a', instruction: 'Write toCsv beside toXlsx.', state: 'done',
      output: 'Added toCsv to export.js. Joins on newlines; no quoting yet.',
      transcript: [
        { type: 'thinking', text: 'Reuse the row shape rather than inventing a second one.' },
        { type: 'tool_use', id: 't2', name: 'repo_write',
          input: { repoId, path: 'export.js', content: 'export function toCsv(rows) { … }' } },
        { type: 'tool_result', id: 't2', isError: false, content: '{"written":true,"overwrote":true}' },
      ] },
    { role: 'reviewer', instruction: 'Read the change for correctness.', state: 'done',
      output: 'Needs quoting for fields containing commas. Sending back.\nNEXT_ROLE: coder' },
    { role: 'coder', instruction: 'Add quoting for fields containing commas.', state: 'done',
      output: 'Quoting added.' },
    { role: 'tester', instruction: 'Run the suite.', state: 'done',
      output: 'Ran the suite. 41 passing. WORKFLOW_COMPLETE',
      transcript: [
        { type: 'tool_use', id: 't3', name: 'repo_exec',
          input: { repoId, command: 'npm test', why: 'confirm nothing else moved' } },
        { type: 'tool_result', id: 't3', isError: false, content: '41 passing (2.1s)' },
      ] },
  ],
});

/**
 * The run that used to lie.
 *
 * A planner wrote a plan, nobody carried it out, and the old code recorded this
 * as `done`. Seeded so the state that replaced it is visible on the page rather
 * than only in a test (issue 2).
 */
store.putWorkflow({
  id: randomUUID(), repoId, task: 'Rework the whole export pipeline',
  state: 'stopped', stoppedBy: 'no-work-done', createdAt: now(),
  crew: ['planner'],
  reason: 'I could not read the evaluation, so I used the default crew.',
  steps: [
    { role: 'evaluator', instruction: 'Rework the whole export pipeline', state: 'done',
      output: 'This one is large.' },
    { role: 'planner', instruction: 'Rework the whole export pipeline', state: 'done',
      output: 'Six steps, starting with splitting the writer from the formatter.' },
  ],
});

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
