import {
  createContext, useContext, useEffect, useMemo, useState,
  type ReactElement, type ReactNode,
} from 'react';
import { activities as api, type Activity } from './api.js';

/**
 * What is happening, everywhere at once.
 *
 * One `EventSource` for the whole app rather than one per view. Every view that
 * starts something long — filing a link, writing a tool, putting a crew on a
 * repository — reads its own progress out of here, and a reload rejoins the feed
 * instead of losing it. That is the same fix for both complaints: nothing is
 * visible because nothing was published, and nothing survives a reload because
 * nothing was written down.
 *
 * The feed replays what is already running when it connects, so a page opened in
 * the middle of a four-minute generation shows the generation rather than a
 * blank panel with an Add button.
 */

interface Feed {
  all: Activity[];
  /** Just the ones still going, newest first — what a header badge counts. */
  running: Activity[];
  byId: (id: string | null) => Activity | null;
  /** Only the ones this view started, so a Links panel does not show tool runs. */
  ofKind: (kind: Activity['kind']) => Activity[];
  /**
   * What is happening *now* of a given kind.
   *
   * The distinction matters and getting it wrong was visible: the Links page
   * showed `ofKind('link.add')`, which is every link ever filed, so four
   * finished cards from days earlier sat above the form on a fresh page load.
   * A panel that says "what is going on" must not be a history.
   */
  runningOfKind: (kind: Activity['kind']) => Activity[];
  /** Live, or reconnecting. A stale feed that looks live is worse than a warning. */
  connected: boolean;
  refresh: () => void;
}

const FeedContext = createContext<Feed | null>(null);

export function ActivityFeed({ children }: { children: ReactNode }): ReactElement {
  const [byIdMap, setByIdMap] = useState<Map<string, Activity>>(new Map());
  const [connected, setConnected] = useState(false);

  function absorb(activity: Activity): void {
    setByIdMap((prev) => {
      const next = new Map(prev);
      next.set(activity.id, activity);
      // Bounded: a session left open for a week must not accumulate every
      // activity it ever heard about.
      if (next.size > 200) {
        const oldest = [...next.values()]
          .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
          .slice(0, next.size - 200);
        for (const stale of oldest) next.delete(stale.id);
      }
      return next;
    });
  }

  function refresh(): void {
    void api.list()
      .then(({ activities }) => { for (const a of activities) absorb(a); })
      .catch(() => { /* the feed is the primary path; this is only a warm start */ });
  }

  useEffect(() => {
    refresh();
    const close = api.stream((activity) => { setConnected(true); absorb(activity); });
    return close;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo<Feed>(() => {
    /**
     * Running first, then by recency.
     *
     * Sorting purely by time buried a live run under six finished ones, which is
     * exactly backwards for a rail whose question is "what is happening". A
     * thing still going is more relevant than a thing that stopped, whatever the
     * timestamps say.
     */
    const all = [...byIdMap.values()].sort((a, b) => {
      const live = Number(b.state === 'running') - Number(a.state === 'running');
      return live !== 0 ? live : Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
    return {
      all,
      running: all.filter((a) => a.state === 'running'),
      byId: (id) => (id ? byIdMap.get(id) ?? null : null),
      ofKind: (kind) => all.filter((a) => a.kind === kind),
      runningOfKind: (kind) => all.filter((a) => a.kind === kind && a.state === 'running'),
      connected,
      refresh,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byIdMap, connected]);

  return <FeedContext.Provider value={value}>{children}</FeedContext.Provider>;
}

export function useActivities(): Feed {
  const feed = useContext(FeedContext);
  if (!feed) throw new Error('useActivities outside an ActivityFeed');
  return feed;
}

/**
 * Follows one activity to its end.
 *
 * Views use this to know when to reload their list. It reports the terminal
 * transition once, so a view cannot reload forever off a `done` that stays done.
 */
export function useActivityOutcome(
  id: string | null,
  onSettled: (activity: Activity) => void,
): Activity | null {
  const { byId } = useActivities();
  const activity = byId(id);
  const [reported, setReported] = useState<string | null>(null);

  useEffect(() => {
    if (!activity || activity.state === 'running') return;
    if (reported === activity.id) return;
    setReported(activity.id);
    onSettled(activity);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity?.id, activity?.state]);

  return activity;
}

/**
 * The progress card.
 *
 * Shows the latest step while running and the outcome once it is over. The step
 * list is deliberately not scrollback: one line, replaced — a growing log inside
 * a form is something to read rather than a sign of life.
 */
export function ActivityLine({ activity }: { activity: Activity | null }): ReactElement | null {
  if (!activity) return null;

  if (activity.state === 'running') {
    const latest = activity.steps.at(-1)?.text ?? 'Starting';
    return (
      <p className="activity-line" role="status" aria-live="polite">
        <span className="activity-line__pulse" aria-hidden="true" />
        {latest}
      </p>
    );
  }

  if (activity.state === 'failed') {
    return <p className="clp-field__error" role="alert">{activity.detail ?? 'It did not work.'}</p>;
  }
  return <p className="activity-line activity-line--done">{activity.detail ?? 'Done.'}</p>;
}
