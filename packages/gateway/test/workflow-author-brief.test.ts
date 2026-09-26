import { describe, it, expect } from 'vitest';
import { NODE_KINDS } from '@cleo/shared';
import { authorBrief, createRequest, changeRequest, repairRequest } from '../src/workflows/author-brief.js';

/**
 * The brief the author gives the model (workflow author spec §2). The whole
 * JSON schema was 12,859 tokens and three minutes on the local model; this
 * says the same in a fraction, and says what exists, so the model stops
 * inventing endpoints.
 */
const ctx = {
  endpoints: [{ name: 'github-api', method: 'GET', url: 'https://api.github.com/', description: 'GitHub REST API' }],
  tools: [{ name: 'two_number_calculator', inputs: ['a', 'b', 'operation'] }],
  workflows: [{ name: 'pc-health', description: 'Reads the PC.', inputs: [] }],
};

describe('the brief', () => {
  const brief = authorBrief(ctx, 'create');

  it('describes every node kind there is', () => {
    for (const kind of NODE_KINDS) expect(brief, kind).toContain(`"kind":"${kind}"`);
  });

  it('says what exists: endpoints with their address, tools with their inputs, workflows', () => {
    expect(brief).toContain('github-api');
    expect(brief).toContain('https://api.github.com/');
    expect(brief).toContain('two_number_calculator (a, b, operation)');
    expect(brief).toContain('pc-health');
  });

  it('asks for the answer shape the author reads, assumptions and proposed endpoints included', () => {
    expect(brief).toContain('"assumptions"');
    expect(brief).toContain('"endpoints"');
    expect(brief).toMatch(/GET/);
  });

  it('is a fraction of the schema', () => {
    expect(brief.length).toBeLessThan(16_000);
  });

  it('says so when nothing is registered yet', () => {
    expect(authorBrief({ endpoints: [], tools: [], workflows: [] }, 'create')).toContain('none yet');
  });
});

describe('the requests', () => {
  it('a change carries the current workflow and says to change only what was asked', () => {
    const text = changeRequest('run it weekly', { name: 'release-watch', nodes: [] });
    expect(text).toContain('"name":"release-watch"');
    expect(text).toContain('run it weekly');
    expect(authorBrief(ctx, 'change')).toMatch(/only what the owner asked/i);
  });

  it('a create carries the prompt; a repair carries the problems and the last answer', () => {
    expect(createRequest('top 10 songs')).toContain('top 10 songs');
    const repair = repairRequest({ name: 'x' }, ['fetch · params.endpoint: There is no endpoint called "charts".']);
    expect(repair).toContain('There is no endpoint called "charts".');
    expect(repair).toContain('"name":"x"');
  });
});
