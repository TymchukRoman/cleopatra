import { useState, type ReactElement } from 'react';
import { api, type Cartouche as CartoucheData } from './api.js';
import { Empty, Loading, Failed, useResource } from './views.js';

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
 *     never dimmed or gray-on-gray.
 *   - **One deliberate action** to approve, and **no bulk-approve anywhere**.
 *   - It **pulses once on arrival and then holds still**. A permanently pulsing
 *     approval is countdown-pressure styling, which §12 forbids.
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
        When I want to do something irreversible — message someone, delete something
        outside my workspace, spend money — it stops here and shows you the exact
        thing it would do.
      </Empty>
    );
  }

  return (
    <div>
      {data.approvals.map((c: CartoucheData) => (
        <section className="cartouche" key={c.id} aria-labelledby={`c-${c.id}`}>
          <h2 className="cartouche-title" id={`c-${c.id}`}>Approval needed</h2>
          <pre className="cartouche-payload">{c.text}</pre>
          <div className="cartouche-actions">
            {c.buttons.map((b) => (
              <button
                key={b.action}
                className="btn cartouche-btn"
                type="button"
                disabled={busy === c.id}
                onClick={() => void decide(c.id, b.action)}
              >
                {b.label}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
