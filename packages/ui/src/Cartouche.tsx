import { useState, type ReactElement } from 'react';
import {
  api, shortlists, questions as questionsApi, plans as plansApi,
  type Cartouche as CartoucheData,
} from './api.js';
import { Empty, Loading, Failed, useResource, badgeTone, relative } from './views/shared.js';

/**
 * The cartouche — the most important object in the product (Design §2, §8).
 *
 * Its rules are safety rules wearing a design costume, and the component enforces
 * all of them:
 *
 *   - The **exact payload**, rendered from the same server-side renderer the chat
 *     channels use. Never a summary, never this component's own idea of what the
 *     action is.
 *   - **Approve and Deny at equal weight** — same size, same prominence, Deny
 *     never dimmed or gray-on-gray. Neither is the design system's gold-filled
 *     primary, because making Approve the primary action is a thumb on the scale.
 *   - **One deliberate action** to approve, and **no bulk-approve anywhere**.
 *   - It **rises once on arrival and then holds still**. A permanently pulsing
 *     approval is countdown-pressure styling, which §12 forbids.
 *
 * It is drawn with `clp-frame`, the design system's chamfered gold border. That
 * is not decoration reached for: the frame is cut to a pylon silhouette and
 * reserved for one premium moment per view — and a cartouche is, literally, a
 * frame drawn around a name to mark it as sovereign. The one object in the
 * product that most deserves the treatment is the one the system designed it for.
 *
 * It renders the card's **parts** rather than the chat channels' flat string.
 * That string carries Telegram's markdown, so this page was showing literal
 * triple-backticks around the payload and a second copy of the title it already
 * had above. The payload itself is unchanged and unabridged — the formatting
 * moved, not the content.
 */

/**
 * What was already decided (D-62).
 *
 * Every approval carries `decidedAt`, and a denial carries the reason — and no
 * screen showed either. This is the tier-3 audit trail, wanted most after
 * something has gone wrong: "did I approve that, and what was it?"
 *
 * The exact payload is deliberately absent. D-11 makes it the thing you
 * approve; a settled decision needs to be recognisable, not re-approvable.
 */
function Decided({ rows }: {
  rows: { id: string; tool: string; status: string; decidedAt: string | null; reason: string | null }[];
}): ReactElement | null {
  if (rows.length === 0) return null;

  return (
    <section className="decided">
      <h3 className="clp-caps section-title">Already decided</h3>
      <ul className="settings-list">
        {rows.map((row) => (
          <li className="settings-row" key={row.id}>
            <span className={`clp-badge ${badgeTone(row.status)}`}>{row.status}</span>
            <span className="settings-row__what clp-num">{row.tool}</span>
            {row.reason && <span className="settings-row__what">{row.reason}</span>}
            <span className="settings-row__when">
              {row.decidedAt ? relative(row.decidedAt) : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A shortlist she came back with instead of a decision (D-72, Blueprint §10).
 *
 * On this screen because this is "what is waiting on you", and deliberately
 * *not* rendered as a cartouche. A cartouche is a permission gate: one exact
 * payload, Approve or Deny at equal weight, no bulk anything (D-11). A
 * shortlist is a preference: several things are all allowed, and dressing it in
 * the same frame would teach the owner to read the most important object in the
 * product as a menu.
 *
 * So it is a plain card, the options are ordinary buttons, and "none of these"
 * sits with them rather than being styled as a refusal — because it is an
 * answer, not a rejection.
 *
 * Every string here crossed the untrusted boundary as a typed extract: bounded
 * labels and name/value facts, no prose field anywhere (Concerns §2). The host
 * is shown beside a link so where it goes is legible before it is clicked.
 */
function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'somewhere unreadable';
  }
}

function Shortlists(): ReactElement | null {
  const { data, reload } = useResource(() => shortlists.list());
  const [busy, setBusy] = useState<string | null>(null);
  // A press that did not go through says so; it was a silent rejection (UI audit B1).
  const [failure, setFailure] = useState<string | null>(null);

  const waiting = (data?.sets ?? []).filter((s) => s.decidedAt === null);
  if (waiting.length === 0) return null;

  async function choose(id: string, choice: number | null): Promise<void> {
    setBusy(id); setFailure(null);
    try {
      await shortlists.choose(id, choice);
      reload();
    } catch (err) {
      ((err) => setFailure(`That did not go through: ${err instanceof Error ? err.message : String(err)} Try again.`))(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {failure && <p className="clp-field__error" role="alert">{failure}</p>}
      {waiting.map((set) => (
        <section className="clp-card shortlist" key={set.id}>
          <span className="clp-caps">Cleo went and looked</span>
          <h2 className="shortlist__question">{set.question}</h2>

          <div className="shortlist__options">
            {set.options.map((option, index) => (
              <div className="shortlist__option" key={option.label}>
                <div className="shortlist__label">{option.label}</div>
                {option.facts.length > 0 && (
                  <dl className="shortlist__facts">
                    {option.facts.map((fact) => (
                      <div className="shortlist__fact" key={fact.name}>
                        <dt>{fact.name}</dt>
                        <dd className="clp-num">{fact.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {option.url && (
                  <a className="shortlist__link" href={option.url}
                     target="_blank" rel="noreferrer noopener">
                    {host(option.url)}
                  </a>
                )}
                <button
                  type="button" className="clp-btn clp-btn--secondary clp-btn--sm"
                  disabled={busy === set.id}
                  onClick={() => void choose(set.id, index)}
                >
                  Take this one
                </button>
              </div>
            ))}
          </div>

          {/* An answer, not a cancel — and saying so is what stops the same
              shortlist arriving again tomorrow. */}
          <button
            type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
            disabled={busy === set.id}
            onClick={() => void choose(set.id, null)}
          >
            None of these
          </button>
        </section>
      ))}
    </div>
  );
}

/**
 * A question a run stopped to ask (ledger #128).
 *
 * Beside the shortlists on this screen, and deliberately the plainest thing on
 * it: one line and a text field. An approval is a cartouche because it is
 * permission for an exact payload; a shortlist is a card because it is a
 * choice; this is neither, and dressing it up would make three different
 * waits look like one.
 *
 * The suggestions are buttons *and* the field stays. That is the whole reason
 * this is not a shortlist — the answer space is open, and rendering only the
 * suggestions would quietly close it.
 */
function Questions(): ReactElement | null {
  const { data, reload } = useResource(() => questionsApi.list());
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const waiting = data?.questions ?? [];
  if (waiting.length === 0) return null;

  async function send(id: string, answer: string): Promise<void> {
    if (!answer.trim()) return;
    setBusy(id); setFailure(null);
    try {
      await questionsApi.answer(id, answer);
      setDraft((d) => ({ ...d, [id]: '' }));
      reload();
    } catch (err) {
      ((err) => setFailure(`That did not go through: ${err instanceof Error ? err.message : String(err)} Try again.`))(err);
    } finally {
      setBusy(null);
    }
  }

  async function skip(id: string): Promise<void> {
    setBusy(id); setFailure(null);
    try {
      await questionsApi.decline(id);
      reload();
    } catch (err) {
      ((err) => setFailure(`That did not go through: ${err instanceof Error ? err.message : String(err)} Try again.`))(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {failure && <p className="clp-field__error" role="alert">{failure}</p>}
      {waiting.map((q) => (
        <section className="clp-card question" key={q.id}>
          <span className="clp-caps">Cleo needs to know</span>
          <p className="question__text">{q.question}</p>

          {q.suggestions.length > 0 && (
            <div className="question__suggestions">
              {q.suggestions.map((s) => (
                <button
                  key={s} type="button" className="clp-btn clp-btn--secondary clp-btn--sm"
                  disabled={busy === q.id} onClick={() => void send(q.id, s)}
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <form
            className="question__form"
            onSubmit={(e) => { e.preventDefault(); void send(q.id, draft[q.id] ?? ''); }}
          >
            <input
              className="clp-input" value={draft[q.id] ?? ''}
              aria-label="Your answer"
              placeholder={q.suggestions.length > 0 ? 'or say something else' : 'Your answer'}
              onChange={(e) => setDraft((d) => ({ ...d, [q.id]: e.target.value }))}
            />
            {/* Secondary, not the gold fill. This file is the approvals
                screen, and the design contract keeps a filled button out of it
                entirely so nothing here reads as the recommended action —
                asserted by `tests/e2e/accessibility.test.ts`. */}
            <button
              type="submit" className="clp-btn clp-btn--secondary clp-btn--sm"
              disabled={busy === q.id || !(draft[q.id] ?? '').trim()}
            >
              Answer
            </button>
            {/* Refusing is an answer, and has to end the wait — otherwise the
                run is blocked for ever on something the owner decided not to
                say. */}
            <button
              type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
              disabled={busy === q.id} onClick={() => void skip(q.id)}
            >
              Rather not say
            </button>
          </form>
        </section>
      ))}
    </div>
  );
}

/**
 * A plan, before the time is spent (ledger #123).
 *
 * The steps are editable in place, because that is the whole difference
 * between this and a confirmation dialog: the step worth changing is usually
 * one of several rather than all of them, and a plan you can only accept or
 * reject teaches the owner to accept.
 *
 * On this screen with the other things waiting, and plain like the question
 * beside it — an approval is a cartouche because it is permission for an exact
 * payload, and dressing four different waits alike would make them read alike.
 */
function Plans(): ReactElement | null {
  const { data, reload } = useResource(() => plansApi.list());
  const [edits, setEdits] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const waiting = data?.plans ?? [];
  if (waiting.length === 0) return null;

  const stepsOf = (plan: { id: string; steps: string[] }): string[] =>
    edits[plan.id] ?? plan.steps;

  function change(id: string, index: number, value: string, current: string[]): void {
    const next = [...current];
    next[index] = value;
    setEdits((e) => ({ ...e, [id]: next }));
  }

  function drop(id: string, index: number, current: string[]): void {
    setEdits((e) => ({ ...e, [id]: current.filter((_, i) => i !== index) }));
  }

  async function decide(id: string, verb: 'approve' | 'abandon', steps: string[]): Promise<void> {
    setBusy(id); setFailure(null);
    try {
      if (verb === 'approve') await plansApi.approve(id, steps);
      else await plansApi.abandon(id);
      reload();
    } catch (err) {
      ((err) => setFailure(`That did not go through: ${err instanceof Error ? err.message : String(err)} Try again.`))(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      {failure && <p className="clp-field__error" role="alert">{failure}</p>}
      {waiting.map((plan) => {
        const steps = stepsOf(plan);
        const changed = edits[plan.id] !== undefined;

        return (
          <section className="clp-card plan" key={plan.id}>
            <span className="clp-caps">Before Cleo starts</span>
            <p className="plan__goal">{plan.goal}</p>

            <ol className="plan__steps">
              {steps.map((step, i) => (
                <li className="plan__step" key={i}>
                  <input
                    className="clp-input clp-input--sm" value={step}
                    aria-label={`Step ${i + 1}`}
                    onChange={(e) => change(plan.id, i, e.target.value, steps)}
                  />
                  <button
                    type="button" className="link-remove"
                    aria-label={`Drop step ${i + 1}`}
                    onClick={() => drop(plan.id, i, steps)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ol>

            <div className="plan__actions">
              <button
                type="button" className="clp-btn clp-btn--secondary clp-btn--sm"
                disabled={busy === plan.id || steps.length < 2}
                onClick={() => void decide(plan.id, 'approve', steps)}
              >
                {changed ? 'Go, with my changes' : 'Go ahead'}
              </button>
              <button
                type="button" className="clp-btn clp-btn--ghost clp-btn--sm"
                disabled={busy === plan.id}
                onClick={() => void decide(plan.id, 'abandon', steps)}
              >
                Never mind
              </button>
              {steps.length < 2 && (
                <span className="plan__warn">A plan needs at least two steps.</span>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function Approvals(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.approvals());
  const [busy, setBusy] = useState<string | null>(null);
  // Per card, so a decision that did not go through says so where it was
  // made. It was a silent unhandled rejection: the card re-enabled and looked
  // exactly as if nothing had been pressed (UI audit B1).
  const [failed, setFailed] = useState<Record<string, string>>({});

  async function decide(id: string, decision: 'approve' | 'deny'): Promise<void> {
    setBusy(id);
    setFailed((f) => { const next = { ...f }; delete next[id]; return next; });
    try {
      await api.decideApproval(id, decision);
      reload();
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      setFailed((f) => ({ ...f, [id]: `That did not go through: ${why} Nothing was decided; try again.` }));
    } finally {
      setBusy(null);
    }
  }

  // Skeletons only before there is anything to show: a reload after a
  // decision keeps the cards on screen instead of flashing them away.
  if (loading && !data) return <Loading rows={3} />;
  if (error) return <Failed reason={error} />;

  if (!data || data.approvals.length === 0) {
    return (
      <>
      {/* A shortlist or a question is waiting on you too, even when no
          approval is (D-72, ledger #128). */}
      <Plans />
      <Questions />
      <Shortlists />
      <Empty title="Nothing waiting on you" mark="shen">
        When Cleo wants to do something irreversible — message someone, delete
        something outside the workspace, install software — it stops here and shows
        you the exact thing it would do.
      </Empty>
      {/* The record still stands even when nothing is waiting — in fact that
          is when you are most likely to be looking for it (D-62). */}
      <Decided rows={data?.decided ?? []} />
      </>
    );
  }

  return (
    <div className="stack">
      <Plans />
      <Questions />
      <Shortlists />
      {data.approvals.map((c: CartoucheData) => (
        <section className="clp-frame cartouche" key={c.id} aria-labelledby={`c-${c.id}`}>
          <div className="clp-frame__inner">
            <h2 className="cartouche__title clp-caps" id={`c-${c.id}`}>{c.title}</h2>

            <p className="cartouche__lede">
              Cleo wants to run <span className="clp-num">{c.tool}</span>. Exactly this:
            </p>
            {/* The exact payload, monospaced so it is read precisely. */}
            <pre className="clp-code cartouche__payload">{c.payload}</pre>

            <p className="cartouche__why"><span className="clp-caps">Why</span> {c.rationale}</p>
            {/* Stated, not counted down. A ticking clock on an approval is the
                pressure styling Design §12 forbids; a sentence is not. */}
            <p className="cartouche__expiry">{c.expiry}</p>

            <div className="cartouche__actions">
              {c.buttons.map((b) => (
                <button
                  key={b.action}
                  className="clp-btn clp-btn--secondary clp-btn--md cartouche__btn"
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => void decide(c.id, b.action)}
                >
                  {b.label}
                </button>
              ))}
            </div>
            {failed[c.id] && <p className="clp-field__error" role="alert">{failed[c.id]}</p>}
          </div>
        </section>
      ))}
      <Decided rows={data.decided ?? []} />
    </div>
  );
}
