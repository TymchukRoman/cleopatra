export interface CapabilityReport {
  id: string;
  label: string;
  state:
    | { status: 'ready' }
    | { status: 'unconfigured'; needs: string[]; setupHref: string }
    | { status: 'degraded'; reason: string }
    | { status: 'failed'; reason: string };
  checkedAt: string;
}

export interface Health {
  ok: boolean;
  setupRequired: boolean;
  bind: { health: 'green' | 'amber'; reason: string; tailscaleRefused: boolean; restartPending: boolean };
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
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export interface TaskRow {
  id: string; state: string; source: string;
  attempts: number; createdAt: string; updatedAt: string;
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
  approvals: () => json<{ approvals: Cartouche[] }>('/api/approvals'),
  decideApproval: (id: string, decision: 'approve' | 'deny') =>
    json<{ ok: true }>(`/api/approvals/${id}/${decision}`, { method: 'POST', body: JSON.stringify({}) }),
  tasks: () => json<{ tasks: TaskRow[] }>('/api/tasks'),
  stopTask: (id: string) =>
    json<{ ok: true }>(`/api/tasks/${id}/stop`, { method: 'POST', body: JSON.stringify({}) }),
  audit: () => json<{ entries: AuditEntry[] }>('/api/audit'),
  secrets: () => json<{ secrets: SecretInfo[] }>('/api/secrets'),
  health: () => json<Health>('/api/health'),
  capabilities: () => json<{ capabilities: CapabilityReport[]; summary: Summary }>('/api/capabilities'),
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
}

export interface MemoryDocument {
  name: string; ok: boolean; content: string | null; reason: string | null;
}

export interface MemoryNamespace {
  name: 'profile' | 'preferences' | 'episodic';
  documents: MemoryDocument[];
}

export interface Proposal {
  id: string; namespace: string; name: string; diff: string; rationale: string;
}

export interface RevertHandle {
  id: string; describes: string; state: string; createdAt: string;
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
  consecutiveFailures: number;
  lastError: string | null;
  createdAt: string;
  checks: number;
  fired: number;
  failed: number;
  health: 'ok' | 'new' | 'broken';
}

export interface WatchCheck {
  at: string;
  outcome: string;
  detail: string | null;
}

export interface Endpoint {
  name: string;
  url: string;
  method: string;
  description: string;
  createdAt: string;
}

export type SearchKind =
  | 'link' | 'memory' | 'conversation' | 'activity'
  | 'tool' | 'automation' | 'watch' | 'audit' | 'task';

export interface SearchResult {
  kind: SearchKind;
  title: string;
  snippet: string;
  href: string | null;
  at: string;
}

/**
 * One query across everything the owner keeps (D-49).
 *
 * Its own group rather than a method on `api`, because it is a different kind
 * of thing: not a screen's data, but the way you get to any screen's data.
 */
export const find = {
  search: (query: string, kinds?: SearchKind[]) => {
    const params = new URLSearchParams({ q: query });
    if (kinds?.length) params.set('kinds', kinds.join(','));
    return json<{ results: SearchResult[]; query: string }>(`/api/search?${params}`);
  },
};

export interface DigestRow {
  id: string;
  at: string;
  items: { priority: number; text: string }[];
  footer: string;
  /** True when there was genuinely nothing worth saying. Most mornings. */
  quiet: boolean;
  delivered: boolean;
}

export const digests = {
  list: () => json<{ digests: DigestRow[] }>('/api/digests'),
};

export interface Pin {
  kind: 'watch' | 'link' | 'job' | 'project' | 'repo' | 'tool';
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
  list: () => json<{ artifacts: Artifact[] }>('/api/library'),
  open: (artifact: { path: string; source: string }) =>
    json<{ opened: true }>('/api/library/open', {
      method: 'POST', body: JSON.stringify(artifact),
    }),
};

export const watches = {
  list: () => json<{ watches: Watch[] }>('/api/watches'),
  history: (id: string) => json<{ history: WatchCheck[] }>(`/api/watches/${id}/history`),
};

export const endpoints = {
  list: () => json<{ endpoints: Endpoint[] }>('/api/endpoints'),
  add: (e: { name: string; url: string; method: string; description: string }) =>
    json<{ endpoint: Endpoint }>('/api/endpoints', { method: 'POST', body: JSON.stringify(e) }),
  remove: (name: string) => json<{ ok: true }>(`/api/endpoints/${name}`, { method: 'DELETE' }),
};

export const agenda = {
  jobs: () => json<{
    jobs: ScheduledJob[]; paused: boolean; trackers: Tracker[]; automations?: Automation[];
  }>('/api/jobs'),
  addAutomation: (a: {
    name: string; prompt: string; expression: string;
    /** Where the answer goes: a chat message, a file in the Library, or both. */
    deliver?: 'notify' | 'artifact' | 'both';
  }) =>
    json<{ job: Automation }>('/api/automations', { method: 'POST', body: JSON.stringify(a) }),
  setAutomationEnabled: (name: string, enabled: boolean) =>
    json<{ ok: true }>(`/api/automations/${name}`, {
      method: 'PATCH', body: JSON.stringify({ enabled }),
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
  dropTracker: (id: string) => json<{ ok: true }>(`/api/trackers/${id}`, { method: 'DELETE' }),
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
      | { mode: 'feed' };
  }) =>
    json<{ tracker: Tracker }>('/api/trackers', { method: 'POST', body: JSON.stringify(t) }),
  memory: () => json<{ namespaces: MemoryNamespace[]; quarantined: number }>('/api/memory'),
  writeProfile: (name: string, content: string) =>
    json<{ ok: true }>(`/api/memory/profile/${name}`, {
      method: 'PUT', body: JSON.stringify({ content }),
    }),
  proposals: () => json<{ proposals: Proposal[] }>('/api/proposals'),
  decideProposal: (id: string, decision: 'approve' | 'reject') =>
    json<{ ok: true }>(`/api/proposals/${id}/${decision}`, { method: 'POST', body: JSON.stringify({}) }),
  reverts: () => json<{ reverts: RevertHandle[] }>('/api/reverts'),
  revert: (id: string) => json<{ ok: true }>(`/api/reverts/${id}`, { method: 'POST', body: JSON.stringify({}) }),
};

export interface LinkRecord {
  id: string; url: string; label: string | null; title: string;
  category: string; service: string; icon: string; classified: boolean;
  projectId: string | null; addedAt: string;
  /**
   * The owner's own words (issue 4).
   *
   * Optional in the type because a gateway older than the tags column will not
   * send it, and every consumer must treat that as untagged rather than crash.
   */
  tags?: string[];
}

export const links = {
  list: (projectId?: string) =>
    json<{ links: LinkRecord[] }>(`/api/links${projectId ? `?projectId=${projectId}` : ''}`),
  // Answers with the activity, not the link: filing involves a container and a
  // model, and the page follows it on the feed rather than holding the socket.
  add: (url: string, label?: string, projectId?: string, tags?: string) =>
    json<{ activity: Activity }>('/api/links', {
      method: 'POST',
      body: JSON.stringify({
        url,
        ...(label ? { label } : {}),
        ...(projectId ? { projectId } : {}),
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

/** Which engine answers, and how much of the window is left (D-09 as amended). */
export interface EngineState {
  mode: string;
  engines: { id: string; label: string; state: string; spendsQuota: boolean }[];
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
  set: (mode: string) =>
    json<{ mode: string }>('/api/engine', { method: 'PUT', body: JSON.stringify({ mode }) }),
};

export interface Repo {
  id: string; name: string; root: string; addedAt: string;
}

export interface WorkflowStep {
  role: string; instruction: string; state: 'pending' | 'running' | 'done' | 'failed';
  output?: string; startedAt?: string; finishedAt?: string;
  assignmentId?: string;
  dependsOn?: string[];
  /** What the step actually did, for the chat-like session view (issue 2). */
  transcript?: import('./Transcript.js').TranscriptEvent[];
}

export interface WorkflowRecord {
  id: string; repoId: string; task: string;
  state: 'planning' | 'running' | 'done' | 'failed' | 'stopped';
  steps: WorkflowStep[]; stoppedBy: string | null; createdAt: string;
  updatedAt?: string;
  /**
   * Who was hired for this task, and why.
   *
   * Optional in the type because a gateway older than the crew does not send
   * them — and the page must render a session recorded before they existed
   * rather than throwing on a missing field.
   */
  crew?: string[];
  reason?: string;
}

/**
 * A folder that is not yet a repository comes back as a question rather than a
 * dead end, so the view can offer to make one instead of only reporting a no.
 */
export class NeedsRepository extends Error {
  constructor(message: string, readonly canInitialise: boolean) {
    super(message);
    this.name = 'NeedsRepository';
  }
}

async function addRepo(root: string, name?: string, initialise?: boolean): Promise<{ repo: Repo }> {
  const res = await fetch('/api/repos', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ root, name, initialise }),
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText })) as
      { error?: string; canInitialise?: boolean };
    if (typeof body.canInitialise === 'boolean') {
      throw new NeedsRepository(body.error ?? 'Not a repository.', body.canInitialise);
    }
    throw new Error(body.error ?? res.statusText);
  }
  return res.json() as Promise<{ repo: Repo }>;
}

export const repos = {
  list: () => json<{ repos: Repo[]; workflows: WorkflowRecord[] }>('/api/repos'),
  add: addRepo,
  remove: (id: string) => json<{ ok: true }>(`/api/repos/${id}`, { method: 'DELETE' }),
  work: (id: string, task: string) =>
    json<{ activity: Activity }>(`/api/repos/${id}/work`, {
      method: 'POST', body: JSON.stringify({ task }),
    }),
};

// ---- projects: the workspace -------------------------------------------------

export interface Project {
  id: string; name: string; summary: string; state: string;
  createdAt: string; updatedAt: string;
}

export interface ProjectFact {
  id: string; projectId: string; kind: string; title: string; body: string;
  source: 'owner' | 'cleopatra'; createdAt: string; updatedAt: string;
}

export interface Conversation {
  id: string; title: string; surface: string; projectId: string | null;
  sessionKey: string; messages: number; createdAt: string; updatedAt: string;
}

export interface ProjectPage {
  project: Project;
  repos: { id: string; name: string; root: string }[];
  links: LinkRecord[];
  facts: ProjectFact[];
  conversations: Conversation[];
  availableRepos: Repo[];
}

export const projects = {
  list: () => json<{ projects: Project[] }>('/api/projects'),
  page: (id: string) => json<ProjectPage>(`/api/projects/${id}`),
  create: (name: string, summary?: string) =>
    json<{ project: Project }>('/api/projects', {
      method: 'POST', body: JSON.stringify({ name, summary }),
    }),
  update: (id: string, patch: { name?: string; summary?: string; state?: string }) =>
    json<{ project: Project }>(`/api/projects/${id}`, {
      method: 'PATCH', body: JSON.stringify(patch),
    }),
  remove: (id: string) => json<{ ok: true }>(`/api/projects/${id}`, { method: 'DELETE' }),
  attachRepo: (id: string, repoId: string) =>
    json<{ ok: true }>(`/api/projects/${id}/repos`, {
      method: 'POST', body: JSON.stringify({ repoId }),
    }),
  detachRepo: (id: string, repoId: string) =>
    json<{ ok: true }>(`/api/projects/${id}/repos/${repoId}`, { method: 'DELETE' }),
  remember: (id: string, fact: { kind: string; title: string; body: string }) =>
    json<{ fact: ProjectFact }>(`/api/projects/${id}/facts`, {
      method: 'POST', body: JSON.stringify(fact),
    }),
  forget: (id: string, factId: string) =>
    json<{ ok: true }>(`/api/projects/${id}/facts/${factId}`, { method: 'DELETE' }),
};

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
  list: (projectId?: string) =>
    json<{ conversations: Conversation[] }>(
      `/api/conversations${projectId ? `?projectId=${projectId}` : ''}`,
    ),
  get: (id: string) =>
    json<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/conversations/${id}`),
  create: (projectId?: string) =>
    json<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST', body: JSON.stringify(projectId ? { projectId } : {}),
    }),
  rename: (id: string, title: string) =>
    json<{ ok: true }>(`/api/conversations/${id}`, {
      method: 'PATCH', body: JSON.stringify({ title }),
    }),
  remove: (id: string) => json<{ ok: true }>(`/api/conversations/${id}`, { method: 'DELETE' }),
};

// ---- activities: what is happening -------------------------------------------

export interface Activity {
  id: string;
  kind: 'chat' | 'tool.generate' | 'tool.run' | 'link.add' | 'workflow' | 'backup' | 'job';
  label: string;
  state: 'running' | 'done' | 'failed';
  detail: string | null;
  ref: string | null;
  projectId: string | null;
  steps: { at: string; text: string }[];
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
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityDay { day: string; count: number }

export const activities = {
  list: () =>
    json<{ activities: Activity[]; history: ActivityDay[] }>('/api/activities'),
  get: (id: string) => json<{ activity: Activity }>(`/api/activities/${id}`),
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
