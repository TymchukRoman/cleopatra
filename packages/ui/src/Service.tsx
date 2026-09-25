import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { api, service, awaitPid, type ServiceInfo } from './api.js';

/**
 * Stopping and restarting her from the app.
 *
 * The awkward thing about both buttons is that the page pressing them is served
 * by the process they act on. A restart therefore cannot be *reported* the way
 * every other action is — the reply arrives, and then the server that sent it
 * goes away. So the flow is:
 *
 *   1. ask, and get back the pid that is about to die;
 *   2. show that she is going down, and keep showing it while nothing answers,
 *      because that silence is the normal middle of a restart and not an error;
 *   3. wait for a pid that is **different**, which is the only honest proof that
 *      the successor came up rather than the old one answering one last time;
 *   4. reload, because the bundle may have changed underneath us — a restart is
 *      how an upgrade lands, and half-old JavaScript talking to a new server is
 *      the bug this avoids.
 *
 * If nothing new answers, the overlay stops pretending and says the one thing
 * worth knowing: the command to run, and where her output went.
 */

type Phase =
  | { name: 'idle' }
  | { name: 'restarting'; oldPid: number }
  | { name: 'stopping' }
  | { name: 'stopped' }
  | { name: 'lost' }
  | { name: 'failed'; reason: string };

export interface Lifecycle {
  phase: Phase;
  restart: () => Promise<void>;
  stop: () => Promise<void>;
  dismiss: () => void;
}

export function useLifecycle(): Lifecycle {
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });

  const restart = useCallback(async () => {
    try {
      const { pid } = await service.restart();
      setPhase({ name: 'restarting', oldPid: pid });
      const back = await awaitPid(pid);
      // A restart is how a new build lands. Reload rather than leave an old
      // bundle talking to a server that has moved on.
      if (back !== null) window.location.reload();
      else setPhase({ name: 'lost' });
    } catch (err) {
      setPhase({ name: 'failed', reason: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  const stop = useCallback(async () => {
    try {
      await service.stop();
      setPhase({ name: 'stopping' });
      // Nothing to wait *for* — the success condition is silence. Give her the
      // handover pause plus a moment, then say so.
      setTimeout(() => setPhase({ name: 'stopped' }), 1_500);
    } catch (err) {
      setPhase({ name: 'failed', reason: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  const dismiss = useCallback(() => setPhase({ name: 'idle' }), []);

  return { phase, restart, stop, dismiss };
}

/**
 * What fills the screen while she is not there.
 *
 * Modal on purpose. Every other control in the app is talking to a server that
 * has gone away, and leaving them live would produce a screen full of failures
 * describing one event.
 */
export function LifecycleOverlay({ phase, dismiss }: {
  phase: Phase; dismiss: () => void;
}): ReactElement | null {
  if (phase.name === 'idle') return null;

  const waiting = phase.name === 'restarting' || phase.name === 'stopping';

  return (
    <div className="clp-modal-scrim" role="alertdialog" aria-modal="true"
         aria-labelledby="lifecycle-title" aria-busy={waiting}>
      <div className="clp-modal clp-modal--sm">
        <div className="clp-modal__head">
          <h2 className="clp-modal__title" id="lifecycle-title">
            {phase.name === 'restarting' && 'Restarting'}
            {phase.name === 'stopping' && 'Stopping'}
            {phase.name === 'stopped' && 'Stopped'}
            {phase.name === 'lost' && 'She has not come back'}
            {phase.name === 'failed' && 'That did not work'}
          </h2>
        </div>

        <div className="clp-modal__body stack">
          {phase.name === 'restarting' && (
            <p>
              She is going down and coming back up. This page will reload itself
              the moment a new process answers.
            </p>
          )}
          {phase.name === 'stopping' && <p>Asking her to stop.</p>}
          {phase.name === 'stopped' && (
            <>
              <p>Cleopatra is no longer running. Nothing is watching or scheduled.</p>
              <p className="settings-block__note">
                Start her again from a terminal with <code className="clp-code">cleo start</code>,
                or log out and back in if she is registered to start at logon.
              </p>
            </>
          )}
          {phase.name === 'lost' && (
            <>
              <p>
                The replacement was started but never answered. She may still be
                coming up, or she may have failed on the way.
              </p>
              <p className="settings-block__note">
                Her own output went to <code className="clp-code">logs\restart.log</code> in the
                state directory. <code className="clp-code">cleo start</code> will
                say the same thing to your face.
              </p>
            </>
          )}
          {phase.name === 'failed' && <p>{phase.reason}</p>}
        </div>

        {/* No way out while she is mid-flight: there is nothing behind this to
            usefully click, and dismissing it would only hide the outcome. */}
        {!waiting && (
          <div className="clp-modal__foot">
            {(phase.name === 'lost' || phase.name === 'stopped') && (
              <button className="clp-btn clp-btn--secondary clp-btn--md" type="button"
                      onClick={() => window.location.reload()}>
                Try again
              </button>
            )}
            {phase.name === 'failed' && (
              <button className="clp-btn clp-btn--secondary clp-btn--md" type="button"
                      onClick={dismiss}>
                Close
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A restart button, for the places that had to tell the owner to go and type it.
 *
 * Three screens already said "restart it with `cleo stop` / `cleo start`" —
 * after setting a password, after an upgrade, and on a crash. Each of those is
 * a moment where the app knows exactly what needs doing and sent the owner to a
 * terminal to do it.
 */
export function RestartButton({ label = 'Restart Cleopatra', variant = 'secondary' }: {
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
}): ReactElement {
  const { phase, restart, dismiss } = useLifecycle();

  return (
    <>
      <button className={`clp-btn clp-btn--${variant} clp-btn--md`} type="button"
              disabled={phase.name !== 'idle'} onClick={() => void restart()}>
        {phase.name === 'restarting' ? 'Restarting…' : label}
      </button>
      <LifecycleOverlay phase={phase} dismiss={dismiss} />
    </>
  );
}

function since(startedAt: string | null, uptimeMs: number): string {
  const ms = startedAt ? Date.now() - new Date(startedAt).getTime() : uptimeMs;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/**
 * The Service block in Settings.
 *
 * Everything here was previously either invisible or CLI-only. "Is she set to
 * start at logon?" in particular had exactly one answer path — running
 * `cleo service status` in a terminal — which is a strange thing to require of
 * a question the app can answer itself.
 */
export function ServiceBlock(): ReactElement {
  const [info, setInfo] = useState<ServiceInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const { phase, restart, stop, dismiss } = useLifecycle();
  /** Where she is listening, from the health check that already computed it. */
  const [addresses, setAddresses] = useState<string[]>([]);

  useEffect(() => {
    void service.get().then(setInfo).catch(() => { /* the block simply stays quiet */ });
    void api.health()
      .then((h) => setAddresses(h.bind.addresses ?? []))
      .catch(() => { /* the line simply does not appear */ });
  }, []);

  async function toggleLogon(enabled: boolean): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const result = await service.setLogon(enabled);
      setInfo((current) => (current ? { ...current, logon: result.logon } : current));
      // The install message carries where the scripts landed and whether
      // restart-on-failure actually got configured — both worth seeing.
      setNote(result.message);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="clp-card settings-block">
      <div className="clp-card__title">Service</div>
      <p className="settings-block__note">
        {info
          ? <>Running as pid <span className="clp-num">{info.pid}</span> on
              port <span className="clp-num">{info.port}</span>, up for{' '}
              <span className="clp-num">{since(info.startedAt, info.uptimeMs)}</span>
              {' '}on node <span className="clp-num">{info.node}</span>.</>
          : 'Asking her what she is running as…'}
      </p>

      {/*
        * Where she can be reached (D-57).
        *
        * `decideBind` has computed this since D-27 and never sent it, so the
        * one thing needed to *use* remote access — the tailnet address you type
        * into a phone — was known to the process and to nobody else. Loopback
        * is always first; a second entry means Tailscale is live.
        */}
      {addresses.length > 0 && (
        <p className="settings-block__note">
          Listening on{' '}
          {addresses.map((address, i) => (
            <span key={address}>
              {i > 0 && ', '}
              <span className="clp-num">{address}:{info?.port ?? ''}</span>
            </span>
          ))}
          {addresses.length === 1
            ? ' — this machine only. Remote access over Tailscale is off.'
            : ' — the second one reaches her from your phone on the tailnet.'}
        </p>
      )}

      {info?.logon.available && (
        <div className="settings-block__row">
          <div>
            <div className="clp-field__label">Start at logon</div>
            <p className="settings-block__note">
              {/* Not a service, and the reason is worth stating once where
                  someone can read it: a LocalSystem service is a different
                  principal and could not decrypt a single credential. */}
              A scheduled task, running as you and never elevated — which is what
              makes your saved credentials readable at all. It writes a start
              script you can also run by hand.
            </p>
          </div>
          <button className="clp-btn clp-btn--secondary clp-btn--md" type="button"
                  disabled={busy}
                  aria-pressed={info.logon.registered}
                  onClick={() => void toggleLogon(!info.logon.registered)}>
            {info.logon.registered ? 'Registered — turn off' : 'Turn on'}
          </button>
        </div>
      )}

      {note && <pre className="clp-code service-note">{note}</pre>}
      {problem && <p className="clp-field__error">{problem}</p>}

      <div className="settings-block__row">
        <div>
          <div className="clp-field__label">Restart</div>
          <p className="settings-block__note">
            Picks up a new build, and applies a bind change — setting a password
            allows Tailscale, but only from the next start.
          </p>
        </div>
        <button className="clp-btn clp-btn--secondary clp-btn--md" type="button"
                disabled={phase.name !== 'idle'} onClick={() => void restart()}>
          Restart
        </button>
      </div>

      <div className="settings-block__row">
        <div>
          <div className="clp-field__label">Stop</div>
          <p className="settings-block__note">
            {/* Said plainly, because it is the part people forget: this is not
                closing a window, it is ending everything unattended. */}
            Ends every watch, schedule and channel until something starts her
            again. There is no button to undo this — the button would have to be
            served by the thing it was starting.
          </p>
        </div>
        {armed ? (
          <div className="settings-block__row">
            <button className="clp-btn clp-btn--ghost clp-btn--md" type="button"
                    onClick={() => setArmed(false)}>
              Cancel
            </button>
            <button className="clp-btn clp-btn--danger clp-btn--md" type="button"
                    disabled={phase.name !== 'idle'} onClick={() => void stop()}>
              Yes, stop her
            </button>
          </div>
        ) : (
          <button className="clp-btn clp-btn--ghost clp-btn--md" type="button"
                  onClick={() => setArmed(true)}>
            Stop
          </button>
        )}
      </div>

      <LifecycleOverlay phase={phase} dismiss={dismiss} />
    </section>
  );
}
