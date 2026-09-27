import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/store.js';
import { ChatBook } from '../src/chat/chat.js';

/**
 * Forking a conversation (D-72).
 *
 * Chat was one line with no branches. A conversation that had gone somewhere
 * useful and then somewhere wrong could be continued or deleted, and going back
 * to the good part meant retyping it.
 *
 * The dangerous half is the session. The captured fixtures settle what
 * `--resume` does — `long-stream` and the `resume` capture taken from it report
 * the *same* `session_id`, so resuming continues one session rather than
 * branching it. Two conversations sharing a key would interleave into a single
 * upstream thread, and the fork would corrupt the thing it was forked from.
 */

let dir: string;
let store: Store;
let chats: ChatBook;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-fork-'));
  store = Store.open(join(dir, 'cleopatra.sqlite'));
  chats = new ChatBook(store);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function withThree(): { id: string; ids: string[] } {
  const conversation = chats.open({ surface: 'web', title: 'Pricing' });
  const ids = [
    chats.record(conversation.id, { role: 'owner', text: 'How should we price it?' }).id,
    chats.record(conversation.id, { role: 'cleopatra', text: 'Three tiers.' }).id,
    chats.record(conversation.id, { role: 'owner', text: 'Actually, scrap that.' }).id,
  ];
  return { id: conversation.id, ids };
}

describe('splitting a conversation', () => {
  it('carries the transcript into a conversation of its own', () => {
    const { id } = withThree();
    const forked = chats.fork(id)!;

    expect(forked.id).not.toBe(id);
    expect(chats.messages(forked.id).map((m) => m.text))
      .toEqual(['How should we price it?', 'Three tiers.', 'Actually, scrap that.']);
  });

  it('gives the fork its own session key, so the two cannot interleave', () => {
    const { id } = withThree();
    const forked = chats.fork(id)!;
    expect(forked.sessionKey).not.toBe(chats.get(id)!.sessionKey);
  });

  it('stops at the message it was told to stop at', () => {
    const { id, ids } = withThree();
    const forked = chats.fork(id, ids[1])!;
    expect(chats.messages(forked.id).map((m) => m.text))
      .toEqual(['How should we price it?', 'Three tiers.']);
  });

  it('refuses a message that is not in that conversation', () => {
    /**
     * Not "all of it". The owner pointed at a place, and copying somewhere
     * else is a worse answer than refusing.
     */
    const { id } = withThree();
    expect(chats.fork(id, 'no-such-message')).toBeNull();
  });

  it('refuses to fork something that does not exist', () => {
    expect(chats.fork('no-such-conversation')).toBeNull();
  });

  it('owns its copies, so deleting the original leaves the fork whole', () => {
    const { id } = withThree();
    const forked = chats.fork(id)!;
    chats.remove(id);
    expect(chats.messages(forked.id)).toHaveLength(3);
  });

  it('does not touch the conversation it came from', () => {
    const { id } = withThree();
    chats.fork(id);
    expect(chats.messages(id)).toHaveLength(3);
    expect(chats.get(id)!.forkedFrom).toBeNull();
  });
});

describe('catching the fork up', () => {
  it('hands the carried transcript over once, before the first turn', () => {
    const { id } = withThree();
    const forked = chats.fork(id)!;

    const seed = chats.seedFor(chats.get(forked.id)!);
    expect(seed).toContain('How should we price it?');
    expect(seed).toContain('Three tiers.');
    // Told what it is, so the model answers the next message rather than this.
    expect(seed).toMatch(/continues from an earlier one/i);
  });

  it('says nothing for a conversation that is not a fork', () => {
    const { id } = withThree();
    expect(chats.seedFor(chats.get(id)!)).toBe('');
  });

  it('never hands it over twice', () => {
    /**
     * The whole transcript replayed on every message would grow the prompt
     * without bound and re-answer questions that were already answered.
     */
    const { id } = withThree();
    const forked = chats.fork(id)!;

    expect(chats.seedFor(chats.get(forked.id)!)).not.toBe('');
    chats.seeded(forked.id);
    expect(chats.seedFor(chats.get(forked.id)!)).toBe('');
  });
});
