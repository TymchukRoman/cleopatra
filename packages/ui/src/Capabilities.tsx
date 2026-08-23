import { useState, type ReactElement } from 'react';
import { api, type CapabilityReport, type Summary } from './api.js';

/**
 * Capability rows (Design §8, D-37).
 *
 * The whole job of this component is making an unconfigured Cleopatra read as
 * NEW rather than BROKEN: dimmed names, a plain sentence saying what each needs,
 * and no error styling anywhere for something nobody has set up yet.
 *
 * Secret values are write-only. They can be entered and replaced, never displayed
 * back — not even masked with a reveal (D-39).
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

function Orb({ state, label, detail }: { state: string; label: string; detail: string }): ReactElement {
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

function SetupGate({ onDone }: { onDone: () => void }): ReactElement {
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

function SignIn({ onDone }: { onDone: () => void }): ReactElement {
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

export function Capabilities({ caps, summary, onChanged }: {
  caps: CapabilityReport[]; summary: Summary; onChanged?: () => void;
}): ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState<string | null>(null);

  async function save(name: string): Promise<void> {
    await api.setSecret(name, value);
    setSaved(name);
    setValue('');
    setOpen(null);
    onChanged?.();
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

