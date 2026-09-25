import { describe, it, expect } from 'vitest';
import { openPath } from '../src/util/open.js';

/**
 * Opening a Library file with its default app (round 2).
 *
 * The route ran `cmd /c start "" <path>`. Node quotes an argument only when
 * it has a space in it, and cmd reads `&` as "and then run": a file named
 * `a&calc` in a folder without spaces ran calc when the owner pressed Open.
 * A file's name can come from anywhere (a download, a scanned attachment).
 */
describe('opening a file', () => {
  it('on Windows the path never reaches a command line: it travels in the environment', async () => {
    const calls: { file: string; args: string[]; env: Record<string, string | undefined> }[] = [];
    const exec = async (file: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) => { calls.push({ file, args, env: opts.env ?? {} }); };
    const path = 'C:/lib/report&calc.pdf';
    await openPath(path, { platform: 'win32', exec });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe('powershell.exe');
    expect(calls[0]!.args.join(' ')).not.toContain('calc');
    expect(calls[0]!.args.join(' ')).toContain('Invoke-Item -LiteralPath $env:CLEO_OPEN_PATH');
    expect(calls[0]!.env['CLEO_OPEN_PATH']).toBe(path);
  });

  it('elsewhere the path is one argument to open or xdg-open, with no shell', async () => {
    const calls: { file: string; args: string[] }[] = [];
    const exec = async (file: string, args: string[]) => { calls.push({ file, args }); };
    await openPath('/home/me/a&b.pdf', { platform: 'linux', exec });
    await openPath('/Users/me/a&b.pdf', { platform: 'darwin', exec });
    expect(calls).toEqual([{ file: 'xdg-open', args: ['/home/me/a&b.pdf'] }, { file: 'open', args: ['/Users/me/a&b.pdf'] }]);
  });
});
