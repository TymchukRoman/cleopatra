import { useEffect, useState, type ReactElement } from 'react';
import { go } from '../nav.js';
import { api, type Activity } from '../api.js';

/**
 * What is running, with how long it has been running and a way to stop it (D-53).
 *
 * The rail said what was happening and gave no sense of *how long*, which is the
 * difference between "she is thinking" and "this is stuck". A card reading
 * "Reading a page" is reassuring at four seconds and alarming at four minutes,
 * and it looked identical at both.
 *
 * Stopping is offered only where it is real. `POST /api/tasks/:id/stop` reaches
 * the agent through a task id, so a run without one — a backup, a link being
 * filed — gets no button rather than a button that answers 409. A control that
 * is present and does nothing is the specific bug the owner already found once,
 * in the chat cancel button.
 */

/** Ticks once a second so elapsed time is elapsed rather than as-rendered. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function elapsed(since: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(since)) / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * When a run stops being reassuring.
 *
 * Not a failure — plenty of legitimate work takes longer. It is the point at
 * which the owner should be *told* how long it has been, rather than left to
 * work it out from a spinner.
 */
const SLOW_MS = 3 * 60_000;

export function Running({ running, onChanged }: {
  running: Activity[];
  onChanged?: () => void;
}): ReactElement | null {
  const now = useNow(running.length > 0);
  const [stopping, setStopping] = useState<string | null>(null);

  if (running.length === 0) return null;

  async function stop(activity: Activity): Promise<void> {
    if (!activity.taskId) return;
    setStopping(activity.id);
    try {
      await api.stopTask(activity.taskId);
      onChanged?.();
    } finally {
      setStopping(null);
    }
  }

  return (
    <div className="home__running">
      <span className="clp-caps home__side-title">Running</span>
      {running.slice(0, 4).map((activity) => {
        const age = now - Date.parse(activity.createdAt);
        return (
          <div
            className="home__run" key={activity.id}
            data-slow={age > SLOW_MS ? 'true' : undefined}
          >
            <div className="home__run-head">
              <button
                type="button" className="home__run-what"
                onClick={() => go(activity.kind === 'chat' ? 'chat' : 'tasks')}
              >
                {activity.label}
              </button>
              <span className="clp-num home__run-age">{elapsed(activity.createdAt, now)}</span>
            </div>
            <span className="home__run-step">
              {activity.steps.at(-1)?.text ?? 'starting'}
            </span>
            {activity.taskId && (
              <button
                type="button" className="clp-btn clp-btn--ghost clp-btn--sm home__run-stop"
                disabled={stopping === activity.id}
                onClick={() => void stop(activity)}
              >
                {stopping === activity.id ? 'Stopping' : 'Stop'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
