import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Unauthorized } from '../api.js';
import { Icon } from '../design/icons.js';
import { Sun } from '../design/motifs.js';
import { GlyphMark } from '../ui/marks.js';

/**
 * The pieces every Inspect view uses (Design §5, §8).
 *
 * These lived at the top of a single 812-line `views.tsx` holding ten screens
 * between them. That file was the structural reason most of those screens were
 * a fetch and a list: nothing gets richer while every edit risks the other nine,
 * and a view whose neighbours are seven hundred lines away is one nobody reads
 * before changing.
 *
 * Every view demonstrates all three designed states — loading, empty, error —
 * because Design §5 says none ships without them, and because the empty state is
 * the one people actually see first on a fresh install. The empty states are
 * written as invitations rather than apologies: "No tasks yet" with a next
 * action beats "Nothing to display."
 */

/**
 * A task or job state, in the design system's badge tones.
 *
 * Mapped rather than colour-coded ad hoc: `ok`, `warn` and `danger` are the
 * system's semantic tones, and anything unrecognised stays neutral instead of
 * guessing. A state that renders as "probably fine" is worse than one that
 * renders as plain.
 */
export function badgeTone(state: string): string {
  if (['done', 'ready', 'approved'].includes(state)) return 'clp-badge--ok';
  if (['failed', 'expired', 'cancelled', 'denied'].includes(state)) return 'clp-badge--danger';
  if (['awaiting_approval', 'deferred_quota', 'paused', 'unsorted'].includes(state)) return 'clp-badge--warn';
  if (['running', 'routing', 'steering', 'queued'].includes(state)) return 'clp-badge--nile';
  return '';
}

/**
 * The Inspect views (Design §8).
 *
 * Every view here demonstrates all three designed states — loading, empty, error
 * — because Design §5 says none ships without them, and because the empty state
 * is the one people actually see first on a fresh install.
 *
 * The empty states are written as invitations rather than apologies. "No tasks
 * yet" with a next action beats "Nothing to display."
 */

export function Loading({ rows = 4 }: { rows?: number }): ReactElement {
  // Skeletons mirroring the final layout, not a spinner (Design §5).
  return (
    <div aria-busy="true" aria-label="Loading" className="stack">
      {Array.from({ length: rows }, (_, i) => (
        <div className="clp-skeleton" key={i} style={{ height: 18, width: `${100 - i * 8}%` }} />
      ))}
    </div>
  );
}

/**
 * An empty state with the thing that fills it (D-49).
 *
 * The copy was already written as an invitation rather than an apology, which
 * is most of the work — but an invitation with nothing to press still leaves the
 * reader to go and find the right screen. `action` is optional because a few of
 * these describe a state with no single next step ("the clock is not running" is
 * a bug report, not an offer).
 */
export function Empty({ title, children, action, mark }: {
  title: string;
  children: ReactNode;
  action?: { label: string; onSelect: () => void };
  /**
   * Which of the eleven signs stands over this particular emptiness (D-77).
   *
   * Every screen used to show the same sun, which is the state a house style
   * ends up in when nobody spends the extra minute: correct, coherent, and
   * saying nothing. The signs already mean things — the wedjat is watching, the
   * lotus opens each morning, the feather is the record you check — so a screen
   * that has one may as well use its own. Falls back to the sun, which is the
   * mark for "nothing here yet, and the day is starting".
   */
  mark?: string | undefined;
}): ReactElement {
  return (
    <div className="clp-empty">
      {/* A motif, decorative, never a control — and it carries its own gloss,
          so an empty screen is also somewhere to find one of these out. */}
      <div className="clp-empty__icon">
        {mark ? <GlyphMark name={mark} size={20} /> : <Sun size={18} />}
      </div>
      <div className="clp-empty__title">{title}</div>
      <div className="clp-empty__desc">{children}</div>
      {action && (
        <button type="button" className="clp-btn clp-btn--secondary clp-btn--sm clp-empty__action"
                onClick={action.onSelect}>
          {action.label}
        </button>
      )}
    </div>
  );
}

export function Failed({ reason }: { reason: string }): ReactElement {
  return (
    <div className="clp-alert clp-alert--danger" role="alert">
      <span className="clp-alert__icon">{Icon.alert()}</span>
      <div className="clp-alert__body">
        <div className="clp-alert__title">That did not load</div>
        <div>{reason}</div>
      </div>
    </div>
  );
}

/** Shared fetch-with-three-states hook. */
export function useResource<T>(load: () => Promise<T>, deps: unknown[] = []): {
  data: T | null; error: string | null; loading: boolean; reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  // Skeletons are for "nothing to show yet". A reload after an action keeps
  // what is on screen and refreshes it in place; every screen that showed
  // skeletons on `loading` flashed its whole list away after each press
  // (UI audit A6). So `loading` is true only while there is no data.
  const hasData = useRef(false);

  useEffect(() => {
    let live = true;
    if (!hasData.current) setLoading(true);
    load()
      .then((d) => { if (live) { hasData.current = true; setData(d); setError(null); } })
      .catch((e: unknown) => {
        if (!live) return;
        setError(e instanceof Unauthorized ? 'Your session expired. Reload to sign in.'
          : e instanceof Error ? e.message : String(e));
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, ...deps]);

  return { data, error, loading, reload: () => setNonce((n) => n + 1) };
}

export function relative(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/**
 * The audit detail, as something a person reads.
 *
 * It was `JSON.stringify` — braces, quotes and colons around four short values,
 * in the one place whose whole purpose is answering "what exactly did it do
 * overnight, and why?" at breakfast. Same information, one third the punctuation.
 */
export function detailLine(detail: unknown): string {
  if (detail === null || typeof detail !== 'object') return String(detail ?? '');
  return Object.entries(detail as Record<string, unknown>)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('  ');
}

export function when(iso: string | null): string {
  if (!iso) return 'never';
  return new Date(iso).toLocaleString('en-GB', {
    weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

