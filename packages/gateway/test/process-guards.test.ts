import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { installProcessGuards } from '../src/logging/process-guards.js';

/**
 * A 24/7 service must not die of one stray rejection (gateway audit A1).
 * Node 22 exits on the first unhandled rejection; before this there was no
 * handler at all, so a failed Telegram send in a fire-and-forget path, or a
 * busy database in a catch block, took the whole assistant down.
 */
function fakeLog() {
  const lines: { level: string; msg: string; obj: unknown }[] = [];
  return {
    lines,
    error: (obj: unknown, msg: string) => { lines.push({ level: 'error', msg, obj }); },
    fatal: (obj: unknown, msg: string) => { lines.push({ level: 'fatal', msg, obj }); },
  };
}

describe('process guards', () => {
  it('an unhandled rejection is logged and the process keeps running', () => {
    const proc = new EventEmitter(); const log = fakeLog(); const exits: number[] = [];
    const guards = installProcessGuards(proc, log, { exit: (c) => { exits.push(c); }, writeSync: () => {} });
    proc.emit('unhandledRejection', new Error('telegram said 401'));
    expect(exits).toEqual([]);
    expect(log.lines[0]).toMatchObject({ level: 'error', msg: 'unhandled rejection; kept running' });
    expect(guards.rejections()).toBe(1);
  });

  it('an uncaught exception is written synchronously and the process exits 1 for the supervisor', () => {
    const proc = new EventEmitter(); const log = fakeLog(); const exits: number[] = []; const written: string[] = [];
    installProcessGuards(proc, log, { exit: (c) => { exits.push(c); }, writeSync: (t) => { written.push(t); } });
    proc.emit('uncaughtException', new Error('boom'));
    expect(exits).toEqual([1]);
    expect(written.join('')).toContain('boom');
    expect(log.lines[0]).toMatchObject({ level: 'fatal' });
  });

  it('a flood of rejections is logged, but not every one', () => {
    const proc = new EventEmitter(); const log = fakeLog();
    const guards = installProcessGuards(proc, log, { exit: () => {}, writeSync: () => {} });
    for (let i = 0; i < 500; i += 1) proc.emit('unhandledRejection', new Error(`e${i}`));
    expect(guards.rejections()).toBe(500);
    expect(log.lines.length).toBeLessThanOrEqual(101);
  });
});
