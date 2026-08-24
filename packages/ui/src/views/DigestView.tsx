import { type ReactElement } from 'react';
import { digests as digestsApi } from '../api.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';

/**
 * The mornings, kept (D-49).
 *
 * The digest was composed each day, thrown at a chat channel, and forgotten. A
 * message you scrolled past at 07:30 is not a record — "what did she tell me on
 * Tuesday" had no answer at all.
 *
 * ## The quiet mornings are the point
 *
 * A quiet digest is deliberately never *sent*: a daily message that is usually
 * empty trains you to stop reading it, and then the one that matters is missed
 * too. But it is recorded, and shown here, because "nothing happened on eleven
 * of the last fourteen mornings" is the difference between monitoring that is
 * working and monitoring that is broken — and from a chat channel those two look
 * exactly alike.
 */

const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

export function DigestView(): ReactElement {
  const { data, error, loading } = useResource(() => digestsApi.list());

  if (loading) return <Loading rows={5} />;
  if (error) return <Failed reason={error} />;

  const digests = data?.digests ?? [];
  const quiet = digests.filter((d) => d.quiet).length;

  return (
    <section className="stack">
      <header className="view__head">
        <div>
          <h2 className="view__title">Mornings</h2>
          <p className="view__lede">
            What she had to say each day. Quiet mornings are kept but never sent —
            a daily message that is usually empty is one you stop reading.
          </p>
        </div>
        {digests.length > 0 && (
          <span className="clp-badge">
            {quiet} of {digests.length} quiet
          </span>
        )}
      </header>

      {digests.length === 0 ? (
        <Empty title="No mornings yet">
          The digest runs once a day at the time set in Settings. The first one
          appears here tomorrow — or sooner, if you run it from Jobs.
        </Empty>
      ) : (
        <ul className="stack digest-list">
          {digests.map((digest) => (
            <li key={digest.id} className={`clp-card digest${digest.quiet ? ' digest--quiet' : ''}`}>
              <div className="digest__head">
                <span className="digest__day">{dayOf(digest.at)}</span>
                <span className="digest__when">{relative(digest.at)}</span>
                {digest.quiet && <span className="clp-badge">Nothing to say</span>}
                {!digest.delivered && !digest.quiet && (
                  <span className="clp-badge clp-badge--warn">Not delivered</span>
                )}
              </div>

              {digest.quiet ? (
                <p className="digest__nothing">
                  Nothing needed your attention. Not sent.
                </p>
              ) : (
                <ul className="digest__items">
                  {digest.items.map((item, i) => (
                    <li key={i} className="digest__item">{item.text}</li>
                  ))}
                </ul>
              )}

              {digest.footer && <p className="digest__footer clp-num">{digest.footer}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
