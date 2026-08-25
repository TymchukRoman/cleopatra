import { describe, it, expect } from 'vitest';
import { chooseProfile } from '../src/agent/agent.js';
import { PROFILES } from '../src/mcp/tools.js';

/**
 * Reaching a tool the owner made (D-43, D-49).
 *
 * `GeneratedTools.define()` grants every created tool to `code-work`, so the
 * claim "she can reach for it herself" was true — and unreachable in practice.
 * `chooseProfile` sends ordinary conversation to `host-work`, and a subagent is
 * the only thing that ever selects `code-work`. So the owner would make a tool,
 * ask her to use it in the next message, and be told she had no such tool.
 *
 * ## The fix is routing, not granting
 *
 * The obvious repair — grant generated tools to `host-work` too — is the one
 * `ToolRegistry.grant()` refuses outright, and correctly. A generated tool is
 * sandboxed code execution; `host-work` executes on the owner's machine. Widening
 * it would mean a created tool had quietly become a second `host_exec` without
 * the classifier in front of it.
 *
 * So the profile moves to the tool rather than the tool to the profile: when the
 * owner's own message names a tool they made, the run goes to `code-work`, which
 * already has it.
 *
 * ## Why reading the message is safe here
 *
 * Concerns §11 forbids *content* influencing routing. This reads the owner's own
 * words, which is the same provenance `chooseProfile` already relies on for the
 * URL check directly above it — and the direction is the safe one regardless:
 * `code-work` is containerised, has no credentials, and cannot touch the host.
 * Being talked into it is a demotion.
 */

const names = ['invoice-total', 'csvsplit'];

describe('a message that names a tool the owner made', () => {
  it('routes to the profile that actually has it', () => {
    expect(chooseProfile('run invoice-total on this', null, names)).toBe('code-work');
  });

  it('matches regardless of how they capitalised it', () => {
    expect(chooseProfile('use Invoice-Total please', null, names)).toBe('code-work');
  });

  it('leaves ordinary conversation on host-work', () => {
    expect(chooseProfile('what is on my calendar tomorrow', null, names)).toBe('host-work');
  });

  it('does not match a name buried inside a longer word', () => {
    // "csvsplitter" is not "csvsplit", and routing on a substring would send
    // unrelated messages into a container with no host access at all.
    expect(chooseProfile('the csvsplitter library is fine', null, names)).toBe('host-work');
  });

  it('behaves exactly as before when no tools have been made', () => {
    expect(chooseProfile('run invoice-total on this', null, [])).toBe('host-work');
    expect(chooseProfile('what is on my calendar', null, [])).toBe('host-work');
  });

  it('still prefers web-research when the owner pasted a link', () => {
    /**
     * A URL is the stronger signal: reading a page is what the message is for,
     * and `code-work` cannot fetch one. Order matters, so it is asserted.
     */
    expect(chooseProfile('summarise https://example.com/a with invoice-total', null, names))
      .toBe('web-research');
  });

  it('never overrides a job that declared its own profile', () => {
    // A scheduled job knows what it is. A word in its prompt must not move it.
    const digest = chooseProfile('invoice-total', 'digest', names);
    expect(digest).toBe(chooseProfile('anything at all', 'digest', names));
  });
});

describe('the profile it routes to', () => {
  it('cannot touch the host, so being talked into it is a demotion', () => {
    expect(PROFILES['code-work'].hostExec).toBe(false);
    expect(PROFILES['code-work'].credentials).toEqual([]);
  });
});

describe('asking her to set something up', () => {
  /**
   * The bug the owner found. "Watch https://example.com and tell me when it
   * changes" contains a URL, so it routed to `web-research` — the one profile
   * with no `watch_for`, no `create_automation` and no `remind_me`. She replied,
   * accurately and uselessly, that she had no way to monitor anything.
   *
   * Nearly every request of this shape carries a URL, which made the URL the
   * worst available signal for it.
   */
  it('routes "watch this URL" to the profile that can create a watch', () => {
    expect(chooseProfile('Watch https://example.com/ and tell me when it changes', null))
      .toBe('host-work');
  });

  it('routes monitoring, however it is phrased', () => {
    for (const said of [
      'monitor https://example.com/pricing for me',
      'keep an eye on https://example.com',
      'let me know when https://example.com/jobs changes',
      'alert me if https://shop.example goes below 40',
    ]) {
      expect(chooseProfile(said, null), said).toBe('host-work');
    }
  });

  it('routes automating and remembering the same way', () => {
    expect(chooseProfile('automate a summary of https://example.com every morning', null))
      .toBe('host-work');
    expect(chooseProfile('remind me about https://example.com on Friday', null))
      .toBe('host-work');
  });

  it('routes building a tool to a profile that can build one', () => {
    expect(chooseProfile('create a tool to calculate numbers', null)).toBe('host-work');
    expect(chooseProfile('make me a script that totals a column', null)).toBe('host-work');
  });

  it('still sends plain reading to the profile that can fetch', () => {
    // The distinction that has to survive: reading a page is not setting one up.
    expect(chooseProfile('summarise https://example.com/article', null)).toBe('web-research');
    expect(chooseProfile('what does https://example.com say?', null)).toBe('web-research');
    expect(chooseProfile('search for the latest news', null)).toBe('web-research');
  });

  it('does not fire on the word "watch" as a noun', () => {
    // "My watch is broken" is not a monitoring request. It routes to host-work
    // anyway — which is the default — so this asserts it is not sent to the web.
    expect(chooseProfile('my watch stopped working', null)).toBe('host-work');
  });
});
