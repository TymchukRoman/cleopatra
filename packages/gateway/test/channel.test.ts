import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Store } from '../src/store/store.js';
import { ChannelGate } from '../src/channels/gate.js';
import { CommandRouter } from '../src/channels/commands.js';

let store: Store;
let gate: ChannelGate;

beforeEach(() => {
  store = Store.open(':memory:');
  gate = new ChannelGate(store, { ownerId: '42', perSenderPerMinute: 3, globalPerMinute: 10 });
});

describe('ChannelGate allowlist (Concerns §3)', () => {
  it('admits the owner by numeric id', () => {
    expect(gate.admit({ channel: 'telegram', senderId: '42', isGroup: false }).ok).toBe(true);
  });

  it('drops everyone else silently and logs the attempt', () => {
    const r = gate.admit({ channel: 'telegram', senderId: '99', isGroup: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('not_allowlisted');
    expect(store.readAudit().some((a) => a.action === 'channel.rejected')).toBe(true);
  });

  it('matches on id, never on username — usernames are spoofable', () => {
    const r = gate.admit({ channel: 'telegram', senderId: '99', username: 'owner', isGroup: false });
    expect(r.ok).toBe(false);
  });

  it('ignores group chats by default even from the owner', () => {
    const r = gate.admit({ channel: 'telegram', senderId: '42', isGroup: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('group_chat');
  });

  it('rate-limits a flood from the owner so a loop cannot drain the quota', () => {
    const send = () => gate.admit({ channel: 'telegram', senderId: '42', isGroup: false });
    expect(send().ok).toBe(true);
    expect(send().ok).toBe(true);
    expect(send().ok).toBe(true);
    const fourth = send();
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) expect(fourth.reason).toBe('rate_limited');
  });

  it('rejects when no owner id is configured — D-36 means unconfigured, not open', () => {
    const open = new ChannelGate(store, { ownerId: null, perSenderPerMinute: 5, globalPerMinute: 10 });
    const r = open.admit({ channel: 'telegram', senderId: '42', isGroup: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('unconfigured');
  });
});

describe('CommandRouter (Blueprint §2)', () => {
  let router: CommandRouter;
  beforeEach(() => { router = new CommandRouter(); });

  it('recognises a slash command before any model is involved', () => {
    router.register('status', 'Show status', async () => 'all good');
    expect(router.isCommand('/status')).toBe(true);
    expect(router.isCommand('what is my status?')).toBe(false);
  });

  it('dispatches and returns the handler output', async () => {
    router.register('status', 'Show status', async () => 'all good');
    expect(await router.dispatch('/status')).toBe('all good');
  });

  it('passes arguments through', async () => {
    router.register('approve', 'Approve', async (args) => `approved ${args[0]}`);
    expect(await router.dispatch('/approve abc123')).toBe('approved abc123');
  });

  it('tolerates the @botname suffix Telegram appends in groups', async () => {
    router.register('status', 'Show status', async () => 'ok');
    expect(await router.dispatch('/status@cleopatra_bot')).toBe('ok');
  });

  it('answers an unknown command rather than falling through to the model', async () => {
    const out = await router.dispatch('/nonsense');
    expect(out).toMatch(/unknown command/i);
  });

  it('still answers when a handler throws — /killswitch must work when things are broken', async () => {
    router.register('killswitch', 'Stop everything', async () => { throw new Error('boom'); });
    const out = await router.dispatch('/killswitch');
    expect(out).toMatch(/failed/i);
  });

  it('lists commands for help', () => {
    router.register('status', 'Show status', async () => '');
    router.register('pause', 'Pause work', async () => '');
    expect(router.list().map((c) => c.name).sort()).toEqual(['pause', 'status']);
  });
});
