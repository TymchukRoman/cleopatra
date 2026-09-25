import { describe, it, expect } from 'vitest';
import {
  startupScript, hiddenLauncher, taskXml, TASK_NAME,
} from '../src/cli/service.js';

/**
 * Starting at logon.
 *
 * `cleo service install` registered a scheduled task whose action was the raw
 * `node.exe` path recorded at install time. Three things were wrong with that,
 * and none of them showed up until the machine was actually rebooted:
 *
 *   - **A console window** opened at logon and stayed for the session, because
 *     `node.exe` is a console-subsystem binary and the task runs in the
 *     interactive desktop.
 *   - **Restart-on-failure was claimed and not configured.** `schtasks /Create`
 *     with `/TR` cannot express it at all; it needs the XML form. The comment
 *     above the function said it was there. It was not.
 *   - **The node path was frozen at install time**, so upgrading node left a
 *     task pointing at an executable that no longer existed.
 *
 * So the action is now a script on disk, and these tests are about that script
 * saying what it must — because the next time anyone finds out it does not,
 * it will be from a machine that came back up without her.
 */

const opts = {
  stateDir: String.raw`C:\Users\owner\AppData\Local\Cleopatra`,
  entrypoint: String.raw`C:\src\cleopatra\packages\gateway\dist\cli\index.js`,
  nodePath: String.raw`C:\Program Files\nodejs\node.exe`,
};

describe('the startup script', () => {
  const script = startupScript(opts);

  it('prefers whatever node is on PATH over the one recorded at install', () => {
    // The whole point of a script rather than a baked command line: a node
    // upgrade moves the executable and must not take her down with it.
    expect(script).toMatch(/%%~\$PATH:I/);
    expect(script).toContain(opts.nodePath);
  });

  it('falls back to the recorded node when PATH has none', () => {
    const lines = script.split(/\r?\n/);
    const fallback = lines.findIndex((l) => l.includes(opts.nodePath));
    const usage = lines.findIndex((l) => l.includes(opts.entrypoint));
    expect(fallback).toBeGreaterThan(-1);
    // Recorded path is chosen before it is used, not after.
    expect(fallback).toBeLessThan(usage);
  });

  it('carries the state directory it was installed with', () => {
    // Installing under a non-default CLEOPATRA_STATE and then starting at logon
    // against the default one is a silent split brain: a second database, no
    // credentials, and every capability reporting unconfigured.
    expect(script).toContain(`set "CLEOPATRA_STATE=${opts.stateDir}"`);
  });

  it('does not overwrite a state directory the environment already names', () => {
    expect(script).toMatch(/if not defined CLEOPATRA_STATE/i);
  });

  it('writes what happened somewhere findable', () => {
    // A logon start that fails has no terminal to fail into.
    expect(script).toContain('startup.log');
  });

  it('does not fiddle with the code page', () => {
    /**
     * A `chcp 65001` line lived here briefly, on the strength of a log that
     * appeared to read "5 ready Â· 5 unconfigured". The bytes were `C2 B7` —
     * correct UTF-8 all along, misread by a `Get-Content` that defaults to the
     * ANSI code page. Node writes UTF-8 to a redirected handle whatever the
     * console is set to, so the line fixed nothing and documented something
     * untrue.
     */
    expect(script).not.toContain('chcp');
  });

  it('quotes every path, because Windows puts spaces in all of them', () => {
    // `set "NAME=value"` is the quoting form that survives a path with spaces;
    // the bare `set NAME="value"` puts the quotes *inside* the variable.
    expect(script).toContain(`set "NODE=${opts.nodePath}"`);
    expect(script).toContain(`"%NODE%" "${opts.entrypoint}"`);
  });
});

describe('the exit code', () => {
  it('is the gateway exit code, said explicitly at the end of the script', () => {
    // Round 2: a refused start must not look like a clean one.
    const script = startupScript({
      stateDir: String.raw`C:\state`,
      entrypoint: String.raw`C:\cleo\dist\cli\index.js`,
      nodePath: String.raw`C:\node\node.exe`,
    });
    const lines = script.split(/\r\n/).filter((l) => l.trim() !== '');
    expect(lines[lines.length - 1]).toBe('exit /b %ERRORLEVEL%');
  });
});

describe('the hidden launcher', () => {
  const vbs = hiddenLauncher(String.raw`C:\state\cleopatra-start.cmd`);

  it('runs the script with no window', () => {
    // 0 is the window style. This is the only reason the file exists.
    expect(vbs).toMatch(/\.Run[\s(]+.*,\s*0\s*,/);
  });

  it('waits for the script rather than returning immediately', () => {
    /**
     * The subtle one. `Run(cmd, 0, False)` returns at once, the launcher exits,
     * and Task Scheduler marks the task finished while the gateway is still
     * running — which means restart-on-failure watches a process that already
     * exited successfully and never fires.
     */
    expect(vbs).toMatch(/\.Run[\s(]+.*,\s*0\s*,\s*True/);
  });

  it('hands the script exit code on to Task Scheduler', () => {
    /**
     * Round 2. The Run result was thrown away, so wscript always ended with 0
     * and Last Run Result said a refused start had succeeded. The code is
     * what the task is judged by.
     */
    expect(vbs).toMatch(/WScript\.Quit\s+shell\.Run\(/);
  });
});

describe('the task registration', () => {
  const xml = taskXml({
    launcher: String.raw`C:\state\cleopatra-start.vbs`,
    userId: 'MACHINE\owner',
  });

  it('actually configures restart on failure', () => {
    expect(xml).toContain('<RestartOnFailure>');
    expect(xml).toContain('<Count>3</Count>');
  });

  it('never asks for elevation', () => {
    // Concerns §5. She runs as the owner and no higher.
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<LogonType>InteractiveToken</LogonType>');
  });

  it('runs as the owner, which is what makes the secrets readable', () => {
    // DPAPI at CurrentUser scope: any other principal starts up unable to
    // decrypt a single credential.
    expect(xml).toContain('<UserId>MACHINE\owner</UserId>');
  });

  it('never stops her for running too long', () => {
    // The default is three days, after which Task Scheduler would terminate a
    // service whose entire job is to still be there.
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
  });

  it('does not refuse to start on battery', () => {
    expect(xml).toContain('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>');
    expect(xml).toContain('<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>');
  });

  it('starts one instance and leaves it alone', () => {
    expect(xml).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>');
  });

  it('names the task the same as everything else looks for', () => {
    expect(xml).toContain(`<URI>\\${TASK_NAME}</URI>`);
  });

  it('escapes the path rather than trusting it', () => {
    const nasty = taskXml({ launcher: 'C:\a & b\<x>.vbs', userId: 'u' });
    expect(nasty).toContain('C:\a &amp; b\&lt;x&gt;.vbs');
  });
});
