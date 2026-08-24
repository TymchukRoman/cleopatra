import { useState, type ReactElement } from 'react';
import { api, type Cartouche as CartoucheData } from './api.js';
import { Empty, Loading, Failed, useResource } from './views/shared.js';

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

export function Approvals(): ReactElement {
  const { data, error, loading, reload } = useResource(() => api.approvals());
  const [busy, setBusy] = useState<string | null>(null);

  async function decide(id: string, decision: 'approve' | 'deny'): Promise<void> {
    setBusy(id);
    try {
      await api.decideApproval(id, decision);
      reload();
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <Loading rows={3} />;
  if (error) return <Failed reason={error} />;

  if (!data || data.approvals.length === 0) {
    return (
      <Empty title="Nothing waiting on you">
        When she wants to do something irreversible — message someone, delete
        something outside her workspace, install software — it stops here and shows
        you the exact thing it would do.
      </Empty>
    );
  }

  return (
    <div className="stack">
      {data.approvals.map((c: CartoucheData) => (
        <section className="clp-frame cartouche" key={c.id} aria-labelledby={`c-${c.id}`}>
          <div className="clp-frame__inner">
            <h2 className="cartouche__title clp-caps" id={`c-${c.id}`}>{c.title}</h2>

            <p className="cartouche__lede">
              Cleopatra wants to run <span className="clp-num">{c.tool}</span>. Exactly this:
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
          </div>
        </section>
      ))}
    </div>
  );
}
