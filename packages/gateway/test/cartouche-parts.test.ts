import { describe, it, expect } from 'vitest';
import { cartoucheParts, renderCartouche } from '../src/channels/cartouche.js';
import type { Approval } from '../src/tiers/approvals.js';

/**
 * The cartouche, for a surface that is not a chat.
 *
 * `renderCartouche` produces one flat string with Telegram's markdown in it —
 * a fenced block around the payload, a leading "⬥ APPROVAL NEEDED". That is
 * right for a message competing in a feed, and wrong for the dashboard, which
 * put the string in a `<pre>` and so displayed the literal backticks and a
 * second copy of the title the card already had above it.
 *
 * So the parts are exported separately. **Not a summary** — every field of the
 * payload survives, which is the whole of D-11. What changes is who does the
 * formatting.
 */

const approval = (payload: unknown): Approval => ({
  id: 'a1',
  taskId: 't1',
  claudeSessionId: 's1',
  tool: 'host_exec',
  payload,
  rationale: 'because you asked',
  status: 'pending',
  createdAt: new Date('2026-08-24T12:00:00Z'),
  wakingElapsedMs: 0,
});

describe('the parts a dashboard needs', () => {
  it('carries no chat markup', () => {
    const parts = cartoucheParts(approval({ command: 'npm install -g x' }), 60_000);
    expect(parts.payload).not.toContain('```');
    expect(parts.title).not.toContain('⬥');
  });

  it('keeps every field of the payload, exactly (D-11)', () => {
    // The formatting is presentation. Dropping, reordering into a summary, or
    // eliding a field would be the thing the whole tier exists to prevent.
    const parts = cartoucheParts(approval({
      repoId: '8ee07347-da3e-4a17', repo: 'novella-web', command: 'git push --force',
    }), 60_000);

    expect(parts.payload).toContain('8ee07347-da3e-4a17');
    expect(parts.payload).toContain('novella-web');
    expect(parts.payload).toContain('git push --force');
  });

  it('renders a string payload as itself, not as a quoted JSON string', () => {
    expect(cartoucheParts(approval('rm -rf /tmp/x'), 60_000).payload).toBe('rm -rf /tmp/x');
  });

  it('still says what it is and why, and when it lapses', () => {
    const parts = cartoucheParts(approval({ command: 'x' }), 6 * 60 * 60 * 1000);
    expect(parts.tool).toBe('host_exec');
    expect(parts.rationale).toBe('because you asked');
    expect(parts.expiry).toMatch(/waking hours/);
  });

  it('leaves the chat rendering alone — it still fences the payload', () => {
    // The channels need the markdown. Both surfaces are served, neither is
    // served the other's format.
    expect(renderCartouche(approval({ command: 'x' }), 60_000).text).toContain('```');
  });
});
