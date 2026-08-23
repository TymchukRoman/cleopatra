import { describe, it, expect } from 'vitest';
import { createNdjsonSplitter } from '../src/runner/ndjson.js';

describe('createNdjsonSplitter', () => {
  it('returns complete lines and buffers a partial tail', () => {
    const split = createNdjsonSplitter();
    expect(split('{"a":1}\n{"b":2}\n{"c":')).toEqual(['{"a":1}', '{"b":2}']);
    expect(split('3}\n')).toEqual(['{"c":3}']);
  });

  it('handles CRLF and skips blank lines', () => {
    const split = createNdjsonSplitter();
    expect(split('{"a":1}\r\n\r\n{"b":2}\n')).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('buffers across a chunk boundary inside a string', () => {
    const split = createNdjsonSplitter();
    expect(split('{"t":"hel')).toEqual([]);
    expect(split('lo"}\n')).toEqual(['{"t":"hello"}']);
  });

  it('flushes nothing when the stream ends without a newline', () => {
    const split = createNdjsonSplitter();
    expect(split('{"a":1}')).toEqual([]);
  });
});
