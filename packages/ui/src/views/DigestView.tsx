import { useState, type ReactElement } from 'react';
import { digests as digestsApi } from '../api.js';
import { Loading, Empty, Failed, useResource, relative } from './shared.js';
import { PageHead } from '../ui/controls.js';
import { attention, briefing as briefingApi } from '../api.js';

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

/**
 * The morning as something to listen to (D-101).
 *
 * The one form in which any of this reaches somebody who is walking. It is a
 * file rather than a player: a WAV in the Library, opened in whatever the owner
 * already uses — the same bargain the rest of the Library makes.
 *
 * What it left out is shown, because a briefing that ran out of budget and said
 * nothing about it is one you cannot trust to have told you everything.
 */
function Listen(): ReactElement {
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ path: string; minutes: number; leftOut: string[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function make(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      setMade(await briefingApi.make(10));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="listen">
      <div className="listen__row">
        <button
          className="clp-btn clp-btn--md" type="button" disabled={busy}
          onClick={() => void make()}
        >
          {busy ? 'Recording…' : 'Make one to listen to'}
        </button>
        <span className="listen__note">
          Ten minutes of today, read aloud, saved to the Library.
        </span>
      </div>

      {problem && <p className="clp-field__error">{problem}</p>}

      {made && (
        <p className="listen__made clp-num">
          {made.path} · about {Math.max(1, Math.round(made.minutes))} minute
          {Math.round(made.minutes) === 1 ? '' : 's'}
          {made.leftOut.length > 0 && ` · left out: ${made.leftOut.join(', ')}`}
        </p>
      )}
    </section>
  );
}

/**
 * What she raised and you never acted on, and a longer look back
 * (D-127, D-129).
 *
 * "Less of this" records the button being pressed. The item silently never acted
 * on is the commoner signal and the more informative one — a line repeated five
 * mornings and ignored is telling you either that it does not matter, or that it
 * is badly worded, or that it cannot be acted on from where it is read.
 */
function WhatWasIgnored(): ReactElement | null {
  const { data, reload } = useResource(() => attention.read());
  if (!data) return null;

  const { ignored: unanswered, snoozed, looked } = data;
  if (unanswered.length === 0 && snoozed.length === 0) {
    return <p className="digest__looked">{looked.said}</p>;
  }

  return (
    <section className="clp-card ignored">
      {unanswered.length > 0 && (
        <div className="evening__group">
          <span className="clp-caps">Raised more than once, and left</span>
          <ul className="evening__list">
            {unanswered.map((row) => (
              <li key={row.topic}>
                {row.topic} — <span className="clp-num">{row.raised} mornings</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {snoozed.length > 0 && (
        <div className="evening__group">
          <span className="clp-caps">Asleep for now</span>
          <ul className="evening__list">
            {snoozed.map((row) => (
              <li key={row.topic}>
                {row.topic} <span className="clp-num">until {row.until}</span>{' '}
                <button
                  type="button" className="digest__less"
                  onClick={() => { void attention.wake(row.topic).then(reload); }}
                >
                  wake it
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* The quiet mornings counted alongside the rest: "eleven of fourteen had
          nothing worth saying" is the difference between monitoring that works
          and monitoring that is noise. */}
      <p className="digest__looked">{looked.said}</p>
    </section>
  );
}

export function DigestView(): ReactElement {
  /** Topics told to quieten this session, so the button can confirm (D-72). */
  const [quieted, setQuieted] = useState<Set<string>>(new Set());
  /** Topics told "not this week", which is a date rather than a judgement. */
  const [snoozed, setSnoozed] = useState<Set<string>>(new Set());

  async function notNow(topic: string): Promise<void> {
    await attention.snooze(topic, 7);
    setSnoozed((prev: Set<string>) => new Set(prev).add(topic));
  }

  async function less(topic: string): Promise<void> {
    await digestsApi.feedback(topic, -1);
    setQuieted((prev: Set<string>) => new Set(prev).add(topic));
  }

  const { data, error, loading } = useResource(() => digestsApi.list());

  if (loading) return <Loading rows={5} />;
  if (error) return <Failed reason={error} />;

  const digests = data?.digests ?? [];
  const quiet = digests.filter((d) => d.quiet).length;

  return (
    <section className="stack">
      <PageHead
        title="Mornings"
        info={
          <>
            What Cleo had to say each day. Quiet mornings are kept but never sent
            — a daily message that is usually empty is one you stop reading.
          </>
        }
      >
        {digests.length > 0 && (
          <span className="clp-badge">
            {quiet} of {digests.length} quiet
          </span>
        )}
      </PageHead>

      <Listen />
      <WhatWasIgnored />

      {digests.length === 0 ? (
        <Empty title="No mornings yet" mark="lotus">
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
                    <li key={i} className="digest__item">
                      {item.text}
                      {/*
                        * How firmly it is known (D-128).
                        *
                        * Every line used to arrive in the same voice at the
                        * same weight, whether it was a date off a passport or
                        * an estimate from how long a bottle usually lasts. The
                        * word carries it; tone is a second channel (D-19 §4).
                        */}
                      {item.sure === 'guess' && (
                        <span className="digest__guess" title="Worked out from how long one usually lasts">
                          a guess
                        </span>
                      )}
                      {/*
                        * Less of this (D-72).
                        *
                        * Only on items that carry a topic: a follow-up you set
                        * yourself is not something the digest gets to decide
                        * you want less of.
                        */}
                      {item.topic && (
                        <button
                          type="button" className="digest__less"
                          disabled={quieted.has(item.topic)}
                          onClick={() => void less(item.topic!)}
                        >
                          {quieted.has(item.topic) ? 'noted' : 'less of this'}
                        </button>
                      )}
                      {/*
                        * Not now (D-126), which is a different thing from less
                        * of this: that is a permanent judgement about a
                        * subject, and this is a date, and it passes.
                        */}
                      {item.topic && (
                        <button
                          type="button" className="digest__less"
                          disabled={snoozed.has(item.topic)}
                          onClick={() => void notNow(item.topic!)}
                        >
                          {snoozed.has(item.topic) ? 'asleep for a week' : 'not this week'}
                        </button>
                      )}
                    </li>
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
