import { describe, it, expect, afterEach } from 'vitest';
import type { Logger } from 'pino';
import { join } from 'node:path';
import { Agent } from '../src/agent/agent.js';
import { QuotaGovernor } from '../src/quota/governor.js';
import { EngineRegistry } from '../src/engines/engine.js';
import { ToolRegistry } from '../src/mcp/tools.js';
import { RunGrants } from '../src/mcp/bridge.js';
import { Store } from '../src/store/store.js';
import { EventBus } from '../src/bus/bus.js';
import { SessionModel } from '../src/agent/sessions.js';
import { SkillLibrary } from '../src/quality/skills.js';
import { ApprovalBook } from '../src/tiers/approvals.js';
import { LocalModel } from '../src/engines/local.js';

/**
 * A turn that cannot write its run's MCP config does not leave its run
 * token valid (round 3 audit). The token was minted before the `try` whose
 * `finally` revokes it, and RunGrants has no sweep: a temp folder that
 * refused the config left a working token for the gateway's MCP routes.
 */
const silent = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as Logger;
const saved = { TEMP: process.env['TEMP'], TMP: process.env['TMP'], TMPDIR: process.env['TMPDIR'] };
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

describe('a turn whose run folder cannot be made', () => {
  it('revokes the token it minted', async () => {
    const minted: string[] = []; const revoked: string[] = [];
    const grants = new RunGrants();
    const mint = grants.mint.bind(grants); const revoke = grants.revoke.bind(grants);
    grants.mint = (profile, taskId) => { const g = mint(profile, taskId); minted.push(g.token); return g; };
    grants.revoke = (token) => { revoked.push(token); revoke(token); };
    const store = Store.open(':memory:');
    const agent = new Agent({
      store, bus: new EventBus(), grants, tools: new ToolRegistry(), governor: new QuotaGovernor(),
      sessions: new SessionModel(store, { idleExpiryMs: 60_000 }),
      skills: new SkillLibrary('/does/not/exist'),
      approvals: new ApprovalBook(store, { ttlWakingMs: 60_000, quietHours: { start: '22:00', end: '07:00', timezone: 'UTC' } }),
      log: silent, timezone: 'UTC', gatewayPort: () => 8787, mcpEntrypoint: 'noop', runnerSettings: 'noop',
      engines: new EngineRegistry({ ollamaUrl: null }), localModel: new LocalModel({ baseUrl: null }),
    });

    const nowhere = join(process.cwd(), 'no-such-folder', 'deeper');
    process.env['TEMP'] = nowhere; process.env['TMP'] = nowhere; process.env['TMPDIR'] = nowhere;
    await agent.turn({ prompt: 'hello', source: 'webchat', sessionKey: 'k', jobProfile: null, taskId: 't1' }).catch(() => {});

    expect(minted.length).toBeGreaterThan(0);
    expect(revoked).toEqual(expect.arrayContaining(minted));
  });
});
