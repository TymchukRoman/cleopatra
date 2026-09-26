import { describe, it, expect } from 'vitest';
import { chatCanRun } from '../src/chat-ready.js';

/**
 * Chat opens when an engine it can use is ready (owner report, 2026-09-26).
 *
 * The box said "Connect Claude first" whenever the subscription login was
 * missing, with the engine set to Local and the local model answering: the
 * one thing that decided it was the Claude row. A local turn needs no login.
 */
const cap = (id: string, status: string) => ({ id, label: id, state: { status } }) as never;

describe('whether chat can run', () => {
  it('runs on the local model when Claude is not signed in', () => {
    expect(chatCanRun([cap('engine.claude', 'unconfigured'), cap('engine.local', 'ready')])).toBe(true);
  });
  it('runs on Claude alone', () => {
    expect(chatCanRun([cap('engine.claude', 'ready'), cap('engine.local', 'unconfigured')])).toBe(true);
  });
  it('does not run with neither', () => {
    expect(chatCanRun([cap('engine.claude', 'unconfigured'), cap('engine.local', 'failed'), cap('channel.telegram', 'ready')])).toBe(false);
  });
});
