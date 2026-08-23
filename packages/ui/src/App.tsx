import { useCallback, useEffect, useState } from 'react';
import { api, Unauthorized, type CapabilityReport, type Health, type Summary } from './api.js';

/**
 * The first-run Control UI (Design §8, D-36).
 *
 * The job of this screen is to make an unconfigured Cleopatra read as *new* rather
 * than *broken*. Nothing here uses error styling for a capability nobody has set up
 * yet — dimmed text and a plain sentence saying what it needs, and that is all.
 *
 * The one exception is the password step, which is genuinely mandatory: until it
 * exists the gateway binds loopback only and refuses the tailnet (D-41).
 */

const SECRET_LABELS: Record<string, { label: string; help: string }> = {
  'telegram.botToken': {
    label: 'Telegram bot token',
    help: 'Create a bot with @BotFather. Your numeric id comes from @userinfobot.',
  },
  'discord.botToken': {
    label: 'Discord bot token',
    help: 'From the Discord Developer Portal, under Bot → Token.',
  },
  'claude.token': {
    label: 'Claude token',
    help: 'Only needed if this machine is not already signed in to Claude Code.',
  },
  'storage.gitRemote': {
    label: 'Backup repository',
    help: 'Optional. A private git remote for encrypted backups — local-only works fine without it.',
  },
};

function Orb({ state, label, detail }: { state: string; label: string; detail: string }): React.ReactElement {
  return (
    <div className="orb-row">
      {/* Decorative: the state is written beside it, so nothing is colour-only. */}
      <div className="orb" data-state={state} aria-hidden="true" />
      <div>
        <div className="orb-state">{label}</div>
        <p className="orb-detail">{detail}</p>
      </div>
    </div>
  );
}

function SetupGate({ onDone }: { onDone: () => void }): React.ReactElement {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tooShort = password.length > 0 && password.length < 12;
  const mismatch = confirm.length > 0 && password !== confirm;
  const ready = password.length >= 12 && password === confirm && !busy;

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setPassword(password);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <>
      <Orb
        state="waiting"
        label="Waiting for you"
        detail="Set a password to unlock the dashboard. Until one exists, Cleopatra listens only on this machine and refuses remote access."
      />

      <form className="panel" onSubmit={submit}>
        <h2 className="panel-title">Set a dashboard password</h2>

        <label className="field">
          <span className="label">Password — at least 12 characters</span>
          <input
            type="password"
            value={password}
            autoComplete="new-password"
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={tooShort}
          />
        </label>

        <label className="field">
          <span className="label">Confirm password</span>
          <input
            type="password"
            value={confirm}
            autoComplete="new-password"
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={mismatch}
          />
        </label>

        <button className="btn" type="submit" disabled={!ready}>
          {busy ? 'Setting…' : 'Set password'}
        </button>

        {tooShort && <p className="error">Needs at least 12 characters.</p>}
        {mismatch && <p className="error">The two entries do not match.</p>}
        {error && <p className="error">{error}</p>}

        <p className="hint">
          This is the only thing Cleopatra requires before you can use her. Everything
          else — Claude, Telegram, Discord, backups — is optional and can be set up
          later, here or with <code>cleo secret set</code>.
        </p>
      </form>
    </>
  );
}

function SignIn({ onDone }: { onDone: () => void }): React.ReactElement {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.signIn(password);
      onDone();
    } catch {
      // One message whatever went wrong — never confirm which half was right.
      setError('Incorrect password.');
      setBusy(false);
    }
  }

  return (
    <>
      <Orb state="idle" label="Locked" detail="Sign in to see what Cleopatra has been doing." />
      <form className="panel" onSubmit={submit}>
        <h2 className="panel-title">Sign in</h2>
        <label className="field">
          <span className="label">Dashboard password</span>
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button className="btn" type="submit" disabled={!password || busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {error && <p className="error">{error}</p>}
        <p className="hint">
          Forgotten it? Remove the stored hash with <code>cleo secret rm ui.password</code>
          {' '}from this machine, then restart and set a new one.
        </p>
      </form>
    </>
  );
}

function Capabilities({ caps, summary }: { caps: CapabilityReport[]; summary: Summary }): React.ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState<string | null>(null);

  async function save(name: string): Promise<void> {
    await api.setSecret(name, value);
    setSaved(name);
    setValue('');
    setOpen(null);
  }

  return (
    <section className="panel">
      <h2 className="panel-title">
        What Cleopatra can do — {summary.ready} ready, {summary.unconfigured} not set up
      </h2>

      {caps.map((cap) => {
        const needs = cap.state.status === 'unconfigured' ? cap.state.needs : [];
        const secret = needs.find((n) => n in SECRET_LABELS);
        const meta = secret ? SECRET_LABELS[secret] : undefined;

        return (
          <div className="cap" key={cap.id} data-status={cap.state.status}>
            <span className="dot" data-status={cap.state.status} aria-hidden="true" />
            <div style={{ flex: 1 }}>
              <div className="cap-name">{cap.label}</div>
              {cap.state.status === 'unconfigured' && meta && (
                <div className="cap-note">{meta.help}</div>
              )}
              {cap.state.status === 'unconfigured' && !meta && (
                <div className="cap-note">Not set up yet.</div>
              )}
              {cap.state.status === 'degraded' && <div className="cap-note">{cap.state.reason}</div>}
              {cap.state.status === 'failed' && <div className="cap-note">{cap.state.reason}</div>}
              {saved === secret && <div className="cap-note">Saved. Reload to re-check.</div>}

              {secret && open === cap.id && (
                <div style={{ marginTop: 'var(--space-3)' }}>
                  <input
                    type="password"
                    value={value}
                    autoFocus
                    placeholder={meta?.label}
                    aria-label={meta?.label ?? secret}
                    onChange={(e) => setValue(e.target.value)}
                  />
                  <div style={{ marginTop: 'var(--space-3)', display: 'flex', gap: 'var(--space-2)' }}>
                    <button className="btn" type="button" disabled={!value} onClick={() => void save(secret)}>
                      Save
                    </button>
                    <button className="btn btn-quiet" type="button" onClick={() => setOpen(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {secret && open !== cap.id && (
                <button className="btn btn-quiet skip" type="button" onClick={() => setOpen(cap.id)}>
                  Connect {cap.label}
                </button>
              )}
            </div>
            <span className="cap-status">
              {cap.state.status === 'unconfigured' ? 'not set up' : cap.state.status}
            </span>
          </div>
        );
      })}
    </section>
  );
}

export function App(): React.ReactElement {
  const [health, setHealth] = useState<Health | null>(null);
  const [caps, setCaps] = useState<CapabilityReport[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  const load = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
      const c = await api.capabilities();
      setCaps(c.capabilities);
      setSummary(c.summary);
      setLocked(false);
      setError(null);
    } catch (err) {
      if (err instanceof Unauthorized) { setLocked(true); setError(null); return; }
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <div className="void" />
      <div className="grain" />
      <main className="shell">
        <header className="masthead">
          <h1 className="wordmark">Cleopatra</h1>
          <span className="tagline">
            {health ? (health.setupRequired ? 'first run' : 'ready') : 'connecting…'}
          </span>
        </header>

        {error && (
          <div className="panel">
            <h2 className="panel-title">Cannot reach the gateway</h2>
            <p className="cap-note">{error}</p>
            <p className="hint">Is it running? Start it with <code>cleo start</code>.</p>
          </div>
        )}

        {health?.setupRequired && <SetupGate onDone={() => void load()} />}

        {locked && !health?.setupRequired && <SignIn onDone={() => void load()} />}

        {health && !health.setupRequired && !locked && (
          <Orb
            state={summary?.failed ? 'failed' : 'idle'}
            label={summary?.failed ? 'Something is wrong' : 'Idle'}
            detail={
              summary?.failed
                ? 'One or more capabilities are failing. See below.'
                : 'Nothing running. Cleopatra is watching and will speak when there is something worth saying.'
            }
          />
        )}

        {health?.bind.health === 'amber' && !health.setupRequired && !locked && (
          <div className="banner">
            <h2 className="banner-title">
              {health.bind.restartPending ? 'Restart to finish' : 'Remote access is off'}
            </h2>
            <p className="cap-note">{health.bind.reason}</p>
          </div>
        )}

        {summary && caps.length > 0 && (
          <Capabilities
            // During first run the password has its own form above; listing it as a
            // capability too would ask the same thing twice on one screen.
            caps={health?.setupRequired ? caps.filter((c) => c.id !== 'ui.auth') : caps}
            summary={summary}
          />
        )}

        <p className="ops">
          {summary
            ? `${summary.ready} ready · ${summary.unconfigured} not set up · ${summary.failed} failed`
            : '—'}
          {health ? ` · bind ${health.bind.health}` : ''}
        </p>
      </main>
    </>
  );
}
