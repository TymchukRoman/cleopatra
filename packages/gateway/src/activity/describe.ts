/**
 * Turning a tool call into a sentence.
 *
 * The stream says `mcp__cleo__fetch_page`. Showing that to the owner is showing
 * them the plumbing; showing nothing at all — which is what happened before — is
 * worse, because a forty-second run of tool calls then looks exactly like a
 * crash (issue 7).
 *
 * Present tense and no ellipsis: the line is replaced by the next one, and a
 * column of trailing dots reads as three things stuck rather than one thing
 * moving. Unknown tools fall back to their bare name rather than to "working",
 * because a name the owner can search for beats a word that says nothing.
 */

const SAID: Record<string, string> = {
  fetch_page: 'Reading a page',
  web_search: 'Searching the web',
  sandbox_exec: 'Running something in the sandbox',
  host_exec: 'Running a command',
  workspace_read: 'Reading a file',
  workspace_write: 'Writing a file',
  workspace_list: 'Looking through files',
  notify_owner: 'Sending you a message',
  remember: 'Writing something down',
  recall: 'Checking what she remembers',
  calendar_read: 'Checking the calendar',
  calendar_write: 'Putting it in the calendar',
  repo_read: 'Reading a repository file',
  repo_list: 'Looking through the repository',
  repo_search: 'Searching the repository',
  repo_write: 'Editing a repository file',
  repo_exec: 'Running a command in the repository',
};

/** Strips the MCP qualification: `mcp__cleo__fetch_page` → `fetch_page`. */
export function bareToolName(name: string): string {
  const parts = name.split('__');
  return parts[parts.length - 1] ?? name;
}

export function describeStep(step: { kind: 'tool' | 'turn'; name: string }): string {
  if (step.kind === 'turn') return 'Thinking';

  const bare = bareToolName(step.name);
  const known = SAID[bare];
  if (known) return known;

  // A generated tool is one the owner named themselves, so its own name is the
  // most meaningful thing that could be shown.
  return `Using ${bare.replace(/_/g, ' ')}`;
}
