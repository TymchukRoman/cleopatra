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

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...init });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error((await res.json().catch(() => ({ error: res.statusText }))).error ?? res.statusText);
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
  tool: string;
  text: string;
  buttons: { label: string; action: 'approve' | 'deny'; value: string }[];
  createdAt: string;
}

export const api = {
  approvals: () => json<{ approvals: Cartouche[] }>('/api/approvals'),
  decideApproval: (id: string, decision: 'approve' | 'deny') =>
    json<{ ok: true }>(`/api/approvals/${id}/${decision}`, { method: 'POST', body: JSON.stringify({}) }),
  tasks: () => json<{ tasks: TaskRow[] }>('/api/tasks'),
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

export interface ScheduledJob {
  name: string; description: string; expression: string; nextRun: string | null;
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

export const agenda = {
  jobs: () => json<{ jobs: ScheduledJob[]; paused: boolean; trackers: Tracker[] }>('/api/jobs'),
  memory: () => json<{ namespaces: MemoryNamespace[]; quarantined: number }>('/api/memory'),
  proposals: () => json<{ proposals: Proposal[] }>('/api/proposals'),
  decideProposal: (id: string, decision: 'approve' | 'reject') =>
    json<{ ok: true }>(`/api/proposals/${id}/${decision}`, { method: 'POST', body: JSON.stringify({}) }),
  reverts: () => json<{ reverts: RevertHandle[] }>('/api/reverts'),
  revert: (id: string) => json<{ ok: true }>(`/api/reverts/${id}`, { method: 'POST', body: JSON.stringify({}) }),
};

export interface LinkRecord {
  id: string; url: string; label: string | null; title: string;
  category: string; service: string; icon: string; classified: boolean; addedAt: string;
}

export const links = {
  list: () => json<{ links: LinkRecord[] }>('/api/links'),
  add: (url: string, label?: string) =>
    json<{ link: LinkRecord }>('/api/links', {
      method: 'POST',
      body: JSON.stringify({ url, ...(label ? { label } : {}) }),
    }),
  remove: (id: string) => json<{ ok: true }>(`/api/links/${id}`, { method: 'DELETE' }),
};

export interface ToolInputSpec {
  kind: 'file' | 'text' | 'number' | 'select';
  name: string;
  label: string;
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
}

export const tools = {
  list: () => json<{ tools: GeneratedTool[] }>('/api/tools'),
  create: (request: string) =>
    json<{ tool: GeneratedTool }>('/api/tools', { method: 'POST', body: JSON.stringify({ request }) }),
  run: (name: string, values: Record<string, unknown>) =>
    json<{ result: ToolRunResult }>(`/api/tools/${name}/run`, {
      method: 'POST', body: JSON.stringify({ values }),
    }),
  remove: (name: string) => json<{ ok: true }>(`/api/tools/${name}`, { method: 'DELETE' }),
  resultUrl: (name: string, runId: string) => `/api/tools/${name}/result/${runId}`,
};

export interface Project {
  id: string; name: string; root: string; addedAt: string;
}

export interface WorkflowStep {
  role: string; instruction: string; state: 'pending' | 'running' | 'done' | 'failed';
  output?: string; startedAt?: string; finishedAt?: string;
}

export interface WorkflowRecord {
  id: string; projectId: string; task: string;
  state: 'planning' | 'running' | 'done' | 'failed' | 'stopped';
  steps: WorkflowStep[]; stoppedBy: string | null; createdAt: string;
}

export const projects = {
  list: () => json<{ projects: Project[]; workflows: WorkflowRecord[] }>('/api/projects'),
  add: (root: string, name?: string) =>
    json<{ project: Project }>('/api/projects', {
      method: 'POST', body: JSON.stringify({ root, name }),
    }),
  remove: (id: string) => json<{ ok: true }>(`/api/projects/${id}`, { method: 'DELETE' }),
  work: (id: string, task: string) =>
    json<{ workflow: WorkflowRecord & { handoffs: number } }>(`/api/projects/${id}/work`, {
      method: 'POST', body: JSON.stringify({ task }),
    }),
};
