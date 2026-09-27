import { useState, type ReactElement } from 'react';
import { api, type CapabilityReport, type Reach, type Summary } from './api.js';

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

/**
 * How to set up the things that are not a secret to paste.
 *
 * Three rows read "Not set up yet." and offered nothing at all — a dead end
 * wearing the same clothes as the rows that can be fixed here. These cannot be
 * fixed here, and saying how is the least a status list owes you.
 *
 * Keyed by capability id rather than by `needs`, because "what you do about it"
 * is a property of the capability, not of the credential it happens to want.
 */
const SETUP_HELP: Record<string, { note: string; command?: string }> = {
  'remote.tailscale': {
    note: 'Reachable from your phone over Tailscale. Cleo binds to the tailnet '
      + 'only once a dashboard password exists (D-41), and picks it up on restart.',
  },
  'engine.local': {
    note: 'Optional. A small local model does the cheap judging for automatic model choice.',
    command: 'cleo connect ollama',
  },
  calendar: {
    note: 'Needs a Google OAuth project of your own. Until then there is simply no calendar.',
  },
  'sandbox.docker': {
    note: 'Docker Desktop, running. Everything that reads the open web happens '
      + 'inside a container (D-02), so without it fetching, watching and browsing are off.',
  },
  'voice.in': {
    note: 'Voice notes sent to a channel, transcribed on this machine (D-35). '
      + 'Needs a whisper.cpp model on disk — nothing is sent anywhere.',
    command: 'set CLEO_WHISPER_MODEL',
  },
  'voice.out': {
    note: 'Windows speech. Hear it with `cleo say "something"` before deciding whether it will do.',
  },
};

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
        detail="Set a password to unlock the dashboard. Until one exists, Cleo listens only on this machine and refuses remote access."
      />

      <form className="clp-card gate__panel" onSubmit={submit}>
        <h2 className="gate__title">Set a dashboard password</h2>

        <label className="clp-field">
          <span className="clp-field__label">Password — at least 12 characters</span>
          <input
            className="clp-input"
            type="password"
            value={password}
            autoComplete="new-password"
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={tooShort}
          />
        </label>

        <label className="clp-field">
          <span className="clp-field__label">Confirm password</span>
          <input
            className="clp-input"
            type="password"
            value={confirm}
            autoComplete="new-password"
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={mismatch}
          />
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
      <Orb state="idle" label="Locked" detail="Sign in to see what Cleo has been doing." />
      <form className="clp-card gate__panel" onSubmit={submit}>
        <h2 className="gate__title">Sign in</h2>
        <label className="clp-field">
          <span className="clp-field__label">Dashboard password</span>
          <input
            className="clp-input"
            type="password"
            value={password}
            autoComplete="current-password"
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button className="clp-btn clp-btn--secondary clp-btn--md" type="submit" disabled={!password || busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {error && <p className="clp-field__error">{error}</p>}
        <p className="gate__hint">
          Forgotten it? Remove the stored hash with <code>cleo secret rm ui.password</code>
          {' '}from this machine, then restart and set a new one.
        </p>
      </form>
    </>
  );
}

/**
 * A capability state in the system's badge tones.
 *
 * `unconfigured` is deliberately neutral, not a warning. It is the expected
 * state of a fresh install (D-36), and colouring it amber would put six alarm
 * markers on a healthy machine the first time anyone opens it.
 */
function capTone(status: string): string {
  if (status === 'ready') return 'clp-badge--ok';
  if (status === 'failed') return 'clp-badge--danger';
  if (status === 'degraded') return 'clp-badge--warn';
  return '';
}

export function Capabilities({ caps, summary, reach, onChanged }: {
  caps: CapabilityReport[]; summary: Summary;
  /** Where anything urgent would land (D-102). Absent while still loading. */
  reach?: Reach | undefined;
  onChanged?: () => void;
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
    <section className="clp-card caps">
      <div className="clp-card__head">
        <div>
          <div className="clp-card__title">What Cleo can do</div>
          <div className="clp-card__sub">
            {summary.ready} ready · {summary.unconfigured} not set up
            {summary.failed > 0 ? ` · ${summary.failed} failed` : ''}
          </div>
        </div>
      </div>

      {/**
        * The line every monitoring feature in this product depends on (D-102).
        *
        * `notify()` returned an empty array *successfully* when nothing was
        * configured, so a watch could fire at three in the morning and reach
        * nobody with no screen saying so. It sits above the capability rows
        * because it is the same question asked of the whole set.
        *
        * Marked by the word, never by tone alone (D-19 §4).
        */}
      {reach && (
        <div className="cap reach-line" data-state={
          reach.landing.length === 0 ? 'none' : reach.elsewhere ? 'ok' : 'here'
        }>
          <span className="cap__dot"
                data-status={reach.landing.length === 0 ? 'failed'
                  : reach.elsewhere ? 'ready' : 'degraded'}
                aria-hidden="true" />
          <div className="cap__body">
            <div className="cap__name">If something urgent happened now</div>
            <div className="cap__note">
              {reach.said}
              {reach.missed > 0 && (
                <>
                  {' '}
                  <strong>
                    {reach.missed} notification{reach.missed === 1 ? '' : 's'} in the
                    last 30 days reached nobody.
                  </strong>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {caps.map((cap) => {
        const needs = cap.state.status === 'unconfigured' ? cap.state.needs : [];
        const secret = needs.find((n) => n in SECRET_LABELS);
        const meta = secret ? SECRET_LABELS[secret] : undefined;

        return (
          <div className="cap" key={cap.id} data-status={cap.state.status}>
            <span className="cap__dot" data-status={cap.state.status} aria-hidden="true" />
            <div className="cap__body">
              <div className="cap__name">{cap.label}</div>
              {cap.state.status === 'unconfigured' && meta && (
                <div className="cap__note">{meta.help}</div>
              )}
              {cap.state.status === 'unconfigured' && !meta && (
                <div className="cap__note">
                  {SETUP_HELP[cap.id]?.note ?? 'Not set up yet.'}
                  {SETUP_HELP[cap.id]?.command && (
                    <> <code className="clp-num">{SETUP_HELP[cap.id]!.command}</code></>
                  )}
                </div>
              )}
              {cap.state.status === 'degraded' && <div className="cap__note">{cap.state.reason}</div>}
              {cap.state.status === 'failed' && <div className="cap__note">{cap.state.reason}</div>}
              {saved === secret && <div className="cap__note">Saved. Reload to re-check.</div>}

              {secret && open === cap.id && (
                <div style={{ marginTop: 'var(--sp-3)' }}>
                  <input
                    className="clp-input"
                    type="password"
                    value={value}
                    autoFocus
                    placeholder={meta?.label}
                    aria-label={meta?.label ?? secret}
                    onChange={(e) => setValue(e.target.value)}
                  />
                  <div style={{ marginTop: 'var(--sp-3)', display: 'flex', gap: 'var(--sp-2)' }}>
                    <button className="clp-btn clp-btn--secondary clp-btn--sm" type="button" disabled={!value} onClick={() => void save(secret)}>
                      Save
                    </button>
                    <button className="clp-btn clp-btn--ghost clp-btn--sm" type="button" onClick={() => setOpen(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {secret && open !== cap.id && (
                <button className="clp-btn clp-btn--secondary clp-btn--sm cap__connect" type="button" onClick={() => setOpen(cap.id)}>
                  Connect {cap.label}
                </button>
              )}
            </div>
            <span className={`clp-badge clp-badge--soft ${capTone(cap.state.status)}`}>
              {cap.state.status === 'unconfigured' ? 'not set up' : cap.state.status}
            </span>
          </div>
        );
      })}
    </section>
  );
}

