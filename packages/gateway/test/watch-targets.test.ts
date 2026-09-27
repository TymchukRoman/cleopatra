import { describe, it, expect } from 'vitest';
import { isWatchable, ENDPOINT_PREFIX, FILE_PREFIX } from '../src/jobs/watcher.js';

/**
 * The three things a watch can follow (D-70).
 *
 * A watch took a URL and nothing else, so an endpoint the owner had registered
 * could only be watched by re-typing its address — losing the by-name control
 * that D-49 makes the whole point of endpoints — and a file she had written
 * into her own workspace could not be watched at all, though §3 names
 * filesystem watches.
 */

describe('what can be watched', () => {
  it('takes a web address, as it always did', () => {
    expect(isWatchable('https://example.com/prices')).toBe(true);
    expect(isWatchable('http://10.0.0.5/status')).toBe(true);
  });

  it('takes a registered endpoint, by name', () => {
    expect(isWatchable(`${ENDPOINT_PREFIX}house-sensors`)).toBe(true);
  });

  it('takes a file in the workspace', () => {
    expect(isWatchable(`${FILE_PREFIX}automations/weekly.md`)).toBe(true);
  });

  it('still refuses a sentence', () => {
    // Nothing polls "the boiler delivery"; a watch on one sits in the list
    // looking like it is doing something.
    expect(isWatchable('the boiler delivery')).toBe(false);
    expect(isWatchable('')).toBe(false);
  });

  it('refuses a prefix with nothing after it', () => {
    expect(isWatchable(ENDPOINT_PREFIX)).toBe(false);
    expect(isWatchable(FILE_PREFIX)).toBe(false);
  });

  it('still refuses a scheme that is not the web', () => {
    expect(isWatchable('ftp://example.com/x')).toBe(false);
    expect(isWatchable('file:///etc/passwd')).toBe(false);
  });
});
