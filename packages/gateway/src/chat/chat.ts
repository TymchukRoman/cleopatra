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

  open(input: { surface: string; projectId?: string | null; title?: string }): ConversationRow {
    const id = randomUUID();
    return this.store.createConversation({
      id,
      title: input.title?.trim() || UNTITLED,
      surface: input.surface,
      projectId: input.projectId ?? null,
      // Per conversation, so resuming continues *this* one (see the header).
      sessionKey: `chat:${input.surface}:${id}`,
    });
  }

  get(id: string): ConversationRow | null {
    return this.store.getConversation(id);
  }

  list(filter: { projectId?: string | null; limit?: number } = {}): ConversationRow[] {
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
