import { describe, it, expect } from 'vitest';
import { commandMenu } from '../src/channels/telegram.js';

/**
 * Telegram's command menu (round 3): the slash commands were answered and
 * listed nowhere, so /run, /undo and /killswitch were known only to someone
 * who had read the code. Telegram refuses the whole list if one entry breaks
 * its rules, so the mapping keeps only what it accepts.
 */
describe('the Telegram command menu', () => {
  it('lists every command with its description', () => {
    expect(commandMenu([
      { name: 'status', description: 'What is running' },
      { name: 'run', description: 'Run one of your workflows' },
    ])).toEqual([
      { command: 'status', description: 'What is running' },
      { command: 'run', description: 'Run one of your workflows' },
    ]);
  });

  it('leaves out a name Telegram would refuse, rather than lose the whole menu', () => {
    const menu = commandMenu([
      { name: 'Status', description: 'x' },
      { name: 'a'.repeat(33), description: 'x' },
      { name: 'kill-switch', description: 'x' },
      { name: 'ok_1', description: 'Fine' },
    ]);
    expect(menu).toEqual([{ command: 'ok_1', description: 'Fine' }]);
  });

  it('shortens a long description and fills an empty one', () => {
    const [long, empty] = commandMenu([
      { name: 'long', description: 'y'.repeat(400) },
      { name: 'empty', description: '' },
    ]);
    expect(long!.description.length).toBeLessThanOrEqual(256);
    expect(empty!.description.length).toBeGreaterThan(0);
  });
});
