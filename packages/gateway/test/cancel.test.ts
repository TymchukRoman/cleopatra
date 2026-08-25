import { describe, it, expect } from 'vitest';
import { createRunAccumulator } from '../src/runner/run.js';

/**
 * Stopping a run, and refusing one that should never have started.
 *
 * Two mechanisms that existed and did nothing, found the same way — by pressing
 * the button and watching the answer arrive anyway.
 *
 * **Cancel.** `SteerableRun.stop()` set a flag, `shouldStop()` exposed it, and
 * *nothing consulted it*. The websocket answered `{accepted: true}` and the run
 * carried on to completion. A cancel button that does nothing is worse than no
 * cancel button: it teaches you that the product lies about what it is doing.
 *
 * **The tool lock.** `runner-settings.json` denies every native tool by name,
 * and an enumeration rots: CLI 2.1.241 added `Workflow`, which the list had
 * never heard of and which was therefore available to every run. The assertion
 * caught it — after the whole answer had streamed to the owner, who then watched
 * it vanish, because output from a run with an unexpected tool is discarded.
 */

const CAPS = { maxTurns: 8, maxTokens: 100_000, wallClockMs: 60_000 };

const init = (tools: string[]): string =>
  `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', tools })}\n`;

const text = (t: string): string =>
  `${JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: t }] },
  })}\n`;

describe('the tool lock, checked at the first event', () => {
  it('breaches on a tool the profile never declared', () => {
    const acc = createRunAccumulator(CAPS, {}, ['mcp__cleo__recall']);
    expect(acc.push(init(['Workflow']))).toBe('toolset');
  });

  it('names the real case — a CLI upgrade adding a tool nobody denied', () => {
    // 2.1.241 added `Workflow`. This is that, as a regression test.
    const acc = createRunAccumulator(CAPS, {}, []);
    expect(acc.push(init(['Workflow']))).toBe('toolset');
  });

  it('is happy when the lock engaged', () => {
    const acc = createRunAccumulator(CAPS, {}, ['mcp__cleo__recall']);
    expect(acc.push(init([]))).toBeNull();
    expect(acc.push(init(['mcp__cleo__recall']))).toBeNull();
  });

  it('stops reading the moment it breaches', () => {
    /**
     * The point of moving this to `system/init`. Before, the answer streamed in
     * full and was discarded at the end — the owner watched a complete reply
     * appear and then disappear on reload.
     */
    const seen: string[] = [];
    const acc = createRunAccumulator(CAPS, { onDelta: (t) => seen.push(t) }, []);
    acc.push(init(['Workflow']) + text('here is your answer'));
    expect(seen).toEqual([]);
  });

  it('does not check at all when the caller declared nothing', () => {
    // The fixture-driven parsing tests pass no declaration and must not break.
    const acc = createRunAccumulator(CAPS, {});
    expect(acc.push(init(['Workflow', 'Bash']))).toBeNull();
  });
});

describe('what a stopped run keeps', () => {
  it('returns the half-written answer rather than discarding it', () => {
    /**
     * Changing your mind should cost you the rest of the answer, not the part
     * that already arrived. `jobs/steering.ts` makes the same argument about
     * partial output, and this is the path that has to honour it.
     */
    const acc = createRunAccumulator(CAPS, {});
    acc.push(init([]));
    acc.push(text('half an ans'));

    const result = acc.finish('stopped');
    expect(result.stoppedBy).toBe('stopped');
    expect(result.text).toContain('half an ans');
  });

  it('reports the stop reason rather than calling it an error', () => {
    const acc = createRunAccumulator(CAPS, {});
    acc.push(init([]));
    expect(acc.finish('stopped').stoppedBy).toBe('stopped');
  });
});
