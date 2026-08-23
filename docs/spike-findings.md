# Phase S — Spike Findings

Measured on 2026-08-23 against `claude` **2.1.241**, Windows 11, Node **v25.2.1**,
auth `claude.ai` / **pro** subscription.

Every claim here was executed, not reasoned about. Where a claim contradicts a
document, that document has been corrected and the decision updated.

---

## 1. The finding that changes the architecture

**`--allowedTools ""` and `--disallowedTools Bash Write …` do not remove tools from
a session. They govern permission *prompting*, not tool *availability*.**

A run launched with both flags reported **133 tools available** in its `system/init`
event:

- every native tool the deny list named — `Bash`, `PowerShell`, `Write`, `Edit`,
  `Read`, `WebFetch`, `WebSearch`, `Task`;
- harness tools nobody had thought to deny — `CronCreate`, `CronDelete`,
  `SendMessage`, `PushNotification`, `RemoteTrigger`, `Monitor`, `EnterWorktree`;
- and **every MCP server configured on the host machine** — Vercel (including
  `deploy_to_vercel`, `buy_domain`), Atlassian Jira/Confluence writes, and
  Playwright browser control.

That last group is the serious one. Cleopatra's runs would have inherited the
owner's developer tooling by default. Nothing in the original design would have
caught it, because the design assumed `--allowedTools` was the enforcement point.

The model noticed the tools were there and kept trying to use them: the capture ran
**15 turns** of retry against denied permissions before giving up. That is a real
runaway, not a hypothetical one, and it is preserved as the
`contaminated-toolset.ndjson` regression fixture.

### What actually isolates a run

```
--settings <file>            # permissions.deny listing every tool by name
--strict-mcp-config          # ignore host MCP configuration entirely
--mcp-config <file>          # {"mcpServers":{}} — or, later, only ours
```

Verified result: `TOOL COUNT: 0`, `mcp_servers: []`.

`disableAllHooks: true` in the same settings file also removed the host's
`SessionStart` hooks, which had been firing inside our runs and emitting five
`hook_started` events before any work began. Fixture sizes dropped from 31 lines to
11 once isolation was applied.

### Why we still don't trust it

The deny list is an *enumeration*, and enumerations rot. Any CLI upgrade may add a
tool the list has never heard of, and discovering that by noticing Cleopatra used it
is not an acceptable detection mechanism.

So `packages/gateway/src/runner/toolset.ts` reads the effective toolset the CLI
reports at `system/init` and **aborts the run** if anything outside the profile's
declared MCP tools is present. The deny list is the lock; this is the check that the
lock engaged. Concerns §14 already said it — *"an update to something you audited is
something you haven't audited"* — this makes it operational.

**D-31 updated accordingly.**

---

## 2. Open questions from tech-stack §11, now answered

| Question | Answer |
|---|---|
| Are token counts observable under **subscription** auth? | **Yes**, in full. Every result carries `usage.{input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens}`. The quota governor does not need to fall back to turns and wall-clock. |
| Is a dollar figure available? | **Yes** — `total_cost_usd` is reported (e.g. `0.18429`) even on a pro subscription. It is **imputed**, not billed. D-08 stands: record and display it, never gate on it. |
| `better-sqlite3` prebuilds on this Node? | **Yes.** Installed in 2s, 2 packages, no build tools needed on Node 25 / Windows x64. Visual Studio Build Tools are *not* a setup prerequisite. |
| Is `--max-turns` real? | **No.** Confirmed absent. Ceilings are wrapper-enforced. |
| Is effort controllable? | **Yes.** `--effort low\|medium\|high\|xhigh\|max`. The router's `{model, effort}` maps straight onto `--model` and `--effort`. |

### Still unmeasured

`--max-budget-usd` exists as a flag but was not proven to actually fire under
subscription auth. Docker Desktop's sleep/resume behaviour, the Agent SDK package
shape, and the stability of Tailscale's Windows interface name all remain for their
respective phases.

---

## 3. The quota governor gets a gift

The stream emits a `rate_limit_event` per run:

```json
{ "status": "allowed", "resetsAt": 1787500200, "rateLimitType": "five_hour",
  "overageStatus": "rejected", "isUsingOverage": false }
```

D-09 assumed the governor would have to *infer* window state by accumulating usage.
It does not — the CLI reports which window is in force, when it resets, and whether
the request was allowed. The reserve floor can be computed against a real reset
timestamp instead of a guess.

---

## 3a. Three defects only *running* it could find

Fixtures prove parsing. They cannot prove what the CLI does to a live process.
Building `cleo run` and driving it surfaced three things the 30 passing tests had
no way to see.

**The run inherits the caller's directory as context.** Launched from the repo, a
run reported the current git branch, named the modified files in the working tree,
and recited `CLAUDE.md` back verbatim. The CLI composes cwd, git status, and
discovered memory files into its system prompt, so the caller's directory becomes
context the model sees — and an `untrusted-read` profile must never learn about the
owner's repositories.

The obvious fix was also wrong. Moving the workspace to `state/workspace` *inside*
the repo changed nothing, because **CLAUDE.md discovery walks up the directory
tree**: the nested workspace found the repo's memory file two levels above it.
Nesting is not isolation. The workspace now lives outside the project entirely, at
`%LOCALAPPDATA%\Cleopatra\workspace`, verified by a run that answers `NO CONTEXT`.
A regression test asserts it stays outside the repo.

Side benefit worth noting against Blueprint §4's efficiency requirement: the same
prompt dropped from **6,760 to 3,717 tokens**, a 45% saving per run, purely from no
longer loading a memory file that was never meant to be there.

**`runClaude` discarded stderr.** A child that died before emitting any JSON
returned zero turns, zero tokens, and no explanation — which is exactly what
happened when the config paths broke. stderr is now captured and surfaced.

**Relative config paths broke the moment cwd changed.** `--settings` and
`--mcp-config` are resolved absolutely now.

**Also observed:** the rate-limit status is not binary. Live runs returned
`allowed_warning`, not `allowed` — a third value between allowed and rejected. The
quota governor's reserve floor (D-09) should treat it as the early signal it plainly
is, rather than testing `status === 'allowed'`.

---

## 3b. The deny list rotted, and the assertion caught it (Phase 5)

`toolset.ts` was written on the argument that a deny list is an enumeration and
enumerations rot — "any CLI upgrade may add a tool the deny list has never heard
of, and discovering that by noticing Cleopatra *used* it is not an acceptable
detection mechanism."

That happened, for real, while wiring up chat streaming. The first live chat run
aborted with four tools available that the deny list did not name:

```
TaskCreate, TaskGet, TaskList, TaskUpdate
```

They had not appeared in the Phase S captures. The run's output was discarded, the
tools were added to `runner-settings.json`, and the next run came back clean.

Two things worth keeping from this:

- **The control worked exactly as designed**, in production rather than in a test,
  against a gap that no amount of care in writing the deny list would have closed.
- **The first error message was useless.** It said "that run had tools available it
  should not have" without naming them, which is not a diagnosis. It now lists
  them, because this is precisely the failure where knowing *which* tool leaked is
  the entire fix.

A related bug surfaced in the same session: the gateway resolved its isolation
config relative to `process.cwd()`, so starting from any other directory silently
disabled `--settings` and `--strict-mcp-config` altogether. Same class as the
Phase S workspace bug. Paths are now anchored to the module, and the config files
are copied next to `dist/` at build time.

---

## 3c. Wiring the MCP transport (Phase 5)

Three things worth keeping from building the bridge.

**The profile is bound to the run token, not sent with the call.** The MCP server
is a separate process sharing a machine with untrusted content. If the profile
travelled in the request body, a subverted one could simply ask for `host-work`.
It cannot: the gateway looks the profile up from the token it minted, and the
subprocess has no say.

**An empty schema is worse than no tool.** The MCP SDK bundles Zod 3 and this
project is on Zod 4, so their schema objects are incompatible. The first attempt
worked around that by registering tools with an empty schema — which shipped tools
whose parameters the model could not see. It guessed at argument names and failed
in a loop until it hit the turn ceiling. Switching to the low-level `Server` API,
which speaks plain JSON Schema, fixed it: the same request went from 13 flailing
turns to 2 clean ones.

**Turn ceilings calibrated on tool-less runs kill tool-using ones.** The cheap
tier allowed 4 turns, set in Phase 1 when nothing had tools. A read-then-answer is
already 3–4 turns before any thinking. Routing now takes `hasTools` — a fact about
the run, not a preference — and budgets accordingly. The routing-input guard test
fired on that addition, which is exactly what it is for: every new field has to be
harness-controlled rather than content-derived, and acknowledged deliberately.

---

## 4. Windows-specific gotchas

- **`spawn(..., {shell: true})` mangles quoted arguments.** The first fixture round
  was silently corrupted this way: prompts arrived truncated, and the model replied
  "looks like your message got cut off". `claude` resolves to a native
  `C:\Users\roman\.local\bin\claude.exe`, so `shell: false` works directly and is
  both correct and safer. Tests now assert the argument vector.
- **Node v25.2.1 is installed and is not an LTS line.** Everything works, but a
  24/7 service should not run on a release train with a short support window.
  `engines` is set to `>=22`; `cleo doctor` should warn on an odd-numbered major.
  Not a blocker for the spike.

---

## 5. What carries forward

**Kept:**
- `tests/fixtures/stream-json/*.ndjson` — five real captures plus the contaminated
  regression case, with a manifest recording the CLI version.
- `packages/gateway/src/runner/` — `ndjson.ts`, `events.ts`, `run.ts`, `toolset.ts`.
  These were written to Phase 0 standards with 30 passing tests, not as spike code.
- `packages/gateway/runner-settings.json` and `runner-mcp.json` — the isolation
  configuration, which is now a security control rather than a convenience.

**To be deleted at the end of the phase:** `packages/gateway/src/spike/`.

**Re-run `node scripts/capture-fixtures.mjs` whenever the pinned CLI version
changes, and diff the output.** A shape change there is exactly the silent
regression Concerns §14 exists to catch.
