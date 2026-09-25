import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OperatorToken, isLoopback, OPERATOR_TOKEN_FILE } from '../src/http/operator-token.js';

const req = (url: string, token: string | null, remote = '127.0.0.1') => ({
  url, headers: token === null ? {} : { authorization: `Bearer ${token}` }, socket: { remoteAddress: remote },
});

describe('the operator token', () => {
  it('is written at create, owner-readable, and read back by the CLI', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-op-'));
    const token = OperatorToken.create(dir);
    expect(readFileSync(join(dir, OPERATOR_TOKEN_FILE), 'utf8')).toBe(token.value);
    expect(token.value.length).toBeGreaterThanOrEqual(40);
    expect(OperatorToken.read(dir)).toBe(token.value);
    expect(OperatorToken.read(mkdtempSync(join(tmpdir(), 'cleo-none-')))).toBeNull();
  });

  it('rotates on every create, so a token outlives no process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-op-'));
    const a = OperatorToken.create(dir).value;
    const b = OperatorToken.create(dir).value;
    expect(a).not.toBe(b);
  });

  it('allows workflow paths from loopback with the right bearer, and nothing else (Review Focus 4)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cleo-op-'));
    const token = OperatorToken.create(dir);
    expect(token.allows(req('/api/workflows', token.value))).toBe(true);
    expect(token.allows(req('/api/workflows/demo/run?x=1', token.value))).toBe(true);
    expect(token.allows(req('/api/workflow-runs/abc', token.value, '::1'))).toBe(true);
    expect(token.allows(req('/api/workflow-runs/abc', token.value, '::ffff:127.0.0.1'))).toBe(true);
    expect(token.allows(req('/api/workflows', token.value, '100.64.0.7'))).toBe(false);
    expect(token.allows(req('/api/workflows', `${token.value}x`))).toBe(false);
    expect(token.allows(req('/api/workflows', null))).toBe(false);
    for (const path of ['/api/service/restart', '/api/secrets', '/api/approvals/x/approve', '/api/mcp/invoke', '/api/workflowsx']) {
      expect(token.allows(req(path, token.value)), path).toBe(false);
    }
  });

  it('knows loopback', () => {
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopback('10.0.0.5')).toBe(false);
    expect(isLoopback(undefined)).toBe(false);
  });
});
