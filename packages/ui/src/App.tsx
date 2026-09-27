import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { api, Unauthorized, type Health } from './api.js';
import { HerCartouche, HER_NAME_READ } from './ui/marks.js';
import { Shell } from './Shell.js';
import { ErrorBoundary } from './ErrorBoundary.js';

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
      <p className="gate__lede">
        Set a password to unlock the dashboard. Until one exists Cleo listens only on
        this machine and refuses remote access.
      </p>
      <form className="clp-card gate__panel" onSubmit={submit}>
        <h2 className="gate__title">Set a dashboard password</h2>

        <label className="clp-field">
          <span className="clp-field__label">Password — at least 12 characters</span>
          <input className="clp-input" type="password" value={password} autoComplete="new-password" autoFocus
                 aria-invalid={tooShort} onChange={(e) => setPassword(e.target.value)} />
        </label>

        <label className="clp-field">
          <span className="clp-field__label">Confirm password</span>
          <input className="clp-input" type="password" value={confirm} autoComplete="new-password"
                 aria-invalid={mismatch} onChange={(e) => setConfirm(e.target.value)} />
        </label>

        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!ready}>
          {busy ? 'Setting…' : 'Set password'}
        </button>

        {tooShort && <p className="clp-field__error">Needs at least 12 characters.</p>}
        {mismatch && <p className="clp-field__error">The two entries do not match.</p>}
        {error && <p className="clp-field__error">{error}</p>}

        <p className="gate__hint">
          This is the only thing Cleo requires before you can use it. Everything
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
      {/* No orb here, deliberately. It had one, and the design-system commit
          deleted the component while leaving the call — so this screen threw a
          ReferenceError for anyone who was signed out.

          Bringing it back would need a state, and none of the five is true: the
          gateway is plainly running (it served this page), yet nothing about its
          actual state is knowable without a session. `offline` announced "the
          gateway is not answering" on a screen the gateway had just answered.
          The mark and the word "locked" already say what this screen is. */}
      <form className="clp-card gate__panel" onSubmit={submit}>
        <h2 className="gate__title">Sign in</h2>
        <label className="clp-field">
          <span className="clp-field__label">Dashboard password</span>
          <input className="clp-input" type="password" value={password} autoComplete="current-password" autoFocus
                 onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="clp-btn clp-btn--primary clp-btn--md" type="submit" disabled={!password || busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {error && <p className="clp-field__error">{error}</p>}
        <p className="gate__hint">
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

  // Opening the dashboard before the service was a dead end: the only way on
  // was a manual reload (UI audit B3). While the gateway cannot be reached it
  // is asked again, 2 s, 4 s, 8 s ... then every 30 s, and a button asks now.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!error) { setAttempt(0); return; }
    const timer = setTimeout(() => { setAttempt((a) => a + 1); void probe(); }, Math.min(30_000, 2_000 * 2 ** attempt));
    return () => clearTimeout(timer);
  }, [error, attempt, probe]);

  const shellReady = health !== null && !health.setupRequired && !locked && !error;

  return (
    <>
      {shellReady ? (
        // The views each have a boundary; this one catches the chrome itself
        // (the palette, the Make modal, the providers), which otherwise took the
        // whole page to white (UI audit B4).
        <ErrorBoundary where="dashboard">
          <Shell onSignedOut={() => setLocked(true)} />
        </ErrorBoundary>
      ) : (
        <main className="gate">
          {/* Her actual name, on the screen that says her name (D-77).
              These eleven signs are the ones on the Bankes obelisk, and reading
              them against the Greek on the same stone is what let Champollion
              establish, in 1822, that hieroglyphs were phonetic at all — a Greek
              royal name had no Egyptian word to borrow, so it had to be spelled
              out in sounds. This is the one place in the product with room for
              it, and the only place where it is the subject rather than an
              ornament on something else. */}
          <header className="gate__brand">
            <span className="gate__mark"><HerCartouche height={52} /></span>
            <h1 className="clp-brand gate__wordmark">Cleopatra</h1>
            <span className="clp-num gate__read" title={
              'The eleven signs above, in the transliteration Egyptologists use. '
              + 'The last is an egg, which is not a sound — it says the name '
              + 'belongs to a woman. ꜣ is aleph, and it is the vulture.'
            }>
              {HER_NAME_READ}
            </span>
            <span className="clp-caps">
              {health ? (health.setupRequired ? 'first run' : locked ? 'locked' : 'ready') : 'connecting…'}
            </span>
          </header>

          {error && (
            <div className="clp-alert clp-alert--danger" role="alert">
              <h2 className="clp-alert__title">Cannot reach the gateway</h2>
              <p className="gate__hint">{error}</p>
              <p className="gate__hint">Is it running? Start it with <code>cleo start</code>. This page keeps trying on its own.</p>
              <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm" onClick={() => void probe()}>Try again</button>
            </div>
          )}

          {health?.setupRequired && <SetupGate onDone={() => void probe()} />}
          {locked && !health?.setupRequired && <SignIn onDone={() => void probe()} />}
        </main>
      )}
    </>
  );
}
