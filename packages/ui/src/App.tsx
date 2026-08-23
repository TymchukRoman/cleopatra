import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { api, Unauthorized, type Health } from './api.js';
import { Orb } from './Orb.js';
import { Shell } from './Shell.js';

/**
 * The three states Cleopatra can be in before you can use her (D-36, D-41).
 *
 *   first run   no password exists — the one mandatory setup step
 *   locked      a password exists and this browser has no session
 *   running     the Control UI
 *
 * The ordering matters: setup is checked before auth, because on a fresh install
 * there is nothing to authenticate against, and bouncing someone to a sign-in form
 * they cannot possibly satisfy is a dead end.
 */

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
          <input type="password" value={password} autoComplete="new-password" autoFocus
                 aria-invalid={tooShort} onChange={(e) => setPassword(e.target.value)} />
        </label>

        <label className="field">
          <span className="label">Confirm password</span>
          <input type="password" value={confirm} autoComplete="new-password"
                 aria-invalid={mismatch} onChange={(e) => setConfirm(e.target.value)} />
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
          <input type="password" value={password} autoComplete="current-password" autoFocus
                 onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={!password || busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {error && <p className="error">{error}</p>}
        <p className="hint">
          Forgotten it? Remove the stored hash with <code>cleo secret rm ui.password</code>{' '}
          from this machine, then restart and set a new one.
        </p>
      </form>
    </>
  );
}

export function App(): ReactElement {
  const [health, setHealth] = useState<Health | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const probe = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
      setError(null);
      if (h.setupRequired) { setLocked(false); return; }
      // /api/health is open; /api/capabilities is not. Use it to test the session.
      await api.capabilities();
      setLocked(false);
    } catch (err) {
      if (err instanceof Unauthorized) { setLocked(true); setError(null); return; }
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => { void probe(); }, [probe]);

  const shellReady = health !== null && !health.setupRequired && !locked && !error;

  return (
    <>
      <div className="void" />
      <div className="grain" />

      {shellReady ? (
        <Shell onSignedOut={() => setLocked(true)} />
      ) : (
        <main className="shell">
          <header className="masthead">
            <h1 className="wordmark">Cleopatra</h1>
            <span className="tagline">
              {health ? (health.setupRequired ? 'first run' : locked ? 'locked' : 'ready') : 'connecting…'}
            </span>
          </header>

          {error && (
            <div className="panel">
              <h2 className="panel-title">Cannot reach the gateway</h2>
              <p className="cap-note">{error}</p>
              <p className="hint">Is it running? Start it with <code>cleo start</code>.</p>
            </div>
          )}

          {health?.setupRequired && <SetupGate onDone={() => void probe()} />}
          {locked && !health?.setupRequired && <SignIn onDone={() => void probe()} />}
        </main>
      )}
    </>
  );
}
