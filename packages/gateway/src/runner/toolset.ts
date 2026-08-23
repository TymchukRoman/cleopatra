/**
 * Fail-closed verification of a run's effective toolset.
 *
 * WHY THIS EXISTS (Phase S finding, 2026-08-23):
 *
 * `--allowedTools ""` together with `--disallowedTools Bash Write ...` does **not**
 * remove tools from a session. Those flags govern permission *prompting*, not tool
 * *availability*. A run launched that way still reported 133 available tools in its
 * `system/init` event — every native tool, plus every MCP server configured on the
 * host machine (Vercel deploy, Jira writes, Playwright browser control).
 *
 * What actually produces an empty toolset is the combination of:
 *   --settings <file with permissions.deny listing every tool by name>
 *   --strict-mcp-config --mcp-config <file with {"mcpServers":{}}>
 *
 * That works, but it is an *enumeration*, and enumerations rot: every CLI upgrade
 * may add a tool the deny list has never heard of. Discovering that by noticing
 * Cleopatra used it is not an acceptable detection mechanism.
 *
 * So the runner does not trust the deny list. It reads the effective toolset the
 * CLI reports at `system/init` and aborts the run if anything unexpected is
 * present. The deny list is the lock; this is the check that the lock engaged.
 *
 * D-31, Concerns §7 ("default deny"), Concerns §14 ("an update to something you
 * audited is something you haven't audited").
 */

export class ToolsetViolation extends Error {
  readonly unexpected: string[];

  constructor(unexpected: string[]) {
    super(
      `Run aborted: ${unexpected.length} unexpected tool(s) available to the model: ` +
        `${unexpected.join(', ')}. The deny list in runner-settings.json is out of date ` +
        `with this CLI version, or --strict-mcp-config was not applied.`,
    );
    this.name = 'ToolsetViolation';
    this.unexpected = unexpected;
  }
}

/** Every gateway-served tool carries this prefix. Nothing else may be present. */
export const GATEWAY_TOOL_PREFIX = 'mcp__cleo__';

/**
 * @param effectiveTools  `tools[]` from the run's `system/init` event.
 * @param declaredTools   The exact gateway tools this profile is allowed.
 * @throws ToolsetViolation if anything outside `declaredTools` is available.
 */
export function assertToolsetSafe(effectiveTools: string[], declaredTools: string[]): void {
  const declared = new Set(declaredTools);
  const unexpected = effectiveTools.filter((tool) => !declared.has(tool));

  if (unexpected.length > 0) {
    throw new ToolsetViolation(unexpected);
  }
}

/**
 * Non-throwing variant, for reporting on a run that has already finished.
 * Returns the tools that should not have been there.
 */
export function findUnexpectedTools(effectiveTools: string[], declaredTools: string[]): string[] {
  const declared = new Set(declaredTools);
  return effectiveTools.filter((tool) => !declared.has(tool));
}
