import { randomUUID } from 'node:crypto';
import type { Store, ConversationRow, MessageRow } from '../store/store.js';

/**
 * Conversations, written down.
 *
 * This did not exist, and its absence produced the most disorienting bug in the
 * product: the model remembered a conversation the owner could not see. The
 * websocket kept the transcript in a React state array and the server kept a
 * `claude` session id with nothing attached to it, so a reload wiped the visible
 * half of a conversation the invisible half was still resuming.
 *
 * Two rules come out of that:
 *
 *   **The transcript is the record, not the model's memory.** What the owner can
 *   read and what Cleopatra resumes are the same object, or they drift.
 *
 *   **One session key per conversation.** The old code used a single global
 *   `chat:web`, which meant every conversation resumed the same session — start
 *   a second one and it silently continued the first.
 */

const TITLE_MAX = 64;
const UNTITLED = 'New conversation';

/**
 * A title from the first thing the owner said.
 *
 * From the *owner* specifically: Cleopatra's reply is always the longest text in
 * the room and would win every time, but the question is what the conversation
 * is about, and that is the part the owner typed.
 */
export function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return UNTITLED;
  if (flat.length <= TITLE_MAX) return flat;

  const cut = flat.slice(0, TITLE_MAX - 1);
  const boundary = cut.lastIndexOf(' ');
  // A title cut mid-word reads like a rendering bug. One that admits it was cut
  // reads like a title.
  return `${(boundary > TITLE_MAX / 2 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

export class ChatBook {
  constructor(private readonly store: Store) {}

  open(input: { surface: string; title?: string }): ConversationRow {
    const id = randomUUID();
    return this.store.createConversation({
      id,
      title: input.title?.trim() || UNTITLED,
      surface: input.surface,
      // Per conversation, so resuming continues *this* one (see the header).
      sessionKey: `chat:${input.surface}:${id}`,
    });
  }

  get(id: string): ConversationRow | null {
    return this.store.getConversation(id);
  }

  list(filter: { limit?: number } = {}): ConversationRow[] {
    return this.store.listConversations(filter);
  }

  messages(id: string): MessageRow[] {
    return this.store.listMessages(id);
  }

  /** Appends a message, and names the conversation if it is still unnamed. */
  record(
    conversationId: string,
    message: { role: 'owner' | 'cleopatra'; text: string; meta?: unknown },
  ): MessageRow {
    const row = this.store.appendMessage({ conversationId, ...message });

    const conversation = this.store.getConversation(conversationId);
    if (conversation && conversation.title === UNTITLED && message.role === 'owner') {
      this.store.renameConversation(conversationId, titleFrom(message.text));
    }
    return row;
  }

  /**
   * Splits a conversation so a different direction can be tried (D-72).
   *
   * Chat was one line with no branches: a conversation that had gone somewhere
   * useful and then somewhere wrong could be continued or deleted, and there
   * was no way to go back to the good part and take it elsewhere. Starting
   * over meant retyping the half that worked.
   *
   * The fork gets **its own session key**, and that is the important part. The
   * captured fixtures settle what `--resume` does: `long-stream` and the
   * `resume` capture taken from it report the *same* `session_id`, so resuming
   * continues one session rather than branching it. Two conversations sharing
   * a key would therefore interleave into a single upstream thread and the
   * fork would corrupt the thing it was forked from.
   *
   * So the model is caught up the only way that keeps them separate: the
   * carried transcript is handed to it once, on the fork's first turn. That is
   * what `forkedFrom` records, and why it is cleared afterwards.
   */
  fork(id: string, through?: string | null): ConversationRow | null {
    const source = this.get(id);
    if (!source) return null;

    const newId = randomUUID();
    return this.store.forkConversation({
      id: newId,
      sourceId: id,
      title: `${source.title} (fork)`.slice(0, 120),
      sessionKey: `chat:${source.surface}:${newId}`,
      through: through ?? null,
    });
  }

  /**
   * What to tell a fork's model before its first turn.
   *
   * Empty for everything else, which is the common case — this is on the hot
   * path of every message sent.
   */
  seedFor(conversation: ConversationRow): string {
    if (!conversation.forkedFrom) return '';

    const carried = this.messages(conversation.id);
    if (carried.length === 0) return '';

    return [
      'This conversation continues from an earlier one. Here is what was said,',
      'for context. Do not respond to it — answer the message that follows.',
      '',
      ...carried.map((m) => `${m.role === 'owner' ? 'Owner' : 'You'}: ${m.text}`),
      '',
      '--- the earlier conversation ends here ---',
      '',
    ].join('\n');
  }

  /** Called once the seed has been sent, so it is never sent twice. */
  seeded(id: string): void {
    this.store.clearFork(id);
  }

  rename(id: string, title: string): boolean {
    const trimmed = title.trim().slice(0, 120);
    if (!trimmed) return false;
    return this.store.renameConversation(id, trimmed);
  }

  remove(id: string): boolean {
    return this.store.deleteConversation(id);
  }

  /**
   * Drops conversations nobody ever said anything in.
   *
   * Opening the chat page and typing nothing must not leave a row behind, or the
   * list fills with "New conversation" and none of them is the one being looked
   * for. Run at boot and whenever a new one is opened.
   */
  pruneEmpty(): number {
    let removed = 0;
    for (const conversation of this.list({ limit: 200 })) {
      if (conversation.messages === 0) {
        this.store.deleteConversation(conversation.id);
        removed++;
      }
    }
    return removed;
  }
}
