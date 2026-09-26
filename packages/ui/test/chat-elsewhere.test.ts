import { describe, it, expect } from 'vitest';
import { turnElsewhere } from '../src/chat-elsewhere.js';
import type { Activity } from '../src/api.js';

const activity = (over: Partial<Activity>): Activity => ({
  id: 'a1', kind: 'chat', label: 'hello', state: 'running', detail: null, ref: 'c1', steps: [], receipt: null,
  taskId: 't1', createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:00:05Z', ...over,
} as Activity);

describe('a turn still going after a reload (owner report, round 3)', () => {
  it('is the running chat turn of this conversation', () => {
    const turn = activity({});
    expect(turnElsewhere([activity({ id: 'x', ref: 'other' }), turn], 'c1', false)).toBe(turn);
  });

  it('is nothing while this page is the one waiting, or for another conversation, or once finished', () => {
    expect(turnElsewhere([activity({})], 'c1', true)).toBeNull();
    expect(turnElsewhere([activity({})], 'c2', false)).toBeNull();
    expect(turnElsewhere([activity({ state: 'done' })], 'c1', false)).toBeNull();
    expect(turnElsewhere([activity({ kind: 'workflow' })], 'c1', false)).toBeNull();
    expect(turnElsewhere([activity({})], null, false)).toBeNull();
  });
});
