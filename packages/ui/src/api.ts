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
