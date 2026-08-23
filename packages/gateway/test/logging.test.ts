import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import { createLogger, REDACT_PATHS } from '../src/logging/logger.js';

function capture(): { sink: Writable; lines: () => string[] } {
  const chunks: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) { chunks.push(String(chunk)); cb(); },
  });
  return { sink, lines: () => chunks };
}

describe('logger redaction (Concerns §10)', () => {
  it('writes JSONL', () => {
    const { sink, lines } = capture();
    createLogger({ stream: sink }).info({ hello: 'world' }, 'test');
    expect(() => JSON.parse(lines()[0] ?? '')).not.toThrow();
  });

  it('redacts before write, not after — there is no path around it', () => {
    const { sink, lines } = capture();
    createLogger({ stream: sink }).info({ token: 'SUPER-SECRET' }, 'msg');
    expect(lines().join('')).not.toContain('SUPER-SECRET');
  });

  it('redacts every known credential shape', () => {
    const { sink, lines } = capture();
    const log = createLogger({ stream: sink });
    log.info({
      token: 'A', botToken: 'B', password: 'C', authorization: 'D',
      secret: 'E', apiKey: 'F', ciphertext: 'G',
      secrets: { 'telegram.botToken': 'H' },
    }, 'everything');
    const out = lines().join('');
    for (const v of ['"A"', '"B"', '"C"', '"D"', '"E"', '"F"', '"G"', '"H"']) {
      expect(out).not.toContain(v);
    }
  });

  it('keeps the surrounding record readable — redaction is not deletion', () => {
    const { sink, lines } = capture();
    createLogger({ stream: sink }).info({ token: 'X', taskId: 't-1' }, 'msg');
    expect(lines().join('')).toContain('t-1');
  });

  it('scrubs a bot token that leaks into a free-text message', () => {
    // Telegram tokens have a recognisable shape and end up pasted into errors.
    const { sink, lines } = capture();
    createLogger({ stream: sink }).error({}, 'failed for 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw');
    const out = lines().join('');
    expect(out).not.toContain('AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw');
    expect(out).toContain('[REDACTED]');
  });

  it('exports its redact paths so tests and doctor can assert coverage', () => {
    expect(REDACT_PATHS).toContain('token');
    expect(REDACT_PATHS).toContain('*.botToken');
  });
});
