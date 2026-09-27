import { describe, it, expect } from 'vitest';
import {
  Guardrails, asRunOptions, readGuardrails, sayGuardrails, writeGuardrails,
} from '../src/jobs/guardrails.js';

/**
 * A guardrail may only ever take licence away (D-81).
 *
 * That asymmetry is the whole security argument for storing one as JSON in a
 * column and letting the owner type it into a form. `resolveRunOptions`
 * intersects it with the profile, which is where D-02 is actually enforced, so
 * naming a tool the profile does not have wins nothing. **A guardrail that
 * could widen a run would be a permission system with a text box** — the exact
 * thing this product has an approval model instead of.
 *
 * So most of these tests are about the read path: what a corrupted, half-
 * written or hand-edited value does. The answer has to be "the job behaves as
 * it did before guardrails existed", never "the job silently cannot work".
 */

describe('reading one back', () => {
  it('reads what was written', () => {
    const written = writeGuardrails({ effort: 'low', tools: ['recall'] });
    expect(readGuardrails(written)).toEqual({ effort: 'low', tools: ['recall'] });
  });

  it('treats an absent column as no ceiling, not as a locked job', () => {
    expect(readGuardrails(null)).toBeNull();
    expect(readGuardrails('')).toBeNull();
  });

  it('survives a value that is not JSON at all', () => {
    // `[object Object]` is what a forgotten serialise leaves behind, and it
    // must read as "no guardrail" rather than take out the automations list.
    expect(readGuardrails('[object Object]')).toBeNull();
    expect(readGuardrails('{"effort":')).toBeNull();
  });

  it('refuses an effort nobody defined rather than passing it through', () => {
    // The CLI takes five values. A sixth would reach the runner and fail there,
    // at 4am, in a job nobody is watching.
    expect(readGuardrails('{"effort":"ludicrous"}')).toBeNull();
    expect(Guardrails.safeParse({ effort: 'ludicrous' }).success).toBe(false);
  });

  it('keeps an empty tool list, which is a different thing from no list', () => {
    // Absent means "whatever the profile allows". Empty means nothing at all,
    // which is what a dry run of a job with no reads wants.
    const written = writeGuardrails({ tools: [] });
    expect(readGuardrails(written)).toEqual({ tools: [] });
  });
});

describe('writing one', () => {
  it('stores nothing when there is nothing to say', () => {
    expect(writeGuardrails(null)).toBeNull();
    expect(writeGuardrails({})).toBeNull();
  });

  it('drops a key that was not set, rather than storing undefined', () => {
    expect(writeGuardrails({ effort: 'high' })).toBe('{"effort":"high"}');
  });
});

describe('what it becomes at run time', () => {
  it('is empty for a job with no ceiling, so nothing is narrowed', () => {
    expect(asRunOptions(null)).toEqual({});
  });

  it('carries only the fields that were set', () => {
    expect(asRunOptions({ effort: 'low' })).toEqual({ effort: 'low' });
    expect(asRunOptions({ tools: ['recall'] })).toEqual({ tools: ['recall'] });
  });

  it('names nothing that could widen a run', () => {
    // The shape is `RunOptionsChoice`, and it must never grow a field that
    // grants something — an engine or a profile here would reach past D-02.
    const keys = Object.keys(asRunOptions({ effort: 'max', tools: ['a'] }));
    expect(keys.sort()).toEqual(['effort', 'tools']);
    expect(keys).not.toContain('profile');
  });
});

describe('what it says on the row', () => {
  it('says nothing when there is no limit', () => {
    expect(sayGuardrails(null)).toBeNull();
    expect(sayGuardrails({})).toBeNull();
  });

  it('reads as a sentence, so a limit nobody remembers setting is visible', () => {
    expect(sayGuardrails({ effort: 'low' })).toBe('at most low effort');
    expect(sayGuardrails({ tools: [] })).toBe('no tools at all');
    expect(sayGuardrails({ effort: 'medium', tools: ['a', 'b'] }))
      .toBe('at most medium effort, 2 tools only');
  });
});
