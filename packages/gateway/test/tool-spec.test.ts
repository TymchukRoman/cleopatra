import { describe, it, expect } from 'vitest';
import { ToolSpec, RESERVED_TOOL_NAMES, generationBrief } from '../src/tools-creator/spec.js';

const valid = {
  name: 'csv_strip_empty',
  description: 'Removes rows whose name field is empty.',
  language: 'python' as const,
  inputs: [{ kind: 'file' as const, name: 'input', label: 'CSV file', accept: '.csv' }],
  code: 'print("hi")',
  produces: 'file' as const,
};

describe('ToolSpec (D-43)', () => {
  it('accepts the CSV example that prompted the feature', () => {
    expect(ToolSpec.safeParse(valid).success).toBe(true);
  });

  it('has no field that could carry markup into the dashboard', () => {
    /**
     * The whole reason the spec is declarative. Model-authored HTML or JS
     * rendered in the dashboard runs against a page holding a live session and
     * able to reach every API route, /api/secrets included.
     */
    const keys = Object.keys(ToolSpec.shape);
    for (const forbidden of ['html', 'ui', 'script', 'style', 'template', 'render']) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it('refuses a name belonging to one of Cleopatra’s own tools', () => {
    // The registry resolves by name. A collision means the generated tool
    // answers instead of the audited one — the neatest way around the tier engine.
    for (const reserved of RESERVED_TOOL_NAMES) {
      expect(ToolSpec.safeParse({ ...valid, name: reserved }).success).toBe(false);
    }
  });

  it('refuses a name that is not a safe identifier', () => {
    for (const bad of ['../escape', 'Has Spaces', 'UPPER', 'x', '9lives', 'semi;colon']) {
      expect(ToolSpec.safeParse({ ...valid, name: bad }).success).toBe(false);
    }
  });

  it('refuses an input name that could escape a path', () => {
    // Input names become filenames under /scratch/inputs.
    const bad = { ...valid, inputs: [{ kind: 'file', name: '../../etc/passwd', label: 'x' }] };
    expect(ToolSpec.safeParse(bad).success).toBe(false);
  });

  it('refuses a language it cannot run', () => {
    expect(ToolSpec.safeParse({ ...valid, language: 'bash' }).success).toBe(false);
  });

  it('refuses a select with no options', () => {
    const bad = { ...valid, inputs: [{ kind: 'select', name: 'mode', label: 'Mode', options: [] }] };
    expect(ToolSpec.safeParse(bad).success).toBe(false);
  });

  it('caps how many inputs a tool may declare', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: 'text', name: `f${i}`, label: 'x' }));
    expect(ToolSpec.safeParse({ ...valid, inputs: many }).success).toBe(false);
  });

  it('refuses an empty program', () => {
    expect(ToolSpec.safeParse({ ...valid, code: '' }).success).toBe(false);
  });
});

describe('the generation brief', () => {
  it('describes every input kind the schema accepts', () => {
    // A prompt that drifts from its schema produces generations that fail
    // validation for reasons nobody can see.
    const brief = generationBrief();
    for (const kind of ['file', 'text', 'number', 'select']) expect(brief).toContain(kind);
  });

  it('tells the model there is no network and no AI', () => {
    const brief = generationBrief();
    expect(brief).toMatch(/no network/i);
    expect(brief).toMatch(/must not call an AI model/i);
  });
});
