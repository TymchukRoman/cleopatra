export interface CapabilityReport {
  id: string;
  label: string;
  state:
    | { status: 'ready' }
    // `setupHref` was removed — it pointed at routes that do not exist (D-55).
    | { status: 'unconfigured'; needs: string[] }
    | { status: 'degraded'; reason: string }
    | { status: 'failed'; reason: string };
  // `checkedAt` was removed — it timed the request, not the probe (D-59).
}

export interface Health {
  ok: boolean;
  setupRequired: boolean;
  bind: {
    health: 'green' | 'amber'; reason: string; tailscaleRefused: boolean; restartPending: boolean;
    /** Where she is listening. Loopback always; a tailnet address when on (D-57). */
    addresses?: string[];
  };
}

export interface Summary {
  ready: number; unconfigured: number; degraded: number; failed: number; healthy: boolean;
}

export class Unauthorized extends Error {
  constructor() { super('sign in required'); this.name = 'Unauthorized'; }
}

/**
 * A refusal that names the fields it is about.
 *
 * Carried rather than flattened into a sentence so a form can put each message
 * beside the input it belongs to. One unnamed "Missing input" above a four-field
 * form is the bug this exists to stop repeating.
 */
export class FieldErrors extends Error {
  constructor(message: string, readonly fields: Record<string, string>) {
    super(message);
    this.name = 'FieldErrors';
  }
}

export interface WorkflowProblem { node: string | null; field: string | null; message: string }

/** A workflow the gateway refused, with every problem keyed by node (D-149). */
export class WorkflowProblems extends Error {
  /** A stored workflow that no longer validates comes with its spec as stored (D-151). */
  constructor(message: string, readonly problems: WorkflowProblem[], readonly spec?: unknown) {
    super(message);
    this.name = 'WorkflowProblems';
  }
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  /**
   * Only claim a JSON body when there is one.
   *
   * This header used to be set on every request, and it broke **every
   * state-changing call that has no body** — thirteen of them: every delete
   * button in the product, plus Run now, Backup now and Sign out. Fastify
   * refuses a JSON content-type with nothing after it
   * (`FST_ERR_CTP_EMPTY_JSON_BODY`), so each one came back 400 and the button
   * appeared to do nothing at all.
   *
   * It had been worked around twice, per call, by sending `body: '{}'`. That is
   * why approvals kept working — which made the rest look like eleven unrelated
   * bugs rather than one.
   */
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...init?.headers,
    },
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText })) as
      { error?: string; fields?: Record<string, string> };
    const message = body.error ?? res.statusText;
    if (body.fields && Object.keys(body.fields).length > 0) {
      throw new FieldErrors(message, body.fields);
    }
    // A workflow refusal names its nodes (D-149); the editor pins each one.
    const problems = (body as { problems?: WorkflowProblem[] }).problems;
    if (Array.isArray(problems) && problems.length > 0) throw new WorkflowProblems(message, problems, (body as { spec?: unknown }).spec);
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export interface AuditEntry {
  taskId: string | null; action: string; detail: unknown; at: string;
}

export interface SecretInfo { name: string; setAt: string }

export interface Cartouche {
  id: string;
  title: string;
  tool: string;
  /** The exact payload, formatted for reading. Never a summary (D-11). */
  payload: string;
  rationale: string;
  expiry: string;
  buttons: { label: string; action: 'approve' | 'deny'; value: string }[];
  createdAt: string;
}

export const api = {
  approvals: () => json<{
    approvals: Cartouche[];
    /** What was already decided — the tier-3 audit trail (D-62). */
    decided?: { id: string; tool: string; status: string; decidedAt: string | null; reason: string | null }[];
  }>('/api/approvals'),
  decideApproval: (id: string, decision: 'approve' | 'deny') =>
    json<{ ok: true }>(`/api/approvals/${id}/${decision}`, { method: 'POST', body: JSON.stringify({}) }),
  stopTask: (id: string) =>
    json<{ ok: true }>(`/api/tasks/${id}/stop`, { method: 'POST', body: JSON.stringify({}) }),
  audit: () => json<{ entries: AuditEntry[] }>('/api/audit'),
  secrets: () => json<{ secrets: SecretInfo[] }>('/api/secrets'),
  /** Remove a stored credential. The value is never shown; this is how it goes. */
  removeSecret: (name: string) =>
    json<{ ok: true }>(`/api/secrets/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  /** How many browsers are signed in. A count, never the tokens (D-55). */
  sessions: () => json<{ active: number }>('/api/sessions'),
  /** Sign every browser out, including this one. */
  revokeSessions: () => json<{ ok: true; revoked: number }>('/api/sessions', { method: 'DELETE' }),
  /** What quiet hours are holding back. Empty is the ordinary case. */
  heldNotifications: () =>
    json<{ held: { id: string; kind: string; text: string; reason: string; heldAt: string }[] }>(
      '/api/notifications/held',
    ),
  health: () => json<Health>('/api/health'),
  capabilities: () => json<{
    capabilities: CapabilityReport[]; summary: Summary; reach: Reach;
  }>('/api/capabilities'),
  setPassword: (password: string) =>
    json<{ ok: true }>('/api/setup/password', { method: 'POST', body: JSON.stringify({ password }) }),
  signIn: (password: string) =>
    json<{ ok: true }>('/api/session', { method: 'POST', body: JSON.stringify({ password }) }),
  signOut: () => json<{ ok: true }>('/api/session', { method: 'DELETE' }),
  setSecret: (name: string, value: string) =>
    json<{ ok: true }>('/api/secrets', { method: 'POST', body: JSON.stringify({ name, value }) }),
};

export interface Preferences {
  timezone: string;
  /** Quiet until this instant, over the daily window. Empty is ordinary (D-72). */
  quietUntil: string;
  quietStart: string;
  quietEnd: string;
  digestHour: number;
  digestMinute: number;
}

export interface ServiceInfo {
  pid: number;
  port: number;
  startedAt: string | null;
  uptimeMs: number;
  node: string;
  logon: { available: boolean; registered: boolean; detail: string };
}

/**
 * The running process, and the two buttons that change it.
 *
 * `restart` and `stop` answer *before* they act, because the tab asking is
 * served by the process about to exit — so a 200 here means "she agreed to",
 * never "she has". Proof that a restart happened is a pid on `/api/health` that
 * differs from the one this returned; `awaitPid` is that wait.
 */
export const service = {
  get: () => json<ServiceInfo>('/api/service'),
  restart: () =>
    json<{ ok: true; pid: number; successor: number }>('/api/service/restart', {
      method: 'POST', body: '{}',
    }),
  stop: () =>
    json<{ ok: true; pid: number }>('/api/service/stop', { method: 'POST', body: '{}' }),
  setLogon: (enabled: boolean) =>
    json<{ ok: true; message: string; logon: ServiceInfo['logon'] }>('/api/service/logon', {
      method: 'POST', body: JSON.stringify({ enabled }),
    }),
};

/**
 * Polls health until something answers that is not `notPid`.
 *
 * The pid comparison is the point. "Health returned 200" is satisfied by a
 * dying predecessor answering one last request, which would clear the spinner
 * at the exact moment the restart had not happened.
 *
 * Deliberately fetches around `json()`: every failure here is expected — the
 * gateway is *supposed* to stop answering for a few seconds — and a 401 thrown
 * as `Unauthorized` mid-restart would bounce the owner to a sign-in screen for
 * a server that is merely absent.
 */
export async function awaitPid(
  notPid: number,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<number | null> {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const pollMs = opts.pollMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const body = await res.json() as { ok?: boolean; pid?: number };
        if (body.ok && typeof body.pid === 'number' && body.pid !== notPid) return body.pid;
      }
    } catch { /* she is down; that is the expected middle of a restart */ }
  }
  return null;
}

export const preferences = {
  get: () => json<{ preferences: Preferences }>('/api/preferences'),
  set: (p: Preferences) =>
    json<{ preferences: Preferences; note: string }>('/api/preferences', {
      method: 'PUT', body: JSON.stringify(p),
    }),
};

export interface ScheduledJob {
  name: string; description: string; expression: string; nextRun: string | null;
  /** False when this one is paused on its own (D-49). */
  enabled?: boolean;
  /** True for the two whose absence would break a promise made elsewhere. */
  essential?: boolean;
  custom?: boolean;
  lastRun?: string | null;
  lastError?: string | null;
  overdue?: boolean;
}

export interface Tracker {
  id: string; kind: 'reminder' | 'follow-up' | 'watch'; what: string; dueAt: string | null;
  /** Held without being deleted (D-60), and now visible as such (D-64). */
  paused?: boolean;
}

/** How one ended: `satisfied`, `cancelled`, or `fired` (D-64). */
export interface SettledTracker {
  id: string; kind: string; what: string; outcome: string | null; at: string;
}

/** An automation the owner wrote (D-49). */
export interface Automation {
  name: string;
  expression: string;
  prompt: string;
  enabled: boolean;
  createdAt: string;
  lastRunAt: string | null;
  lastResult: string | null;
  /** ISO when it runs once and stops. Null means recurring (D-60). */
  runAt?: string | null;
  /** A one-off that has already happened. Nothing will run it again (D-62). */
  ranAlready?: boolean;
  /** Which channel its answer goes to. Null means all of them (D-62). */
  channel?: 'telegram' | 'discord' | null;
  /** The schedule in words — a cron you cannot read is one you cannot check. */
  describes: string;
  /** Where the answer goes (D-49). */
  deliver?: 'notify' | 'artifact' | 'both';
}

/**
 * A watch, with how it has been getting on (D-49).
 *
 * `health` is computed by the gateway so every surface agrees on what counts as
 * broken — a watch failing for hours is silent in exactly the way a healthy one
 * is, and each screen deciding that for itself is how they end up disagreeing.
 */
export interface Watch {
  id: string;
  url: string;
  /** What it is waiting for, in the owner's terms. */
  watchingFor: string;
  mode: 'page' | 'phrase' | 'number' | 'feed';
  lastCheckedAt: string | null;
  /** Held without being deleted (D-60). */
  paused?: boolean;
  /** What it last saw, built from typed fields only (D-64). */
  lastValue?: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  createdAt: string;
  checks: number;
  fired: number;
  failed: number;
  health: 'ok' | 'new' | 'broken';
}

export interface Endpoint {
  name: string;
  url: string;
  method: string;
  description: string;
  createdAt: string;
  /** Null until checked; false means the last look failed (D-62). */
  reachable?: boolean | null;
  lastCheckedAt?: string | null;
}

export interface DigestRow {
  id: string;
  at: string;
  items: {
    priority: number; text: string; topic?: string;
    /** Present when the line is an estimate rather than a fact (D-128). */
    sure?: 'guess';
  }[];
  footer: string;
  /** True when there was genuinely nothing worth saying. Most mornings. */
  quiet: boolean;
  delivered: boolean;
}

export const digests = {
  /** Less of this topic in future mornings, or more (D-72). */
  feedback: (topic: string, signal: 1 | -1) =>
    json<{ ok: true }>('/api/digests/feedback', {
      method: 'POST', body: JSON.stringify({ topic, signal }),
    }),
  list: () => json<{ digests: DigestRow[] }>('/api/digests'),
};

export interface Pin {
  kind: 'watch' | 'link' | 'job' | 'tool' | 'artifact' | 'chat';
  label: string;
  /** Always a hash route — a pin cannot become an off-site link. */
  href: string;
}

/**
 * What the owner wants on Home (D-49).
 *
 * Server-side rather than `localStorage`: the dashboard is reachable over
 * Tailscale, and pins that lived only on the desktop would be missing from the
 * phone — which is the device Home matters most on.
 */
/**
 * The brief on coming back (D-72).
 *
 * `show` is false far more often than it is true — a short gap is not being
 * away, and nothing happening is not worth a panel.
 */
export interface AwayBrief {
  show: boolean;
  since: string | null;
  headline: string;
  lines: string[];
}

export const away = {
  get: () => json<{ brief: AwayBrief }>('/api/away'),
  /** Read it: stops the banner without waiting for some other write. */
  seen: () => json<{ ok: boolean }>('/api/away/seen', { method: 'POST' }),
};

/**
 * A shortlist she came back with instead of a decision (D-72).
 *
 * Deliberately no free-text field anywhere: it crossed the untrusted boundary
 * as a typed extract, and a "why I recommend this one" string would be a page
 * talking to the owner through her (Concerns §2).
 */
export interface OptionSet {
  id: string;
  question: string;
  options: { label: string; url: string | null; facts: { name: string; value: string }[] }[];
  chosen: number | null;
  declined: boolean;
  createdAt: string;
  decidedAt: string | null;
}

export const shortlists = {
  list: () => json<{ sets: OptionSet[] }>('/api/options'),
  /** `choice` null means none of them, which is an answer and not a cancel. */
  choose: (id: string, choice: number | null) =>
    json<{ set: OptionSet }>(`/api/options/${id}/choose`, {
      method: 'POST', body: JSON.stringify({ choice }),
    }),
};

/** A thing the owner has to do (ledger #132). */
export interface Todo {
  id: string;
  title: string;
  notes: string;
  priority: 'must' | 'should' | 'could';
  dueAt: string | null;
  /** The day you meant to do it — not when it is due (D-124). */
  doOn: string | null;
  estimateMinutes: number | null;
  status: 'open' | 'done' | 'dropped';
  createdAt: string;
  completedAt: string | null;
}

export const todos = {
  list: () => json<{ open: Todo[]; done: Todo[]; overdue: number }>('/api/todos'),

  /**
   * The end of the day, and the shape of the week (D-121 to D-124).
   *
   * It reports; it does not grade — no score, no percentage, no "only".
   */
  evening: () => json<{
    day: string;
    finished: Todo[]; slipped: Todo[]; tomorrow: Todo[]; said: string;
    estimates: { ratio: number; of: number; said: string } | null;
    week: { day: string; items: Todo[] }[];
    dates: { today: Todo[]; soon: Todo[]; tooLate: Todo[] };
  }>('/api/evening'),
  add: (input: Partial<Todo> & { title: string }) =>
    json<{ todo: Todo }>('/api/todos', { method: 'POST', body: JSON.stringify(input) }),
  update: (id: string, patch: Partial<Todo>) =>
    json<{ todo: Todo }>(`/api/todos/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  remove: (id: string) => json<{ ok: true }>(`/api/todos/${id}`, { method: 'DELETE' }),
};

export interface AutomationTemplate {
  id: string; name: string; about: string; expression: string; prompt: string;
  weight: 'light' | 'moderate';
}

/** Ready-made automations, so the answer to "write one" is not a blank page (D-80). */
export const automationTemplates = {
  list: () => json<{ templates: AutomationTemplate[]; installed: string[] }>(
    '/api/automations/templates'),
  install: (id: string, over?: { name?: string; expression?: string }) =>
    json<{ job: unknown; from: string }>(`/api/automations/templates/${id}`, {
      method: 'POST', body: JSON.stringify(over ?? {}),
    }),
};

/** Which panels Home draws, and in what order (D-91). */
export const homeLayout = {
  get: () => json<{ hidden: string[]; order: string[] }>('/api/home/layout'),
  put: (layout: { hidden: string[]; order: string[] }) =>
    json<{ hidden: string[]; order: string[] }>('/api/home/layout', {
      method: 'PUT', body: JSON.stringify(layout),
    }),
};

/** A passage kept out of something (ledger #116). */
export interface Highlight {
  id: string;
  sourceKind: string;
  sourceRef: string;
  text: string;
  note: string;
  box: number;
  retired: boolean;
  createdAt: string;
  /**
   * The passage as a question, when there is a fair one to ask (D-112).
   *
   * Null when nothing is worth blanking, and the passage is then simply shown
   * — which is what happened before there was a question at all.
   */
  asked: { shown: string; hidden: string } | null;
}

export const highlights = {
  /** The review queue: what is waiting to be seen again today. */
  due: () => json<{ due: Highlight[]; waiting: number; total: number }>('/api/highlights'),
  forSource: (kind: string, ref: string) =>
    json<{ highlights: Highlight[] }>(
      `/api/highlights?kind=${encodeURIComponent(kind)}&ref=${encodeURIComponent(ref)}`,
    ),
  add: (input: { sourceKind: string; sourceRef: string; text: string; note?: string }) =>
    json<{ highlight: Highlight }>('/api/highlights', {
      method: 'POST', body: JSON.stringify(input),
    }),
  /** `keep` waits longer next time; `retire` stops the queue without deleting. */
  answer: (id: string, verb: 'keep' | 'retire' | 'knew' | 'forgot') =>
    json<{ highlight: Highlight }>(`/api/highlights/${id}/${verb}`, { method: 'POST' }),
  remove: (id: string) => json<{ ok: true }>(`/api/highlights/${id}`, { method: 'DELETE' }),
};

/** A thought, onto today's page (D-72). Read back through `/api/daily`. */
export const daily = {
  add: (text: string) =>
    json<{ kept: true; path: string }>('/api/daily', {
      method: 'POST', body: JSON.stringify({ text }),
    }),
};

/** How the notes in the Library refer to each other (ledger #113). */
export interface NoteNode {
  name: string;
  exists: boolean;
  outgoing: string[];
  incoming: string[];
}

/** A note lots of others point at — what the collection is about (D-97). */
export interface Hub { name: string; incoming: number; outgoing: number }
/** A link written before its note, and never got back to (D-97). */
export interface BrokenLink { name: string; from: string[] }

export const notes = {
  graph: () => json<{
    notes: NoteNode[]; orphans: string[];
    hubs: Hub[]; broken: BrokenLink[]; files: number;
  }>('/api/notes/graph'),
  forNote: (name: string) =>
    json<{ note: NoteNode }>(`/api/notes/graph?note=${encodeURIComponent(name)}`),
};

/** A question a run stopped to ask (ledger #128). */
export interface Question {
  id: string;
  question: string;
  /** Hints, never the only allowed answers. */
  suggestions: string[];
  answer: string | null;
  declined: boolean;
  createdAt: string;
  answeredAt: string | null;
}

export const questions = {
  list: () => json<{ questions: Question[] }>('/api/questions'),
  answer: (id: string, answer: string) =>
    json<{ question: Question }>(`/api/questions/${id}/answer`, {
      method: 'POST', body: JSON.stringify({ answer }),
    }),
  decline: (id: string) =>
    json<{ question: Question }>(`/api/questions/${id}/answer`, {
      method: 'POST', body: JSON.stringify({ declined: true }),
    }),
};

/** One day of how the owner is doing (ledger #147-150). */
export interface Checkin {
  day: string;
  mood: number | null;
  energy: number | null;
  note: string;
  at: string;
}

export interface Reflection {
  enough: boolean;
  days: number;
  mood: number | null;
  energy: number | null;
  change: number | null;
  best: string | null;
  worst: string | null;
}

export const checkins = {
  get: () => json<{
    today: Checkin | null; answeredToday: boolean; streak: number;
    recent: Checkin[]; week: Reflection;
  }>('/api/checkins'),
  record: (input: { mood?: number; energy?: number; note?: string }) =>
    json<{ checkin: Checkin }>('/api/checkins', {
      method: 'POST', body: JSON.stringify(input),
    }),
};

/**
 * Where anything urgent would actually land (D-102).
 *
 * Never a claim about a phone: this machine cannot know whether the owner has
 * the app installed, and a false assurance about delivery is the one kind of
 * monitoring failure you discover by having missed something.
 */
export interface Reach {
  landing: string[];
  /** True when at least one of them leaves this machine. */
  elsewhere: boolean;
  said: string;
  /** Notifications in the last 30 days that arrived nowhere at all. */
  missed: number;
}

/**
 * Getting everything out (D-110).
 *
 * Markdown and CSV in a folder. No archive format and no viewer — the point is
 * that none of it needs Cleopatra to read.
 */
export const exports = {
  write: () => json<{ path: string; files: number }>('/api/export', { method: 'POST' }),
};

/** The morning, as something to listen to on a walk (D-101). */
export const briefing = {
  make: (minutes: number) =>
    json<{ path: string; minutes: number; said: string; leftOut: string[] }>(
      '/api/briefing', { method: 'POST', body: JSON.stringify({ minutes }) },
    ),
};

/** Not now, and what she raised that you never acted on (D-126, D-127, D-129). */
export const attention = {
  read: () => json<{
    snoozed: { topic: string; until: string }[];
    ignored: { topic: string; raised: number; since: string }[];
    looked: {
      todosFinished: number; passagesKept: number;
      mornings: number; quietMornings: number; said: string;
    };
  }>('/api/attention'),
  snooze: (topic: string, days: number) =>
    json<{ topic: string; until: string }>('/api/digest/snooze', {
      method: 'POST', body: JSON.stringify({ topic, days }),
    }),
  wake: (topic: string) =>
    json<{ ok: true }>(`/api/digest/snooze/${encodeURIComponent(topic)}`, { method: 'DELETE' }),
};

/** A plan waiting on the owner, before a long run spends the time (#123). */
export interface Plan {
  id: string;
  goal: string;
  steps: string[];
  status: string;
  createdAt: string;
}

export const plans = {
  list: () => json<{ plans: Plan[] }>('/api/plans'),
  /** `steps` carries the owner's edits — which is the entire point. */
  approve: (id: string, steps?: string[]) =>
    json<{ plan: Plan }>(`/api/plans/${id}/approve`, {
      method: 'POST', body: JSON.stringify(steps ? { steps } : {}),
    }),
  abandon: (id: string) =>
    json<{ plan: Plan }>(`/api/plans/${id}/abandon`, { method: 'POST' }),
};

/**
 * Which destinations the rail shows (owner-reported).
 *
 * Hidden means off the rail, never gone: ⌘K still finds them and `g x` still
 * goes there. Stored on the gateway rather than in this browser, so the choice
 * follows the owner to their phone.
 */
export const nav = {
  get: () => json<{ hidden: string[] }>('/api/nav'),
  set: (hidden: string[]) =>
    json<{ hidden: string[] }>('/api/nav', { method: 'PUT', body: JSON.stringify({ hidden }) }),
};

export const pins = {
  list: () => json<{ pins: Pin[] }>('/api/pins'),
  set: (next: Pin[]) =>
    json<{ pins: Pin[] }>('/api/pins', { method: 'PUT', body: JSON.stringify({ pins: next }) }),
};

export interface Artifact {
  path: string;
  name: string;
  kind: 'document' | 'table' | 'data' | 'image' | 'archive' | 'other';
  extension: string;
  bytes: number;
  modifiedAt: string;
  source: 'workspace' | 'tool-runs';
  /** One line about the contents — rows, lines, keys. */
  describes?: string;
}

/**
 * The Library (D-49).
 *
 * `open` hands the file to the operating system rather than rendering it here:
 * a viewer per format would be a lot of code, and every one of those viewers
 * would be a place where file content reaches a page holding a live session.
 */
export const library = {
  /** Reading a picture again, with whatever model is loaded now (D-115). */
  reread: (path: string, source: string) =>
    json<{ caption: string; text: string }>('/api/library/reread', {
      method: 'POST', body: JSON.stringify({ path, source }),
    }),
  /** The same document, kept twice (D-114). Candidates only — never removal. */
  duplicates: () => json<{
    duplicates: { paths: string[]; sure: 'certain' | 'maybe'; why: string }[];
  }>('/api/library/duplicates'),
  /**
   * Remove one artifact (D-58).
   *
   * The Library only grew: an automation delivering to it writes a file every
   * run, and nothing could remove one. Deliberately not a tool — this is the
   * owner's own tidy-up.
   */
  remove: (source: string, path: string) =>
    json<{ ok: true }>(
      `/api/library?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}`,
      { method: 'DELETE' },
    ),
  list: () => json<{ artifacts: Artifact[] }>('/api/library'),
  open: (artifact: { path: string; source: string }) =>
    json<{ opened: true }>('/api/library/open', {
      method: 'POST', body: JSON.stringify(artifact),
    }),
};

export const watches = {
  list: () => json<{ watches: Watch[] }>('/api/watches'),
  /** Try a spec against a page before committing to a watch (D-62). */
  tryWatch: (url: string, spec: unknown) =>
    json<{
      reachable: boolean; found: boolean; says: string | null;
      describes: string; reason?: string;
    }>('/api/watches/try', { method: 'POST', body: JSON.stringify({ url, spec }) }),
};

export const endpoints = {
  /** Try an address before registering it (D-68). A HEAD, and the status only. */
  try: (url: string) =>
    json<{
      answered: boolean; status?: number; ok?: boolean; reason?: string;
      /** Where it points now, when it answered a redirect (D-69). */
      moved?: string | true;
    }>(
      '/api/endpoints/try', { method: 'POST', body: JSON.stringify({ url }) },
    ),
  list: () => json<{ endpoints: Endpoint[] }>('/api/endpoints'),
  add: (e: { name: string; url: string; method: string; description: string }) =>
    json<{ endpoint: Endpoint }>('/api/endpoints', { method: 'POST', body: JSON.stringify(e) }),
  /** Removing one. The helper was here; the button was not, until D-62. */
  remove: (name: string) =>
    json<{ ok: true }>(`/api/endpoints/${encodeURIComponent(name)}`, { method: 'DELETE' }),
};

export const agenda = {
  jobs: () => json<{
    jobs: ScheduledJob[]; paused: boolean; trackers: Tracker[]; automations?: Automation[];
    /** She stops the digest herself after five unopened mornings (D-55). */
    digestPaused?: boolean;
    digestUnopened?: number;
    /** What was decided, and which way (D-64). */
    settledTrackers?: SettledTracker[];
    /** Kept addresses that no longer answer (D-64). */
    unreachable?: { links: number; endpoints: number };
  }>('/api/jobs'),
  addAutomation: (a: {
    name: string; prompt: string; expression: string;
    /** An instant, for work that happens once and then stops (D-60). */
    runAt?: string;
    /** One channel, or absent for all of them (D-62). */
    channel?: 'telegram' | 'discord';
    /** Where the answer goes: a chat message, a file in the Library, or both. */
    deliver?: 'notify' | 'artifact' | 'both';
  }) =>
    json<{ job: Automation }>('/api/automations', { method: 'POST', body: JSON.stringify(a) }),
  setAutomationEnabled: (name: string, enabled: boolean) =>
    json<{ ok: true }>(`/api/automations/${name}`, {
      method: 'PATCH', body: JSON.stringify({ enabled }),
    }),
  /** What an automation has said, run by run (D-64). */
  automationRuns: (name: string) =>
    json<{ runs: { at: string; result: string }[] }>(`/api/automations/${name}/runs`),
  /** Move a one-off that has not run yet (D-64). */
  rescheduleAutomation: (name: string, runAt: string) =>
    json<{ ok: true }>(`/api/automations/${name}`, {
      method: 'PATCH', body: JSON.stringify({ runAt }),
    }),
  setAutomationDelivery: (name: string, deliver: 'notify' | 'artifact' | 'both') =>
    json<{ ok: true }>(`/api/automations/${name}`, {
      method: 'PATCH', body: JSON.stringify({ deliver }),
    }),
  removeAutomation: (name: string) =>
    json<{ ok: true }>(`/api/automations/${name}`, { method: 'DELETE' }),
  setPaused: (paused: boolean) =>
    json<{ paused: boolean }>('/api/jobs/pause', {
      method: 'POST', body: JSON.stringify({ paused }),
    }),
  /** Pause a built-in, or change when it runs (D-49). */
  setJob: (name: string, change: { enabled?: boolean; expression?: string }) =>
    json<{ job: ScheduledJob }>(`/api/jobs/${name}`, {
      method: 'PATCH', body: JSON.stringify(change),
    }),
  runJob: (name: string) =>
    json<{ activity: Activity }>(`/api/jobs/${name}/run`, { method: 'POST' }),
  /** What belongs in the morning — on unless turned off (D-60). */
  digestSources: () =>
    json<{ sources: { followUps: boolean; activity: boolean } }>('/api/jobs/digest/sources'),
  setDigestSource: (name: 'followUps' | 'activity', on: boolean) =>
    json<{ ok: true }>('/api/jobs/digest/sources', {
      method: 'PATCH', body: JSON.stringify({ [name]: on }),
    }),
  /** What this morning would say, composed and not sent (D-60). */
  previewDigest: () => json<{
    items: { priority: number; text: string }[]; footer: string; quiet: boolean;
  }>('/api/jobs/digest/preview'),
  /** Start the mornings again after she stopped them for being unread (D-55). */
  resumeDigest: () => json<{ ok: true }>('/api/jobs/digest/resume', { method: 'POST' }),
  /** The thing happened — a follow-up's nudge is no longer needed (D-60). */
  dropTracker: (id: string) => json<{ ok: true }>(`/api/trackers/${id}`, { method: 'DELETE' }),
  /** Never mind. Stops it firing, and records that it was not satisfied. */
  cancelTracker: (id: string) =>
    json<{ ok: true }>(`/api/trackers/${id}?as=cancelled`, { method: 'DELETE' }),
  /** Not now — push a reminder out (D-62). */
  snoozeTracker: (id: string, minutes: number) =>
    json<{ ok: true }>(`/api/trackers/${id}`, {
      method: 'PATCH', body: JSON.stringify({ snoozeMinutes: minutes }),
    }),
  /** Hold one without destroying it — a site down for a week (D-60). */
  pauseTracker: (id: string, paused: boolean) =>
    json<{ ok: true }>(`/api/trackers/${id}`, {
      method: 'PATCH', body: JSON.stringify({ paused }),
    }),
  /**
   * Set a reminder, follow-up or watch by hand (D-49).
   *
   * `watchFor` says what a watch is waiting for. Omitted, it is the original
   * whole-page hash — which fires on adverts and datestamps, so the form offers
   * something better and this stays for the cases where "anything" is right.
   */
  addTracker: (t: {
    kind: string; what: string; dueAt?: string;
    watchFor?:
      | { mode: 'page' }
      | { mode: 'phrase'; op: 'appears' | 'disappears'; phrase: string }
      | { mode: 'number'; op: 'above' | 'below'; label?: string; threshold: number }
      | { mode: 'feed' }
      /** A new page appearing on the site, narrowed to a path (D-80). */
      | { mode: 'pages'; under?: string }
      /** Anything new anywhere for a search — the `what` is the query (D-82). */
      | { mode: 'search' };
  }) =>
    json<{ tracker: Tracker }>('/api/trackers', { method: 'POST', body: JSON.stringify(t) }),
};

export interface LinkRecord {
  id: string; url: string; label: string | null; title: string;
  category: string; service: string; icon: string; classified: boolean;
  addedAt: string;
  /** Null until checked; false means the last look failed (D-60). */
  reachable?: boolean | null;
  lastCheckedAt?: string | null;
  /** Times opened from the hub, and when last (round 2). */
  opens?: number;
  lastOpenedAt?: string | null;
  /**
   * The owner's own words (issue 4).
   *
   * Optional in the type because a gateway older than the tags column will not
   * send it, and every consumer must treat that as untagged rather than crash.
   */
  tags?: string[];
  /**
   * A copy Cleo kept of the page (D-109). Absent when none was taken — the
   * ages only; the text is its own request, because it is untrusted.
   */
  copy?: { at: string; words: number };
  /**
   * How long it takes to read (D-143). Present only where a copy was kept and
   * the words were actually counted — never a guess.
   */
  minutes?: number | null;
}

export const links = {
  /**
   * The kept copy of one page (D-109).
   *
   * Untrusted text on its own endpoint so that is impossible to forget. Shown,
   * never acted on: no tool reads it and it is absent from search.
   */
  copy: (id: string) => json<{
    copy: { title: string; text: string; words: number; at: string };
  }>(`/api/links/${id}/copy`),
  /** Point a kept link at a new address, keeping its tags and date (D-65). */
  retarget: (id: string, url: string) =>
    json<{ ok: true }>(`/api/links/${id}`, { method: 'PATCH', body: JSON.stringify({ url }) }),
  /** Check one kept link still resolves (D-60). */
  check: (id: string) =>
    json<{ reachable: boolean }>(`/api/links/${id}/check`, { method: 'POST' }),
  list: () => json<{ links: LinkRecord[] }>('/api/links'),
  /** Open these in the default browser from the gateway: a page may open only one window per click (round 2). */
  open: (ids: string[]) => json<{ opened: number; missing: string[] }>('/api/links/open', { method: 'POST', body: JSON.stringify({ ids }) }),
  /** Count an open made in the page itself, so links can be sorted by use. */
  opened: (id: string) => json<{ ok: true }>(`/api/links/${id}/opened`, { method: 'POST' }),
  /** The owner's correction of the model's guess. */
  setCategory: (id: string, category: string) =>
    json<{ ok: true }>(`/api/links/${id}/category`, { method: 'PATCH', body: JSON.stringify({ category }) }),
  /** A browser bookmark export or a pasted list, kept unsorted; folders become tags. */
  import: (text: string, tags?: string) =>
    json<{ added: number; skipped: number }>('/api/links/import', { method: 'POST', body: JSON.stringify({ text, ...(tags ? { tags } : {}) }) }),
  // Answers with the activity, not the link: filing involves a container and a
  // model, and the page follows it on the feed rather than holding the socket.
  add: (url: string, label?: string, tags?: string) =>
    json<{ activity: Activity }>('/api/links', {
      method: 'POST',
      body: JSON.stringify({
        url,
        ...(label ? { label } : {}),
        ...(tags?.trim() ? { tags } : {}),
      }),
    }),
  /** Retags without re-filing — a manual tag is something you think of later. */
  retag: (id: string, tags: string | string[]) =>
    json<{ ok: true }>(`/api/links/${id}`, {
      method: 'PATCH', body: JSON.stringify({ tags }),
    }),
  remove: (id: string) => json<{ ok: true }>(`/api/links/${id}`, { method: 'DELETE' }),
};

export interface ToolInputSpec {
  kind: 'file' | 'text' | 'number' | 'select';
  name: string;
  label: string;
  /** Absent means required — the same default the schema uses. */
  optional?: boolean;
  accept?: string;
  options?: string[];
}

export interface GeneratedTool {
  id: string; name: string; description: string;
  language: 'python' | 'node';
  inputs: ToolInputSpec[];
  code: string;
  produces: 'file' | 'text';
  createdAt: string;
}

export interface ToolRunResult {
  ok: boolean; runId: string; durationMs: number;
  text?: string; outputPath?: string; error?: string;
  fields?: Record<string, string>;
}

export const tools = {
  /**
   * Write a tool again under the same name (D-68).
   *
   * Its inputs and description could always be revised; its code could not, so
   * the fix for a near-miss was a second tool with a second name.
   */
  regenerate: (name: string, request: string) =>
    json<{ activity: Activity }>(`/api/tools/${name}/regenerate`, {
      method: 'POST', body: JSON.stringify({ request }),
    }),
  list: () => json<{ tools: GeneratedTool[] }>('/api/tools'),
  create: (request: string) =>
    json<{ activity: Activity }>('/api/tools', { method: 'POST', body: JSON.stringify({ request }) }),
  run: (name: string, values: Record<string, unknown>) =>
    json<{ result: ToolRunResult; activityId: string }>(`/api/tools/${name}/run`, {
      method: 'POST', body: JSON.stringify({ values }),
    }),
  remove: (name: string) => json<{ ok: true }>(`/api/tools/${name}`, { method: 'DELETE' }),
  /** Loosen a field, or reword one. Names and code are not editable here. */
  update: (name: string, patch: { inputs?: ToolInputSpec[]; description?: string }) =>
    json<{ tool: GeneratedTool }>(`/api/tools/${name}`, {
      method: 'PATCH', body: JSON.stringify(patch),
    }),
  resultUrl: (name: string, runId: string) => `/api/tools/${name}/result/${runId}`,
  /** The last run, kept by the server, for a page that did not start it (round 3). */
  last: (name: string) => json<{ result: (ToolRunResult & { at: string }) | null }>(`/api/tools/${name}/last`),
};

/** What a chat may be told to use (issue 3). Built from what actually exists. */
export interface RunOptionsCatalog {
  mode: string;
  engines: { id: string; label: string; state: string }[];
  models: { id: string; label: string }[];
  localModels: { id: string; label: string }[];
  efforts: { id: string; label: string }[];
  skills: { name: string; appliesTo: string[]; profile: string | null }[];
  tools: { profile: string; names: string[] }[];
}

/** What the owner picked. Every field optional; absent means auto. */
export interface RunOptionsChoice {
  engine?: string;
  model?: string;
  effort?: string;
  skills?: string[];
  tools?: string[];
}

export const runOptions = {
  get: () => json<RunOptionsCatalog>('/api/run-options'),
};

/**
 * A playbook the owner has written (D-72).
 *
 * `raw` is the file as typed, frontmatter included — an editor that showed the
 * parsed body would silently drop the `applies-to` line on every save.
 */
export interface SkillDoc {
  name: string;
  appliesTo: string[];
  profile: string | null;
  raw: string;
}

export const skills = {
  list: () => json<{ skills: SkillDoc[] }>('/api/skills'),
  save: (name: string, raw: string) =>
    json<{ skill: Omit<SkillDoc, 'raw'> }>(`/api/skills/${encodeURIComponent(name)}`, {
      method: 'PUT', body: JSON.stringify({ raw }),
    }),
  remove: (name: string) =>
    json<{ ok: true }>(`/api/skills/${encodeURIComponent(name)}`, { method: 'DELETE' }),
};

/** Which engine answers, and how much of the window is left (D-09 as amended). */
export interface EngineState {
  mode: string;
  engines: { id: string; label: string; state: string; spendsQuota: boolean }[];
  /** ollama as a service the owner can act on, not only observe. */
  ollama?: {
    url: string | null;
    reachable: boolean;
    installed: boolean;
    canStart: boolean;
    gaveUp: boolean;
  };
  quota: {
    windows: { type: string; status: string; resetsAt: number | null; isUsingOverage: boolean }[];
    /** Pressure worth saying. Present alongside headroom — nothing is blocked. */
    warning: string | null;
    /** True only when a window is genuinely spent. */
    blocked: boolean;
    reason: string | null;
  };
}

export const engine = {
  get: () => json<EngineState>('/api/engine'),
  /**
   * Start ollama, because the owner asked (D-51).
   *
   * The background loop does this on its own schedule and gives up after five
   * attempts; this ignores that. A person pressing a button has just done
   * something about whatever was wrong.
   */
  startOllama: () =>
    json<{ outcome: string; reachable: boolean }>('/api/engine/ollama/start', { method: 'POST' }),
  set: (mode: string) =>
    json<{ mode: string }>('/api/engine', { method: 'PUT', body: JSON.stringify({ mode }) }),
};

export interface Conversation {
  id: string; title: string; surface: string;
  sessionKey: string; messages: number; createdAt: string; updatedAt: string;
}

// ---- conversations -----------------------------------------------------------

export interface ChatMessage {
  id: string; conversationId: string;
  role: 'owner' | 'cleopatra';
  text: string;
  meta: {
    turns?: number; tokens?: number; stoppedBy?: string;
    profile?: string; notice?: string; error?: boolean;
    /** What the run did, in order. Already scrubbed by the gateway (issue 5). */
    transcript?: import('./Transcript.js').TranscriptEvent[];
  } | null;
  at: string;
}

export const conversations = {
  list: () => json<{ conversations: Conversation[] }>('/api/conversations'),
  get: (id: string) =>
    json<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/conversations/${id}`),
  create: () =>
    json<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST', body: JSON.stringify({}),
    }),
  /**
   * Split it and carry on differently (D-72).
   *
   * `through` names the message to split at, inclusive. Omitted means the whole
   * thing, which is "carry on from here, differently".
   */
  fork: (id: string, through?: string) =>
    json<{ conversation: Conversation }>(`/api/conversations/${id}/fork`, {
      method: 'POST', body: JSON.stringify(through ? { through } : {}),
    }),
  /** Keep this conversation as a document in the Library (D-62). */
  keep: (id: string) =>
    json<{ kept: true; path: string }>(`/api/conversations/${id}/keep`, { method: 'POST' }),
  rename: (id: string, title: string) =>
    json<{ ok: true }>(`/api/conversations/${id}`, {
      method: 'PATCH', body: JSON.stringify({ title }),
    }),
  remove: (id: string) => json<{ ok: true }>(`/api/conversations/${id}`, { method: 'DELETE' }),
};

// ---- activities: what is happening -------------------------------------------

export interface Activity {
  id: string;
  kind: 'chat' | 'tool.generate' | 'tool.run' | 'link.add' | 'backup' | 'job' | 'workflow';
  label: string;
  state: 'running' | 'done' | 'failed';
  detail: string | null;
  ref: string | null;
  steps: { at: string; text: string }[];
  /**
   * The task this narrates, when there is one.
   *
   * Present so a running card can offer to stop the work: `POST
   * /api/tasks/:id/stop` addresses a task, and without this the id never
   * reached the surface that wanted to use it.
   */
  taskId?: string | null;
  /**
   * What it cost and why it ran that way (D-08, D-49).
   *
   * Absent on anything that predates the receipt, and on work that never
   * involved a model at all.
   */
  receipt?: {
    engine: string;
    model: string;
    effort: string;
    /** The router's own sentence. */
    why: string;
    turns: number;
    tokens: number;
    /** Null on a local run, where the CLI's number is fiction. */
    costUsd: number | null;
    stoppedBy: string;
    /** Which profile it ran as — the D-02 boundary (D-60). */
    profile?: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export const activities = {
  list: () => json<{ activities: Activity[] }>('/api/activities'),
  backupNow: () => json<{ activity: Activity }>('/api/backup', { method: 'POST' }),

  /**
   * The live feed.
   *
   * `EventSource` reconnects on its own, which is what a dashboard left open
   * overnight needs and what a hand-rolled fetch loop would have to reinvent.
   */
  stream: (onActivity: (activity: Activity) => void): (() => void) => {
    const source = new EventSource('/api/activities/stream');
    source.onmessage = (event: MessageEvent<string>) => {
      try {
        onActivity(JSON.parse(event.data) as Activity);
      } catch { /* a frame we cannot read is not worth tearing the feed down for */ }
    };
    return () => source.close();
  },
};

/* ── workflows (D-149) ──────────────────────────────────────────────────── */

export interface WorkflowSummary {
  name: string; description: string; version: number; source: string; trigger: string; inputs: number;
  grants: { pending: string[]; refused: string[] };
  lastRun: { id: string; status: string; startedAt: string; endedAt: string | null } | null;
  updatedAt: string;
  /** Why it will not run, when its stored spec no longer validates. */
  problems?: string[];
  /** Whether a call to it returns only trusted content. */
  outputTrusted?: boolean;
  /** For one on a schedule: its automation, whether that is on, and when it next runs (round 3). */
  schedule?: { job: string; enabled: boolean; nextRun: string | null } | null;
}
export interface NodeResultView {
  ok: boolean; skipped: boolean; output: string; number: number | null; exitCode: number | null; file: string | null;
  untrusted: boolean; port: string | null; error: string | null; startedAt: string; endedAt: string;
  count?: number; outputs?: string[]; numbers?: number[]; lastIteration?: Record<string, NodeResultView>;
  /** Tries taken, when a node with retries took more than one. */
  attempts?: number;
}
export interface RunView {
  id: string; name: string; version: number; trigger: string; args: Record<string, string>;
  status: 'running' | 'done' | 'failed' | 'blocked' | 'awaiting-approval' | 'stopped';
  nodes: Record<string, NodeResultView>; error: string | null;
  awaitingNode: string | null; awaitingApprovalId: string | null; pausedMs: number; startedAt: string; endedAt: string | null;
  /** The node a live run is on; only the single-run route carries it. */
  currentNode?: string | null;
  /** Up to a node, or again from one. */
  plan?: { stopAfter?: string; from?: string; rerunOf?: string } | null;
}
export interface StoredWorkflowView {
  workflow: import('@cleo/shared').Workflow; version: number; source: string; createdAt: string; updatedAt: string;
  grants: { pending: string[]; refused: string[] }; trigger: string; lastRun: RunView | null;
}

/** A workflow drafted from a prompt (D-151), as the gateway keeps it while it is made. */
export interface DraftView {
  id: string;
  status: 'working' | 'ready' | 'failed' | 'stopped';
  kind: 'create' | 'change';
  workflow: string | null;
  prompt: string;
  steps: string[];
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  result: {
    ok: boolean;
    workflow: unknown;
    problems: WorkflowProblem[];
    assumptions: string[];
    endpoints: { name: string; url: string; description: string }[];
    changes: string[];
    rounds: number;
    engine: 'claude' | 'local';
  } | null;
}

/* ── overlays (D-150) ────────────────────────────────────────────────── */

export const overlays = {
  list: () => json<{ overlays: import('@cleo/shared').Overlay[]; available: boolean }>('/api/overlays'),
  create: (input: import('@cleo/shared').OverlayInput) =>
    json<{ overlay: import('@cleo/shared').Overlay }>('/api/overlays', { method: 'POST', body: JSON.stringify(input) }),
  update: (id: string, patch: Partial<Pick<import('@cleo/shared').Overlay, 'title' | 'content' | 'frame' | 'open'>>) =>
    json<{ overlay: import('@cleo/shared').Overlay }>(`/api/overlays/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  remove: (id: string) => json<{ ok: true }>(`/api/overlays/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export const workflows = {
  list: () => json<{ workflows: WorkflowSummary[] }>('/api/workflows'),
  get: (name: string) => json<StoredWorkflowView>(`/api/workflows/${name}`),
  /** `create` refuses a name that is taken (409) rather than replacing what is there. */
  put: (name: string, spec: unknown, create = false) =>
    json<{ workflow: import('@cleo/shared').Workflow; version: number; approvals: { id: string; payload: { node?: string } }[]; grants: { pending: string[]; refused: string[] } }>(
      `/api/workflows/${name}`, { method: 'PUT', body: JSON.stringify({ spec, source: 'ui', ...(create ? { create: true } : {}) }) }),
  remove: (name: string) => json<{ ok: true }>(`/api/workflows/${name}`, { method: 'DELETE' }),
  validate: (spec: unknown) => json<{ problems: WorkflowProblem[]; approvalsNeeded: string[] }>('/api/workflows/validate', { method: 'POST', body: JSON.stringify({ spec }) }),
  run: (name: string, args: Record<string, string>, opts: { stopAfter?: string } = {}) =>
    json<{ run: RunView; activityId: string }>(`/api/workflows/${name}/run`, { method: 'POST', body: JSON.stringify({ args, ...opts }) }),
  /** Again from a node of a finished run. */
  rerun: (runId: string, from: string) => json<{ run: RunView; activityId: string }>(`/api/workflow-runs/${runId}/rerun`, { method: 'POST', body: JSON.stringify({ from }) }),
  versions: (name: string) => json<{ versions: { version: number; source: string; savedAt: string }[] }>(`/api/workflows/${name}/versions`),
  /** What it saved to the Library, newest first (round 3). */
  files: (name: string) => json<{ files: Artifact[] }>(`/api/workflows/${encodeURIComponent(name)}/files`),
  version: (name: string, version: number) => json<{ version: number; workflow: import('@cleo/shared').Workflow | null; problems: WorkflowProblem[] }>(`/api/workflows/${name}/versions/${version}`),
  restore: (name: string, version: number) =>
    json<{ workflow: import('@cleo/shared').Workflow; version: number; approvals: { id: string; payload: { node?: string } }[] }>(`/api/workflows/${name}/versions/${version}/restore`, { method: 'POST' }),
  runs: (name: string) => json<{ runs: RunView[] }>(`/api/workflows/${name}/runs`),
  getRun: (id: string) => json<{ run: RunView }>(`/api/workflow-runs/${id}`),
  stop: (id: string) => json<{ ok: true }>(`/api/workflow-runs/${id}/stop`, { method: 'POST' }),
  output: (id: string, node: string) => json<{ output: string; file: string | null }>(`/api/workflow-runs/${id}/output/${node}`),
  schema: () => json<{ schema: unknown }>('/api/workflows/schema'),
  templates: () => json<{ templates: { id: string; title: string; about: string; workflow: unknown; endpoints?: { name: string; url: string; description: string }[] }[] }>('/api/workflows/templates'),
  /** Drafts from a prompt (D-151): start one, look again, stop it. Nothing is saved. */
  drafts: {
    start: (body: { prompt: string; name?: string; spec?: unknown }) =>
      json<{ draft: DraftView }>('/api/workflow-drafts', { method: 'POST', body: JSON.stringify(body) }),
    get: (id: string) => json<{ draft: DraftView }>(`/api/workflow-drafts/${encodeURIComponent(id)}`),
    /** The newest for this screen still being made, or ready and not yet opened. */
    latest: (workflow?: string) => json<{ draft: DraftView | null }>(`/api/workflow-drafts${workflow ? `?workflow=${encodeURIComponent(workflow)}` : ''}`),
    stop: (id: string) => json<{ ok: true }>(`/api/workflow-drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** Every workflow being made, or made and not yet saved (round 3). */
    all: () => json<{ drafts: DraftView[] }>('/api/workflow-drafts?all=1'),
    /** Saved, or not wanted: gone from the list. */
    dismiss: (id: string) => json<{ ok: true }>(`/api/workflow-drafts/${encodeURIComponent(id)}/dismiss`, { method: 'POST' }),
  },
};
