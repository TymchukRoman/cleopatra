import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useVisibleInterval } from './visible-interval.js';
import { engine as api, type EngineState } from './api.js';

/**
 * Which model answers, and how much window is left (D-09 as amended).
 *
 * In the top bar rather than in Settings, because the moment you want it is the
 * moment you see the warning — and a control you have to go and find is one you
 * reach for after the window is already spent.
 *
 * It is **manual on purpose**. Cleopatra does not fail over to the local model
 * on her own: qwen3:14b is a 14B model with a 40k context, and silently
 * answering with it because a window was tight would quietly change the quality
 * of every answer without anyone deciding to. The owner switches, and the switch
 * says what it costs.
 *
 * Nothing here blocks. Pressure is shown; only a genuinely spent window refuses
 * anything, and then this is the way out rather than a second wall.
 */

/** Short enough for a top bar, and still unambiguous. */
const SHORT: Record<string, string> = {
  auto: 'Auto',
  subscription: 'Claude',
  'claude-subscription': 'Claude',
  omniroute: 'OmniRoute',
  local: 'Local',
};

/** How long until a window rolls, in words. */
function resetsIn(at: number | null): string {
  if (!at) return 'soon';
  const minutes = Math.max(0, Math.round((at * 1000 - Date.now()) / 60_000));
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export function EngineSwitch(): ReactElement | null {
  const [state, setState] = useState<EngineState | null>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(() => {
    void api.get().then((s) => { setState(s); setProblem(null); }).catch(() => setState(null));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  // Window state only moves when runs happen, so this is slow on purpose —
  // a top-bar control that polls hard is a background process nobody asked for.
  // And it rests while the tab is hidden (UI audit A4).
  useVisibleInterval(refresh, 60_000);

  // A gateway that does not know this endpoint is an older one. Showing nothing
  // beats showing a switch that cannot switch.
  if (!state) return null;

  async function choose(mode: string): Promise<void> {
    setProblem(null);
    try {
      await api.set(mode);
      setOpen(false);
      refresh();
    } catch (err) {
      // Refused rather than silently ignored — ollama being down is the whole
      // reason this would fail, and it is worth reading.
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }

  const pressured = state.quota.warning !== null || state.quota.blocked;

  return (
    <div className="engine-switch">
      <button
        type="button"
        className="engine-switch__button"
        data-pressure={state.quota.blocked ? 'spent' : state.quota.warning ? 'close' : undefined}
        aria-expanded={open}
        aria-label={`Engine: ${SHORT[state.mode] ?? state.mode}${pressured ? ' — quota under pressure' : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        {/* A dot, not a number: the API reports a status and a reset time, never
            a percentage, and inventing one would be the mistake this whole
            change exists to undo. */}
        {pressured && <span className="engine-switch__dot" aria-hidden="true" />}
        <span>{SHORT[state.mode] ?? state.mode}</span>
      </button>

      {open && (
        <div className="engine-switch__menu" role="menu">
          {state.quota.blocked && state.quota.reason && (
            <p className="engine-switch__note is-bad">{state.quota.reason}</p>
          )}
          {!state.quota.blocked && state.quota.warning && (
            <p className="engine-switch__note">{state.quota.warning}</p>
          )}

          {state.quota.windows.length > 0 && (
            <ul className="engine-switch__windows">
              {state.quota.windows.map((w) => (
                <li key={w.type} data-status={w.status}>
                  <span className="clp-num">{w.type.replace(/_/g, ' ')}</span>
                  <span>{w.status === 'allowed' ? 'fine' : w.status.replace(/_/g, ' ')}</span>
                  <span className="clp-num">resets in {resetsIn(w.resetsAt)}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="engine-switch__options">
            {/* Auto first: it is the standing answer, and the others are the
                deliberate departures from it. */}
            {[{ id: 'auto', label: 'Auto — she decides', state: 'ready', spendsQuota: true },
              ...state.engines].map((option) => (
              <button
                type="button" role="menuitemradio" key={option.id}
                aria-checked={state.mode === option.id
                  || (option.id === 'claude-subscription' && state.mode === 'subscription')}
                className={`engine-switch__option${
                  state.mode === option.id
                  || (option.id === 'claude-subscription' && state.mode === 'subscription')
                    ? ' is-active' : ''}`}
                disabled={option.state !== 'ready'}
                onClick={() => void choose(option.id)}
              >
                <span>{option.label}</span>
                <span className="engine-switch__cost">
                  {option.state !== 'ready'
                    ? option.state
                    : option.spendsQuota ? 'uses your quota' : 'free — your GPU'}
                </span>
              </button>
            ))}
          </div>

          {problem && <p className="engine-switch__note is-bad">{problem}</p>}
        </div>
      )}
    </div>
  );
}
