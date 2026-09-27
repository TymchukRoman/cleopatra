import { describe, it, expect } from 'vitest';
import {
  Persona, asRunOptions, preamble, readPersona, sayPersona,
} from '../src/agent/personas.js';

/**
 * A persona is preference; a profile is permission (D-90).
 *
 * That distinction is the entire design, and every test here is about keeping
 * it. `ProfileName` is the D-02 boundary and is chosen from *what the message
 * is* — never from a form — because the one thing an attacker would most like
 * to influence is which side of that line a run lands on.
 *
 * **A persona that could widen a run would be a profile with a friendly name.**
 */

const persona = (over: Partial<Persona> = {}): Persona => ({
  id: 'money',
  label: 'Money',
  instructions: 'Amounts in GBP. Never round.',
  ...over,
});

describe('what a persona may carry', () => {
  it('carries instructions, a tool narrowing and an effort ceiling', () => {
    const parsed = Persona.safeParse({
      id: 'travel', label: 'Travel',
      instructions: 'I fly from Lviv.',
      tools: ['web_search'], effort: 'low',
    });
    expect(parsed.success).toBe(true);
  });

  it('cannot name a profile', () => {
    // The D-02 boundary is not something the owner sets, and a persona that
    // could name one would be a way to ask for host execution from a form.
    const parsed = Persona.safeParse({
      id: 'xx', label: 'X', instructions: '', profile: 'host-work',
    });
    expect(parsed.success).toBe(true);
    // Even accepted, the field is dropped: it is not in the schema, so it
    // cannot reach anything downstream.
    expect(Object.keys(parsed.success ? parsed.data : {})).not.toContain('profile');
  });

  it('cannot name an engine', () => {
    const parsed = Persona.parse({
      id: 'xx', label: 'X', instructions: '', engine: 'omniroute',
    });
    expect(Object.keys(parsed)).not.toContain('engine');
  });

  it('refuses an id that is not a slug', () => {
    // It appears in the ledger beside the run, so it has to be a name a person
    // can read in a log line.
    expect(Persona.safeParse({ id: 'Money!', label: 'M', instructions: '' }).success).toBe(false);
    expect(Persona.safeParse({ id: 'a', label: 'M', instructions: '' }).success).toBe(false);
  });

  it('refuses an effort nobody defined', () => {
    expect(Persona.safeParse({
      id: 'xx', label: 'X', instructions: '', effort: 'ludicrous',
    }).success).toBe(false);
  });
});

describe('what it contributes to a turn', () => {
  it('contributes nothing at all when there is no persona', () => {
    expect(asRunOptions(null)).toEqual({});
    expect(preamble(null)).toBe('');
  });

  it('passes only fields that narrow', () => {
    const keys = Object.keys(asRunOptions(persona({ effort: 'low', tools: ['recall'] })));
    expect(keys.sort()).toEqual(['effort', 'tools']);
  });

  it('puts the instructions above the message, labelled', () => {
    // Labelled so the owner can tell when a surprising answer came from
    // something they set up in March and forgot about.
    const said = preamble(persona());
    expect(said).toContain('Money');
    expect(said).toContain('Amounts in GBP');
    expect(said).toMatch(/standing instructions/i);
  });

  it('says nothing for a persona with no instructions', () => {
    expect(preamble(persona({ instructions: '   ' }))).toBe('');
  });
});

describe('reading one back', () => {
  it('reads what was written', () => {
    expect(readPersona(JSON.stringify(persona()))!.label).toBe('Money');
  });

  it('treats anything unreadable as no persona', () => {
    // A chat that silently loses its standing instructions is a bad day; a
    // chat that cannot start is a worse one.
    expect(readPersona(null)).toBeNull();
    expect(readPersona('{"id":')).toBeNull();
    expect(readPersona('{"id":"X!","label":"","instructions":""}')).toBeNull();
  });
});

describe('what it says on the row', () => {
  it('describes itself without making the owner open it', () => {
    expect(sayPersona(persona({ effort: 'low', tools: [] })))
      .toMatch(/at most low effort, no tools, 5 words/);
  });

  it('admits when nothing has been set', () => {
    expect(sayPersona(persona({ instructions: '' }))).toBe('nothing set yet');
  });
});
