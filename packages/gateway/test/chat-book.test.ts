import { describe, it, expect, beforeEach } from 'vitest';
import { Store } from '../src/store/store.js';
import { ChatBook } from '../src/chat/chat.js';

/**
 * Conversations (issue 2).
 *
 * The bug report was exact: start a chat, get an answer, reload, and the list
 * says "No conversation yet". Nothing was writing anything down. The websocket
 * held the whole conversation in a React state array and the server held a
 * `claude` session id with no transcript attached to it.
 *
 * Which means the resume was worse than it looked: the model still had the
 * context, so Cleopatra remembered a conversation the owner could no longer see.
 */

let store: Store;
let chats: ChatBook;

beforeEach(() => {
  store = Store.open(':memory:');
  chats = new ChatBook(store);
});

describe('a conversation is written down as it happens', () => {
  it('creates one on the first message and titles it from what was said', () => {
    const conversation = chats.open({ surface: 'web' });
    chats.record(conversation.id, { role: 'owner', text: 'How do I add a CSV export to Novella?' });

    const listed = chats.list()[0]!;
    expect(listed.title).toBe('How do I add a CSV export to Novella?');
    expect(listed.messages).toBe(1);
  });

  it('shortens a long first message into a title, on a word boundary', () => {
    const conversation = chats.open({ surface: 'web' });
    chats.record(conversation.id, {
      role: 'owner',
      text: 'I have been thinking about whether the export should be streamed or buffered, '
        + 'because the files are large enough that holding one in memory is a real question',
    });

    const title = chats.list()[0]!.title;
    expect(title.length).toBeLessThanOrEqual(64);
    expect(title).not.toMatch(/\s$/);
    // A title cut mid-word reads like a bug; one that says it was cut does not.
    expect(title.endsWith('…')).toBe(true);
  });

  it('titles from the owner, never from the answer', () => {
    // Cleopatra's reply is the longest text in the room and would win every
    // time. The question is what the conversation is *about*.
    const conversation = chats.open({ surface: 'web' });
    chats.record(conversation.id, { role: 'cleopatra', text: 'Certainly! Here is a long answer.' });
    expect(chats.list()[0]!.title).toBe('New conversation');
  });

  it('gives each conversation its own session key, so two chats do not share a mind', () => {
    // The old code used one key, `chat:web`, for everything. Every conversation
    // resumed the same `claude` session, so opening a second one continued the
    // first — with the owner looking at an empty pane.
    const first = chats.open({ surface: 'web' });
    const second = chats.open({ surface: 'web' });
    expect(first.sessionKey).not.toBe(second.sessionKey);
  });

  it('replays what was said, in order', () => {
    const conversation = chats.open({ surface: 'web' });
    chats.record(conversation.id, { role: 'owner', text: 'first' });
    chats.record(conversation.id, { role: 'cleopatra', text: 'second', meta: { turns: 1 } });

    const messages = chats.messages(conversation.id);
    expect(messages.map((m) => m.text)).toEqual(['first', 'second']);
    expect(messages[1]?.meta).toEqual({ turns: 1 });
  });

  it('sorts the most recently used first', () => {
    const older = chats.open({ surface: 'web' });
    const newer = chats.open({ surface: 'web' });
    chats.record(older.id, { role: 'owner', text: 'brought back to the top' });

    expect(chats.list()[0]?.id).toBe(older.id);
    expect(chats.list()[1]?.id).toBe(newer.id);
  });
});

describe('housekeeping', () => {
  it('renames on request', () => {
    const conversation = chats.open({ surface: 'web' });
    expect(chats.rename(conversation.id, 'The export question')).toBe(true);
    expect(chats.list()[0]?.title).toBe('The export question');
  });

  it('deletes a conversation and its messages', () => {
    const conversation = chats.open({ surface: 'web' });
    chats.record(conversation.id, { role: 'owner', text: 'hello' });

    expect(chats.remove(conversation.id)).toBe(true);
    expect(chats.list()).toHaveLength(0);
    expect(store.listMessages(conversation.id)).toHaveLength(0);
  });

  it('drops empty conversations rather than littering the list', () => {
    // Opening the chat page and typing nothing must not leave a row behind. The
    // sidebar fills with "New conversation" and none of them is the one you want.
    chats.open({ surface: 'web' });
    chats.open({ surface: 'web' });
    const kept = chats.open({ surface: 'web' });
    chats.record(kept.id, { role: 'owner', text: 'said something' });

    expect(chats.pruneEmpty()).toBe(2);
    expect(chats.list().map((c) => c.id)).toEqual([kept.id]);
  });

  it('belongs to a project when it was started from one', () => {
    store.putProject({
      id: 'p1', name: 'Novella', summary: '', state: 'active', createdAt: new Date().toISOString(),
    });
    const conversation = chats.open({ surface: 'web', projectId: 'p1' });
    expect(chats.list({ projectId: 'p1' }).map((c) => c.id)).toEqual([conversation.id]);
    expect(chats.list({ projectId: null })).toHaveLength(0);
  });

  it('refuses to file a conversation under a project that does not exist', () => {
    // The foreign key is doing real work here: a typo'd project id would
    // otherwise produce a conversation filed under nothing, visible nowhere.
    expect(() => chats.open({ surface: 'web', projectId: 'not-a-project' })).toThrow();
  });
});
