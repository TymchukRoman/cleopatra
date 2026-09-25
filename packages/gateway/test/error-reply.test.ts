import { describe, it, expect } from 'vitest';
import { errorReply } from '../src/http/error-reply.js';

/**
 * What a route that throws answers (gateway audit A7). There was no error
 * handler, so Fastify's default sent SQLite text and file paths to the
 * browser and nothing was logged.
 */
describe('a route that throws', () => {
  it('keeps a sentence the code threw on purpose', () => {
    expect(errorReply(new Error('Workflows are not ready yet.'))).toEqual({ status: 500, body: { error: 'Workflows are not ready yet.' }, log: true });
  });

  it('hides a system error behind a sentence, and logs it', () => {
    const busy = Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY' });
    expect(errorReply(busy)).toEqual({ status: 500, body: { error: 'Something went wrong on my side. The details are in the log.' }, log: true });
    const missing = Object.assign(new Error("ENOENT: no such file or directory, open 'C:/Users/me/x'"), { code: 'ENOENT' });
    expect(errorReply(missing).body.error).not.toContain('C:/');
  });

  it('passes a client error through with its status, unlogged', () => {
    const bad = Object.assign(new Error('Body is not valid JSON'), { statusCode: 400, code: 'FST_ERR_CTP_INVALID_JSON_BODY' });
    expect(errorReply(bad)).toEqual({ status: 400, body: { error: 'Body is not valid JSON' }, log: false });
  });
});
