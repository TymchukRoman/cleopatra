import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every browser suite serves its preview on a port of its own (round 3).
 * Two suites shared 8832; run in parallel, one met the other's server or
 * none, and thirteen checks failed with ERR_CONNECTION_REFUSED on a run
 * that happened to overlap them, and passed on every run that did not.
 */
function suites(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'fixtures' ? [] : suites(path);
    return /\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('preview ports', () => {
  it('are not shared between suites', () => {
    const owners = new Map<number, string[]>();
    for (const file of suites(join(process.cwd(), 'tests'))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/const PORT = (\d+)|seedPreview\((\d+)/g)) {
        const port = Number(m[1] ?? m[2]);
        owners.set(port, [...new Set([...(owners.get(port) ?? []), file])]);
      }
    }
    const shared = [...owners].filter(([, files]) => files.length > 1).map(([port, files]) => `${port}: ${files.join(', ')}`);
    expect(shared).toEqual([]);
    expect(owners.size).toBeGreaterThan(5);
  });
});
