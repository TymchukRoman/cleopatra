import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The workspace exists once she has started (round 3). Only setup made it:
 * without it every shell step ran in a folder that was not there, and failed
 * with "exited with code 1" and nothing to say why.
 */
const root = mkdtempSync(join(tmpdir(), 'cleo-ws-made-'));
const workspace = join(root, 'not', 'yet', 'workspace');
// Read when the gateway loads, so set before it does.
process.env['CLEOPATRA_WORKSPACE'] = workspace;

describe('the workspace', () => {
  it('is made at start when it is not there', async () => {
    const { Gateway } = await import('../src/gateway.js');
    const gateway = await Gateway.start({ stateDir: join(root, 'state'), port: 0, silent: true, noSchedule: true });
    try {
      expect(existsSync(workspace)).toBe(true);
    } finally {
      await gateway.stop();
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
