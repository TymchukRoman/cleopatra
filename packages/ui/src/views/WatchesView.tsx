import { useState, type ReactElement } from 'react';
import { watches, agenda, type Watch, type WatchCheck } from '../api.js';
import { Icon } from '../design/icons.js';
import { Loading, Empty, Failed, useResource, relative, when } from './shared.js';
import { PinButton } from '../PinButton.js';

/**
 * Watches, with their history (D-49).
 *
 * They lived inside the Jobs page's tracker list as a line of text, so there was
 * no way to see what was being watched for, when each last looked, or what it
 * had found. A monitor nobody can inspect is a monitor nobody trusts — and
 * trust is the whole product here, because the normal state of a working watch
 * is silence.
 *
 * ## The two silences
 *
 * Everything on this screen exists to separate them. A watch that has looked
 * forty times and found nothing looks exactly like one that has been 404ing
 * since Tuesday, and the owner's confidence in the first grows at precisely the
 * rate the second decays. So each row leads with when it last *looked*, not when
 * it last fired, and a broken one says so in the first line rather than in a
 * detail panel nobody opens.
 */

const MODE_LABEL: Record<Watch['mode'], string> = {
  page: 'Any change',
  phrase: 'A phrase',
  number: 'A number',
  feed: 'A feed',
};

function healthTone(health: Watch['health']): string {
  if (health === 'broken') return 'clp-badge--danger';
  if (health === 'new') return 'clp-badge--warn';
  return 'clp-badge--ok';
}

function healthLabel(watch: Watch): string {
  if (watch.health === 'broken') return `Failing (${watch.consecutiveFailures} in a row)`;
  if (watch.health === 'new') return 'Not looked yet';
  return 'Working';
}

/**
 * The last few checks, as a strip.
 *
 * The boring checks are the point: a row of quiet marks is the evidence that
 * silence means "nothing happened" rather than "nothing ran". Read left to right
 * as oldest to newest, which is the direction a history is read in — the API
 * returns newest first because that is the useful order to truncate.
 */
function History({ checks }: { checks: WatchCheck[] }): ReactElement {
  if (checks.length === 0) {
    return <p className="watch__history-empty">No checks recorded yet.</p>;
  }

  return (
    <div className="watch__history">
      <div className="watch__ticks" role="img"
           aria-label={`${checks.length} checks, most recent last`}>
        {[...checks].reverse().slice(-40).map((check, i) => (
          <span key={i}
                className={`watch__tick watch__tick--${check.outcome}`}
                title={`${new Date(check.at).toLocaleString()} — ${check.outcome}${check.detail ? `: ${check.detail}` : ''}`} />
        ))}
      </div>
      <ul className="watch__events">
        {checks.filter((c) => c.outcome !== 'unchanged').slice(0, 5).map((check, i) => (
          <li key={i} className="watch__event">
            <span className={`clp-badge ${check.outcome === 'failed' ? 'clp-badge--danger' : 'clp-badge--nile'}`}>
              {check.outcome}
            </span>
            <span className="watch__event-when">{relative(check.at)}</span>
            {check.detail && <span className="watch__event-detail">{check.detail}</span>}
          </li>
        ))}
        {checks.every((c) => c.outcome === 'unchanged') && (
          <li className="watch__event watch__event--quiet">
            Nothing has changed since this watch was set. That is the normal state.
          </li>
        )}
      </ul>
    </div>
  );
}

/**
 * `onChanged`, not `onDropped` — the row can now check a watch as well as
 * remove one, and both need the list re-read.
 */
function WatchRow({ watch, onChanged }: { watch: Watch; onChanged: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const history = useResource(
    () => (open ? watches.history(watch.id) : Promise.resolve({ history: [] })),
    [open, watch.id],
  );

  const [checking, setChecking] = useState(false);

  /**
   * Fetch it now, then re-read the list so the verdict lands (D-55).
   *
   * The check runs as an activity on the server, so this returns as soon as it
   * has started rather than when it has finished. Reloading after a beat is
   * what makes the row's health and last-checked time move.
   */
  async function checkNow(): Promise<void> {
    setChecking(true);
    try {
      await watches.checkNow(watch.id);
      // The sweep opens a container; a moment is the honest wait.
      await new Promise((r) => setTimeout(r, 2_500));
      onChanged();
    } finally {
      setChecking(false);
    }
  }

  async function drop(): Promise<void> {
    setBusy(true);
    try {
      await agenda.dropTracker(watch.id);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`clp-card watch watch--${watch.health}`}>
      <div className="watch__head">
        <div className="watch__what">
          <a className="watch__url" href={watch.url} target="_blank" rel="noreferrer noopener">
            {watch.url}
          </a>
          <p className="watch__for">
            <span className="clp-badge">{MODE_LABEL[watch.mode]}</span>
            {' '}Telling you when {watch.watchingFor}.
          </p>
        </div>
        <span className={`clp-badge ${healthTone(watch.health)}`}>{healthLabel(watch)}</span>
      </div>

      {/*
        * When it last looked, not when it last fired. The distinction is the
        * point of the screen: a watch that fired a month ago and has been
        * checking every fifteen minutes since is healthy, and one that fired a
        * month ago and stopped looking is not.
        */}
      <dl className="watch__facts">
        <div><dt>Last looked</dt><dd>{when(watch.lastCheckedAt)}</dd></div>
        <div><dt>Checks</dt><dd>{watch.checks.toLocaleString()}</dd></div>
        <div><dt>Fired</dt><dd>{watch.fired.toLocaleString()}</dd></div>
        {watch.failed > 0 && <div><dt>Failed</dt><dd>{watch.failed.toLocaleString()}</dd></div>}
      </dl>

      {watch.lastError && (
        <p className="watch__error">
          <span className="watch__error-icon">{Icon.alert()}</span>
          {watch.lastError}
        </p>
      )}

      <div className="watch__actions">
        <button type="button" className="clp-btn clp-btn--ghost"
                aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide history' : 'History'}
        </button>
        {/*
          * Check it now (D-55).
          *
          * A broken watch could only be deleted from here, which is the wrong
          * repair for the usual cause — a site that was down for an hour. The
          * sweep would reach it within fifteen minutes; this is how you find out
          * it is working again without waiting to see.
          */}
        <button type="button" className="clp-btn clp-btn--ghost" disabled={busy || checking}
                onClick={() => void checkNow()}>
          {checking ? 'Checking…' : 'Check now'}
        </button>
        <button type="button" className="clp-btn clp-btn--ghost" disabled={busy} onClick={drop}>
          Stop watching
        </button>
        <PinButton pin={{ kind: 'watch', label: watch.url, href: '#/watches' }} />
      </div>

      {open && (
        history.loading ? <Loading rows={2} />
          : history.error ? <Failed reason={history.error} />
          : <History checks={history.data?.history ?? []} />
      )}
    </li>
  );
}

export function WatchesView(): ReactElement {
  const { data, error, loading, reload } = useResource(() => watches.list());
  const all = data?.watches ?? [];

  /**
   * Broken first, always.
   *
   * The rest of the list is ordered by when it was made, which is fine for
   * browsing and useless in the one moment this screen matters. A watch that has
   * stopped working is the only thing here that needs doing something about.
   */
  const sorted = [...all].sort((a, b) => {
    if (a.health === 'broken' && b.health !== 'broken') return -1;
    if (b.health === 'broken' && a.health !== 'broken') return 1;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });

  const broken = all.filter((w) => w.health === 'broken').length;

  if (loading) return <Loading rows={5} />;
  if (error) return <Failed reason={error} />;

  return (
    <section className="stack">
      <header className="view__head">
        <div>
          <h2 className="view__title">Watches</h2>
          <p className="view__lede">
            Pages she checks every fifteen minutes. Silence means nothing has
            happened — this screen is how you know that is true.
          </p>
        </div>
        {broken > 0 && (
          <span className="clp-badge clp-badge--danger">
            {broken} not working
          </span>
        )}
      </header>

      {sorted.length === 0 ? (
        <Empty title="Nothing is being watched">
          Paste a link into the command palette (⌘K) and choose <em>Watch for
          changes</em>, or add one from Jobs. A watch can wait for a price to
          drop, a phrase to appear, or a feed to post.
        </Empty>
      ) : (
        <ul className="stack watch-list">
          {sorted.map((watch) => (
            <WatchRow key={watch.id} watch={watch} onChanged={reload} />
          ))}
        </ul>
      )}
    </section>
  );
}
