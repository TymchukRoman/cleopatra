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

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...init });
  if (!res.ok) throw new Error((await res.json().catch(() => ({ error: res.statusText }))).error ?? res.statusText);
  return res.json() as Promise<T>;
}

export const api = {
  health: () => json<Health>('/api/health'),
  capabilities: () => json<{ capabilities: CapabilityReport[]; summary: Summary }>('/api/capabilities'),
  setPassword: (password: string) =>
    json<{ ok: true }>('/api/setup/password', { method: 'POST', body: JSON.stringify({ password }) }),
  setSecret: (name: string, value: string) =>
    json<{ ok: true }>('/api/secrets', { method: 'POST', body: JSON.stringify({ name, value }) }),
};
