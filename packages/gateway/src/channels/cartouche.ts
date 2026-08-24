import type { Approval } from '../tiers/approvals.js';

/**
 * The cartouche — the approval card (Design §8, §9; D-11).
 *
 * This is the single most important UX object in the product, and its rules are
 * safety rules wearing a design costume:
 *
 *   - It shows the **exact payload**. Never Cleopatra's description of the
 *     payload — that is precisely what an injected instruction would want to
 *     control, and it is why `notify(owner)` being allowed from an untrusted run
 *     is survivable at all (Concerns §1).
 *   - **Approve and Deny have equal weight.** No dimmed Deny, no countdown
 *     pressure styling. Design §12 keeps this when it discarded everything else.
 *   - **Approve / Deny only.** Edit was removed (D-11): it implied a payload
 *     editor for every payload type and had no coherent form in an inline
 *     keyboard. To change something, deny and re-instruct.
 *
 * Rendering is channel-agnostic here and adapted per platform, so a rule cannot be
 * implemented for Telegram and forgotten for Discord.
 */

export interface CartoucheButton {
  label: string;
  action: 'approve' | 'deny';
  /** Callback data / custom id. */
  value: string;
}

export interface RenderedCartouche {
  text: string;
  buttons: CartoucheButton[];
}

function formatPayload(payload: unknown): string {
  if (typeof payload === 'string') return payload;
  return JSON.stringify(payload, null, 2);
}

function formatExpiry(approval: Approval, ttlWakingMs: number): string {
  if (approval.hardDeadline) {
    const at = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false,
    }).format(approval.hardDeadline);
    return `Must be decided before ${at}.`;
  }
  const hours = Math.round((ttlWakingMs - approval.wakingElapsedMs) / 3_600_000);
  // "Waking hours" is stated because the clock genuinely pauses overnight, and a
  // countdown that silently stops would look broken rather than considerate.
  return `Auto-denies after about ${hours} more waking hours — the clock pauses during quiet hours.`;
}

/**
 * The same card, in parts, for a surface that is not a chat.
 *
 * The dashboard was being handed `renderCartouche`'s flat string and putting it
 * in a `<pre>` — so it displayed Telegram's literal backticks and a second copy
 * of the title the card already had above it. A chat message has to carry its
 * own heading and fence its own code because it competes in a feed; a card on a
 * screen does not.
 *
 * This is **not** a summary. Every field of the payload survives verbatim —
 * that is the whole of D-11 — and only the formatting moves from the string to
 * the component.
 */
export interface CartoucheParts {
  title: string;
  tool: string;
  /** The exact payload, formatted for reading. Nothing dropped, nothing added. */
  payload: string;
  rationale: string;
  expiry: string;
  buttons: CartoucheButton[];
}

export function cartoucheParts(approval: Approval, ttlWakingMs: number): CartoucheParts {
  return {
    title: 'Approval needed',
    tool: approval.tool,
    payload: formatPayload(approval.payload),
    rationale: approval.rationale,
    expiry: formatExpiry(approval, ttlWakingMs),
    buttons: [
      { label: 'Approve', action: 'approve', value: `approve:${approval.id}` },
      { label: 'Deny', action: 'deny', value: `deny:${approval.id}` },
    ],
  };
}

export function renderCartouche(approval: Approval, ttlWakingMs: number): RenderedCartouche {
  const text = [
    '⬥ APPROVAL NEEDED',
    '',
    `Cleopatra wants to run: ${approval.tool}`,
    '',
    'Exactly this:',
    '```',
    formatPayload(approval.payload),
    '```',
    '',
    `Why: ${approval.rationale}`,
    '',
    formatExpiry(approval, ttlWakingMs),
  ].join('\n');

  return {
    text,
    // Equal weight, and Approve is not pre-selected or first-by-default in any
    // way a platform might treat as a primary action.
    buttons: [
      { label: 'Approve', action: 'approve', value: `approve:${approval.id}` },
      { label: 'Deny', action: 'deny', value: `deny:${approval.id}` },
    ],
  };
}

/**
 * What the original message becomes after a decision.
 *
 * The card is edited in place rather than replied to, so chat history reads
 * truthfully when scrolled back through months later — an approval that shows as
 * pending forever is a history that lies (Design §9).
 */
export function renderResolved(approval: Approval): string {
  const at = approval.decidedAt
    ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })
        .format(approval.decidedAt)
    : '';

  switch (approval.status) {
    case 'approved':
      return `✓ Approved ${at} — ${approval.tool} ran.`;
    case 'denied':
      return `✗ Denied ${at}${approval.denialReason ? ` — ${approval.denialReason}` : ''}.`;
    case 'expired':
      return `⌛ Expired — not carried out. Ask again if you still want it.`;
    default:
      return `⬥ Waiting for your decision on ${approval.tool}.`;
  }
}
