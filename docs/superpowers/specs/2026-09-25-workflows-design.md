# Workflows — design

Date: 2026-09-25. Status: **approved in conversation, awaiting written review.**

This document is a plan, and this repository deletes plans once they have been
carried out (`docs/build-record.md`, first paragraph). When the work is done the
durable parts of this file move into decision **D-149** in
`docs/cleopatra-decisions.md` and into the build record, and this file goes.

---

## Purpose

The owner wants automations that are *programs*, not prompts: something that
runs on their PC's own resources, deterministically, with typed arguments,
from three places — a terminal (`cleo run imagegen --prompt "..."`), the
dashboard, and a schedule — and that can be built either by hand on a canvas or
by asking Cleo in chat. The two worked examples:

1. *"Gather my PC temperature for two minutes, then report average, min and
   max."* — sample a sensor every ten seconds for 120 seconds, compute over the
   samples, deliver the report.
2. *"imagegen"* — take a `prompt` argument, POST it to a local image generator
   (ComfyUI on `127.0.0.1:8188`), poll until finished, keep the picture.

The visual approach is **n8n's**: a canvas of nodes joined by edges, one side
panel per node for its parameters, and per-node results after a run.

## What this reverses, and says so

- **D-49** says "a chain that can branch is a workflow engine, and D-49 orders
  effort away from becoming one". The owner has decided otherwise, on
  2026-09-25. The three nouns stand — this *is* the automate pillar — and the
  sentence is superseded by D-149.
- **D-92** refused an expression language so a workflow "stays readable at a
  glance". That reasoning is kept: conditions here are typed checks, templates
  are references with no functions, and the canvas is the readable form.
- **D-31**'s tool list, **D-38**'s CLI surface and the tech stack's dependency
  table each grow. Each change is recorded in D-149.

## Scope

In: the shared spec, the engine, storage, HTTP routes, the operator token and
CLI, four chat tools and a Claude Code skill, scheduling through the Start
node, the Workflows screen with the canvas, tests, and the documents.

Out, deliberately (see §13): resuming a Claude session inside a prompt node
after an approval; running "to this node"; concurrent branches; workflow
version history; overlay and open-links nodes (they arrive with those features).

---

## 1. The spec

One Zod schema, `packages/shared/src/workflow.ts`, imported by the gateway, the
UI, the CLI and the chat tools. Nothing validates a workflow any other way.

### 1.1 Workflow

| Field | Type | Rule |
| --- | --- | --- |
| `name` | string | `^[a-z][a-z0-9-]{1,39}$`; not a built-in job name; never starts with `wf-` (reserved for the schedule's automation) |
| `description` | string | 1–300 characters |
| `inputs` | `Input[]` | at most 8; names unique |
| `nodes` | `Node[]` | 1–40; ids unique; exactly one `start` |
| `edges` | `Edge[]` | at most 80 |
| `limits` | object | `wallClockMinutes` 1–360, default 30 |

The `version` integer and timestamps are storage, not spec: `PUT` bumps the
version.

### 1.2 Inputs

The generated-tool field kinds (`tools-creator/spec.ts`), reused so the run
form, the CLI and the chat tool share one validator:

```
{ kind: 'text' | 'number' | 'select' | 'file', name, label,
  optional?: boolean, default?: string, options?: string[] /* select */ }
```

`name` is `^[a-z][a-z0-9_]{0,39}$`. `cleo run imagegen --prompt "a cat"` binds
`--prompt` to the input named `prompt`. A `file` input is base64 on the wire
and a path on disk inside the run directory; a scheduled run refuses a workflow
whose required inputs have no default.

### 1.3 Nodes

Common fields: `id` (`^[a-z][a-z0-9_]{0,39}$`, derived by the UI from the
label), `kind`, `label` (1–60 characters), `position: {x, y}` (canvas only, the
engine ignores it), `params` (per kind, below).

Every node that runs produces a result with the same shape, which templates and
conditions read:

| Result field | Meaning |
| --- | --- |
| `ok` | true when the node completed without error |
| `output` | text, at most 200 KB; the first 8 KB is kept in the run row, the whole in the run directory |
| `number` | the first number in `output`, or null |
| `exitCode` | shell only |
| `file` | a path, when the node produced a file |
| `untrusted` | see §2.1 |

| Kind | Params | Runs where | Output |
| --- | --- | --- | --- |
| `start` | `trigger: {kind:'manual'} \| {kind:'schedule', expression, deliver?: 'notify'\|'artifact'\|'both'}` | — | none; it is the entry and the owner of the inputs |
| `shell` | `language: 'powershell' \| 'cmd'`, `script` (1–4000, template), `timeoutSeconds` 1–3600 default 60, `why?` (1–400, shown on a cartouche) | the host, through `HostExec` | stdout; `exitCode`; non-zero exit is `ok: false` |
| `script` | `language: 'python' \| 'node'`, `code` (1–50000), `files: Record<name, template>` at most 8, `produces: 'text' \| 'file'` (amended: explicit, default text) | `cleo-exec`, no network, the generated-tool shim | stdout, or `/scratch/output/result` as `file` |

*Amended during the build:* every runner kind (`shell`, `script`, `tool`,
`prompt`, `http`) also carries `onError: 'stop' | 'continue'`, default `stop`;
`continue` fires `out` with `ok: false` so a condition can test `failed`.
| `tool` | `tool` (a generated tool's name), `values: Record<name, template>` | `cleo-exec` via `ToolExecutor` | the tool's text or file |
| `prompt` | `profile: 'host' \| 'web' \| 'sandbox'`, `prompt` (1–4000, template), `tools?: string[]` (narrowing only), `effort?` | one `agent.turn` with the profile set explicitly, `jobProfile: 'workflow'`, `background: true` | the reply text |
| `http` | `endpoint` (a registered endpoint's name), `body?` (template, at most 20 KB), `saveAs: 'text' \| 'file'`, `timeoutSeconds` 1–300 default 30 | the gateway, through `EndpointBook` with redirects refused (D-69) | response body as text, or a file |
| `notify` | `text` (template, 1–4000), `channel?` | `OwnerNotifier` | none |
| `artifact` | `path` (template, relative, sanitised, inside `workflows/<name>/`), `content` (template) or `from` (a node id whose `file` is copied) | the workspace, so it lands in the Library | `file` |
| `wait` | `seconds` 1–3600 | the engine | none |
| `repeat` | `times?` 1–1000 or `forSeconds?` 1–86400 (exactly one), `everySeconds?` 1–3600, `until?: Condition`, `collect?` (a body node id) | the engine | `count`; `outputs` (the collected node's `output`, one per iteration, newline-joined); `numbers` |
| `if` | `when: Condition` | the engine | none; it fires one port |

`shell` on Windows writes the rendered script to `<runDir>/<node>.ps1` (or
`.cmd`) and runs `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass
-File <path>` through `HostExec`, so the ledger carries the launch line and, new
in this change, the script text. **Classification runs on the script text,
never only on the launch line** (§2.3).

### 1.4 Edges and ports

`{ from: nodeId, port: PortName, to: nodeId }`.

| Kind | Output ports |
| --- | --- |
| `start`, `shell`, `script`, `tool`, `prompt`, `http`, `notify`, `artifact`, `wait` | `out` |
| `if` | `true`, `false` |
| `repeat` | `each`, `done` |

Every node has one input. A node may have several incoming edges (a join) and a
port may have several outgoing edges (a fan-out). Rules, checked at save:

- The graph is acyclic. `repeat` is the only loop construct.
- The **body** of a `repeat` is every node reachable from its `each` port. The
  body is closed: no edge enters it except from `each`, and no edge leaves it.
  `collect`, when set, names a body node; when absent the body must have exactly
  one leaf, which is collected.
- `until` may only name body nodes.
- Every node except `start` is reachable from `start`.

### 1.5 Conditions

A discriminated union on `check`; nothing else is a condition:

```
{ check: 'ok' | 'failed', node }
{ check: 'contains' | 'lacks', node, phrase }      // case-insensitive, 1–200, may be a template
{ check: 'above' | 'below', node, value: number }  // uses result.number; null never matches
{ check: 'input', name }                           // supplied and non-empty
```

`phrase` may be a template (`"{{ nodes.extract_id.output }}"`), which is how a
poll waits for an id that an earlier node produced. The comparison is still a
boolean; nothing from the phrase reaches anything else.

### 1.6 Templates

The only way a value moves. `{{ ... }}` around one reference:

| Reference | Value |
| --- | --- |
| `inputs.<name>` | the supplied or default value; a file input renders as its path |
| `nodes.<id>.output` / `.number` / `.exitCode` / `.file` | that node's result |
| `nodes.<repeatId>.outputs` / `.numbers` / `.count` | a repeat's collection |
| `run.id`, `run.startedAt`, `workflow.name`, `now` | run facts, ISO timestamps |

No functions, no arithmetic, no defaults. A reference to an input or node that
does not exist, or to a node that cannot have run before this one (it is not an
ancestor in the graph), is a save-time problem naming the node and field.

Fields that accept templates, and no others: `shell.script`, the values of
`script.files` and `tool.values`, `prompt.prompt`, `http.body`, `notify.text`,
`artifact.path` and `artifact.content`, and a condition's `phrase`.
`artifact.path` is sanitised after rendering: path separators, colons and
anything outside `[A-Za-z0-9._ -]` become `-`, and the result must stay inside
`workflows/<name>/`.

### 1.7 Validation

`validateWorkflow(spec) → { problems: Problem[]; approvals: NodeNeedingGrant[] }`
where a problem is `{ node: id | null, field: string | null, message }`. Every
problem is returned, not the first. The same function serves `PUT`, `validate`,
the chat tool and the CLI, and a message is always a sentence a model can act
on ("Node read_sensor references nodes.loop.outputs, but loop runs after it.").

---

## 2. Trust

### 2.1 Taint

A node's result is **untrusted** when it read the outside world or was shaped
by something that did:

| Kind | Untrusted when |
| --- | --- |
| `http` | always |
| `prompt` with `web` or `sandbox` | always — those profiles read untrusted content |
| `script`, `tool` | any referenced template value was untrusted |
| `prompt` with `host` | never |
| `shell` | never (it may not reference untrusted values, below) |
| `repeat` | its collected node is |

The rule that keeps invariant 1 exact: **a `shell` node and a `host` prompt
node may not reference an untrusted value.** Validation refuses the save and
names the node; the engine re-checks at run time and fails the node if the
static check was somehow bypassed. `notify` and `artifact` may carry untrusted
text — a message and a Library file are what generated-tool results already
are today, and the run drawer marks the value as untrusted.

An `if` or `until` may test an untrusted node's output. The result is a boolean
and the branches are owner-written and pre-approved, which is the argument
D-92 already accepts for `said`.

### 2.2 Approve on save: standing grants

Owner decision, 2026-09-25: a tier-3 step is approved **once, on save, for its
exact text**, and that grant covers every run until the text changes.

- On `PUT`, for every `shell` node whose script contains no `{{` and classifies
  as tier 3, and for every `http` node whose endpoint method is not `GET` and
  whose body contains no `{{`: compute `hash = sha256(kind + payload)`. If
  `workflow_grants` holds a `granted` row for `(workflow, node)` with that hash,
  nothing happens. Otherwise raise an ordinary `Approval` with tool
  `workflow_step`, `taskId: 'workflow:<name>'`, `claudeSessionId: null`, the
  exact payload `{ workflow, node, kind, language | method+url, script | body }`,
  and `rationale` from the node's `why` or "Saved in <workflow>, node <label>".
  Deliver it through `ApprovalFlow`. The save succeeds; the response lists the
  approvals; the workflow shows "waiting for approval".
- On a decision, `ApprovalFlow` dispatches `workflow_step` approvals to the
  workflow module instead of resuming a session: approved → the grant row is
  `granted`; denied or expired → `refused`, and the workflow shows "refused:
  <node>". Grants are **standing**, not single-use: `consumeGrant` is not
  involved.
- Editing the node's text deletes its grant row; deleting the node or the
  workflow deletes its grants. The next save raises a fresh cartouche.
- Each node is its own cartouche. There is no "approve all" (invariant 4).

### 2.3 Run time

Before a `shell` node runs, the engine renders the script and classifies the
**rendered text** with `classifyCommand`. Tier 1 or 2 runs. Tier 3 runs only
with a grant whose hash matches the rendered text — which can only be true for
a static script — and then passes `approvedBy: <approval id>` to `HostExec`, so
the ledger records the grant. Otherwise the engine raises an approval whose
payload is the rendered script, marks the run `awaiting-approval`, persists it
and returns. On approval the run resumes at that node (§3.3); on denial or
expiry it fails with the reason. The same applies to a non-GET `http` node.

### 2.4 Prompt nodes

A `prompt` node is one Claude turn. If that turn stops on an approval of its
own (`awaitingApproval`), the workflow run ends as `blocked`, naming the pending
approval. The owner can decide it on Approvals and run the workflow again; the
resumed turn is not threaded back into the run in this version (§13).

`prompt` with `host` gets `host-work`'s tools intersected with `params.tools`.
The narrowing is applied through `RunOptionsChoice.tools`, which can only ever
shrink (D-81).

### 2.5 Ceilings

| Ceiling | Value |
| --- | --- |
| wall clock per run | `limits.wallClockMinutes`, default 30, max 360; paused while awaiting approval |
| nodes per workflow | 40 |
| repeat iterations per run | 1,000, across all repeats |
| output per node | 200 KB; more fails the node |
| shell timeout | per node, max 3,600 s |
| script or tool | 120 s, as generated tools today |
| http | per node, max 300 s |
| prompt | the profile's run caps; quota through the governor as today |

A ceiling stops the run as `failed` with the ceiling named.

---

## 3. Engine

`packages/gateway/src/workflows/engine.ts`, constructed with the runners it
dispatches to: `HostExec`, `SandboxRuntime`, `ToolExecutor`, `Agent`,
`EndpointBook`, `OwnerNotifier`, the workspace path, `ApprovalBook`,
`ActivityBook`, the store. Nothing in it reaches the host or the network except
through those.

### 3.1 Order

Nodes are visited in a deterministic topological order, ties broken by edge
order, one at a time. A node **runs** when every incoming edge has settled. An
edge settles when its source ran and fired that port, or when its source was
skipped or fired a different port. A node whose incoming edges all settled
without firing is **skipped**, and skipping propagates. This makes a diamond
after `if` or after a fan-out run once, and never twice.

No two nodes run concurrently in this version.

### 3.2 `repeat` and `if`

`if` evaluates its condition against results so far and fires one port.

`repeat` runs its body as a sub-walk per iteration: body results are fresh each
time, the collected node's `output` is appended, `until` is checked after the
iteration, and `everySeconds` waits for the remainder of the interval after the
iteration's own duration. `times` or `forSeconds` bounds it, and the 1,000
ceiling bounds both. Then `done` fires with `count`, `outputs`, `numbers`.

*Amended during the build:* a body node that would park the run on an approval
blocks the run instead, with a sentence saying to make its text static — a
resume inside an iteration would need per-iteration checkpoints.

### 3.3 Persistence, stop, restart, resume

The run row (`workflow_runs`) is written when the run starts and after every
node, with each node's result (first 8 KB of output), timings and the run
status: `running`, `done`, `failed`, `blocked`, `awaiting-approval`, `stopped`.
Full outputs and files go to `<state>/workflow-runs/<runId>/`, outside the
workspace so they do not appear in the Library.

- **Stop**: `POST /api/workflow-runs/:id/stop` aborts the current node's
  runner (`HostExec` timeout, container kill, `agent.stop`) and settles the run
  as `stopped`.
- **Restart**: at boot, every run still `running` is marked `failed` with
  "the gateway restarted", the honest answer — nothing is re-executed.
- **Resume**: a run `awaiting-approval` holds the node id and approval id. On
  approval the engine reloads the run, re-renders the node from persisted
  results, checks the rendered hash equals the approved payload's hash, and
  continues the walk from that node. On denial or expiry the run is `failed`.

### 3.4 What the owner sees

Each run is an activity of kind `workflow` (`ActivityBook.start`), one step per
node ("Read sensor", "Repeat 3 of 12", "Waiting for your approval"), so the
brain on Home is busy while it runs and the card is the outcome afterwards
(D-50). A scheduled run's final text is delivered the way the automation
asks (`deliver`); a manual run delivers nothing beyond its own nodes.

---

## 4. Storage

Migration 60, in `store.ts`. Queries in a new `store/workflows.ts` exporting
`WorkflowStore`, constructed by `Store` with its own handle and exposed as
`store.workflows` — the single-writer rule holds and `store.ts` gains one line
per table rather than one method per query.

```sql
CREATE TABLE workflows (
  name       TEXT PRIMARY KEY,
  spec       TEXT NOT NULL,          -- JSON, validated on the way in
  version    INTEGER NOT NULL DEFAULT 1,
  source     TEXT NOT NULL,          -- ui | chat | cli
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE workflow_runs (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  version               INTEGER NOT NULL,
  trigger               TEXT NOT NULL,   -- ui | cli | schedule | chat
  args                  TEXT NOT NULL,   -- JSON
  status                TEXT NOT NULL,
  nodes                 TEXT NOT NULL,   -- JSON: per-node results
  error                 TEXT,
  awaiting_node         TEXT,
  awaiting_approval_id  TEXT,
  started_at            TEXT NOT NULL,
  ended_at              TEXT
);
CREATE INDEX idx_workflow_runs_name ON workflow_runs(name, started_at);
CREATE TABLE workflow_grants (
  workflow    TEXT NOT NULL,
  node_id     TEXT NOT NULL,
  hash        TEXT NOT NULL,
  approval_id TEXT NOT NULL,
  status      TEXT NOT NULL,           -- pending | granted | refused
  created_at  TEXT NOT NULL,
  PRIMARY KEY (workflow, node_id)
);
ALTER TABLE custom_jobs ADD COLUMN workflow TEXT;
ALTER TABLE custom_jobs ADD COLUMN workflow_args TEXT;
```

Retention: runs older than the activity retention (30 days) are pruned on the
same sweep, always keeping the last 20 per workflow. Run directories are
removed with their rows.

---

## 5. Routes

`packages/gateway/src/workflows/routes.ts` exports
`registerWorkflowRoutes(app, deps)`; `gateway.ts` calls it once. The first
feature whose routes live outside `gateway.ts`.

| Method and path | Does |
| --- | --- |
| `GET /api/workflows` | summaries: name, description, trigger in words, input count, last run, grant state |
| `GET /api/workflows/schema` | the JSON schema from Zod, for the editor and the CLI |
| `GET /api/workflows/templates` | the two starter workflows (§12) |
| `POST /api/workflows/validate` | `{spec}` → `{problems, approvalsNeeded}`; saves nothing |
| `GET /api/workflows/:name` | the spec, its grants, its last run |
| `PUT /api/workflows/:name` | validate, save, sync the schedule (§8), raise grants (§2.2); 400 with `problems` when invalid |
| `DELETE /api/workflows/:name` | remove the workflow, its grants, its schedule automation |
| `POST /api/workflows/:name/run` | `{args}` → 202 `{run, activityId}`; 400 with field problems |
| `GET /api/workflows/:name/runs` | last 50 |
| `GET /api/workflow-runs/:id` | one run with node results |
| `GET /api/workflow-runs/:id/output/:node` | the full output text or file |
| `POST /api/workflow-runs/:id/stop` | stop it |

Session routes, all of them. `/api/service/*` and the secrets are untouched.

---

## 6. The operator token and the CLI

The CLI has never had an authenticated path to a running gateway. It gets one,
narrow by construction:

- At boot the gateway writes 32 random bytes, base64url, to
  `<state>/operator.token` (the state directory is owner-only, checked by
  `cleo doctor`), keeps it in memory, and overwrites it on every start.
- A request is accepted on the operator token when, and only when: the path
  starts with `/api/workflows` or `/api/workflow-runs`, the socket's remote
  address is loopback, and the bearer matches in constant time. It is a third
  authentication route beside the session cookie and the run token, and it is
  refused everywhere else — never on service, secrets, approvals or MCP routes.
- The CLI reads the file. Absent or refused means "Cleo is not running. Start
  it with `cleo start`."

`cleo run <name> [--<input> <value>]... [--json] [--no-wait]`

- `<name>` matches a workflow → run it and stream node names as they settle
  (`▸ Read sensor · done · 0.4s`), exit 0 on `done`, 3 on `failed`, `blocked`
  or `stopped`, 4 on `awaiting-approval` with `--no-wait` (without it, it keeps
  waiting and says which approval).
- No workflow of that name and no `--` options → the existing raw-prompt
  debugging path, unchanged, with one line saying so.
- No workflow of that name with `--` options → "No workflow called X. `cleo
  workflow list` shows what there is."

`cleo workflow list | show <name> | put <file.json> | rm <name> | runs <name>
[--last N] | validate <file.json> | schema`

`put` prints problems keyed by node and the approvals it raised.

---

## 7. Chat tools and the Claude Code skill

Four tools, `host-work` only, registered from `workflows/workflow-tools.ts`,
their names reserved from generated tools:

| Tool | Tier | Input | Notes |
| --- | --- | --- | --- |
| `workflow_schema` | 1 | — | the JSON schema plus the authoring rules in prose (taint, approve-on-save, templates) |
| `list_workflows` | 1 | — | names, descriptions, inputs, trigger, last run |
| `create_workflow` | 2 | `{spec, why}` | validates; every problem returned as sentences; saves with `source: chat`; Revert deletes it; the owner is notified; approvals raised are listed in the answer so Cleo can say "two steps need your approval" |
| `run_workflow` | 2 | `{name, args}` | starts a run, returns the run id; refuses missing required inputs by field |

A chat message naming a workflow routes to `host-work` (`chooseProfile` gains
`workflow` in its set-up regex, beside "schedule" and "watch"). When inputs are
missing, Cleo asks with the existing `ask_user`.

`.claude/skills/cleo-workflows/SKILL.md` teaches the same thing to Claude Code
at a terminal: fetch the schema with `cleo workflow schema`, write the JSON,
`cleo workflow validate`, then `cleo workflow put`, and tell the owner which
nodes need approving.

---

## 8. Scheduling

The Start node owns the trigger. On `PUT`:

- `trigger.kind === 'schedule'` → upsert the automation `wf-<name>` with the
  expression, `prompt: "Runs the workflow <name>."`, `workflow: <name>`,
  `workflow_args: <input defaults>`, `deliver` from the trigger. `JobBook`'s
  refusals (fifteen-minute floor, ten-job cap) come back as problems on the
  Start node. A required input without a default is a problem on the input.
- `trigger.kind === 'manual'` → delete `wf-<name>` if it exists.

`Scheduler.syncCustomJobs` is unchanged; `runCustomJob` in `gateway.ts` checks
`job.workflow` and runs the engine with `trigger: 'schedule'`. The run's
**result text** — the `output` of the last node that ran and produced one,
where a `notify` node's rendered text counts as its output — is returned as the
automation's result, so delivery, run history and failure policy all work as
they do for prompts. A run that ends `failed`, `blocked` or `stopped` throws,
which is what the failure policy expects. The Jobs screen shows the row as "runs workflow <name>"; pausing it
there pauses the schedule, and the Start node shows "paused on Jobs".

---

## 9. The screen

### 9.1 Destination and list

`workflows` joins `DESTINATIONS` in Overview after Tools, key `g w`, icon
`Icon.flow` (new glyph, same family). `tests/e2e/rail.test.ts` measures it; if
the rail no longer fits at 864 px the Tools and Workflows rows are merged into
one destination with two tabs, which is the fallback and not the plan.

The list is the shared `.row` layout: name, trigger in words, input count, last
run and its state, a `clp-badge--warn` "waiting for approval" or
`clp-badge--danger` "refused" when a grant is not `granted`, and a `RowMenu`
with Run, Open, Runs, Duplicate, Delete. `+` opens a blank canvas. Empty state:
one sentence and the two starter templates.

### 9.2 Canvas

`#/workflows/<name>` renders `@xyflow/react` 12.12.0 (pinned exact, MIT,
`base.css` only) with custom node and edge components and no default styling:

- A node is a `clp-card`-shaped panel: kind glyph, label, one-line summary
  (script's first line, endpoint name, prompt profile, repeat's bound). Ports
  are gold dots; `if` and `repeat` label theirs. Edges are lapis curves.
- States: selected (focus ring), invalid (danger edge and a mark, with the
  problem in the panel), running (a soft pulse, none under reduced motion),
  done and failed glyphs after a run, untrusted result marked.
- Pan, zoom, drag, connect by dragging a port, delete with Backspace, fit to
  view. Start is fixed and cannot be deleted.
- A node palette (button or right-click) lists the kinds with one sentence
  each.
- Toolbar: Run (opens the inputs form when there are inputs, then runs),
  Save (disabled while problems exist), Runs, and the trigger summary.

### 9.3 Node panel and outline

The right panel shows the selected node's parameters as design-system fields —
`clp-field`, `clp-input`, `clp-radio`, a monospace textarea for scripts and
prompts — validated live through `validateWorkflow` on the client, with
problems shown on the field and pinned to the node. Templates are inserted from
a picker listing the references that are valid *for this node*, so an
impossible reference is hard to type.

The **outline** is a list beside the canvas: nodes in walk order, each a row
with its kind and label, Tab-reachable, Enter opening its panel; every panel has
a "Then" field listing the node's outgoing connections per port with add and
remove. Everything the mouse does on the canvas has a path here. The axe suite
gains `workflows` in `VIEWS`.

### 9.4 Runs drawer

Opens from Runs or after Run: a list of runs, and for one run its node results
in order — status, duration, exit code, output with "show more" fetching the
full text, files as Library links, an "untrusted" mark where §2.1 says so, and
for `awaiting-approval` a link to the cartouche on Approvals. Stop is live while
running. Progress arrives over `/api/activities/stream`, so the canvas and the
drawer animate together.

### 9.5 Creation manager

A `workflow` entity: name and description, submit opens the canvas at the new
name. The "Just say it" tab does not attempt workflows.

### 9.6 Styling

Tokens only, no raw hex; glow behind nodes never on text; contrast checked by
the existing token tests. `motion.ts`'s reduced-motion flag disables the pulse
and edge animation.

---

## 10. Tests, written first

| Suite | File | Asserts |
| --- | --- | --- |
| spec | `packages/shared/test/workflow.test.ts` | ids and names, ports per kind, acyclic, closed repeat bodies, reachability, references resolve and precede, every problem returned, taint refused for shell and host prompt, static-vs-dynamic detection |
| engine | `packages/gateway/test/workflow-engine.test.ts` | order and joins, skip propagation, `if` ports, `repeat` bounds, `until`, `everySeconds` timing with an injected clock, templates, ceilings, stop, restart marks `failed`, resume after approval re-checks the hash |
| grants | `packages/gateway/test/workflow-grants.test.ts` | a grant matches only its hash; edit deletes it; deny marks refused; run-time tier 3 without a grant parks the run |
| routes | `packages/gateway/test/workflow-routes.test.ts` | validation problems keyed by node; operator token accepted only on workflow paths, only from loopback, never on `/api/service/*` or secrets; run token still refused here |
| schedule | `packages/gateway/test/workflow-schedule.test.ts` | Start trigger upserts and deletes `wf-<name>`; refusals land on the Start node; the scheduler runs the engine |
| CLI | `packages/gateway/test/cli-run-workflow.test.ts` | argument binding, the three name outcomes, exit codes, the missing-token message |
| chat tools | `packages/gateway/test/workflow-tools.test.ts` | refusals are sentences; `create_workflow` lists approvals; Revert deletes; names reserved |
| boundary | `tests/boundary/boundary.test.ts` | no untrusted value reaches a `shell` node or a `host` prompt node, statically and at run time; `workflow_step` grants cannot be redeemed for a different hash |
| UI | `packages/ui/test/workflow-panel.test.tsx`, `workflow-outline.test.tsx` | every kind renders its fields; outline mirrors nodes and edits connections |
| e2e | `tests/e2e/workflow-run.test.ts` | a seeded two-node workflow runs from the screen; the drawer shows both outputs; axe and rail pass with the new destination |
| hidden spawn | existing `hidden-spawn.test.ts` | the shell runner passes `HIDDEN` |

---

## 11. Documents

- `docs/cleopatra-decisions.md`: **D-149 — Workflows are bounded programs on
  the owner's machine [settled]**: the reversal of D-49's sentence, the
  narrowing of D-92, approve-on-save with standing grants, taint by data flow,
  the operator token, React Flow as a dependency, the prompt-node limitation,
  and what was deliberately not built.
- `docs/tasks.md`: rows for the work and for the follow-ups in §13.
- `docs/build-record.md`: what it taught, once it has taught something.
- `CLAUDE.md`: `cleo run <workflow>` and `cleo workflow` in Commands; the note
  that the CLI reaches the gateway through `operator.token`.
- `docs/cleopatra-tech-stack.md` §3: `@xyflow/react` in the Control UI table.
- `docs/cleopatra-feature-blueprint.md` §3: one line under proactivity.
- `packages/gateway/src/mcp/tools.ts`: the four tools on `host-work`;
  `RESERVED_TOOL_NAMES` grows by four.

---

## 12. Examples

Both ship as the starter templates.

### 12.1 PC temperature for two minutes

The sensor line is the part the owner changes for their hardware: the WMI
thermal zone is what Windows exposes without extra software, and a machine with
LibreHardwareMonitor or a vendor tool substitutes its own one-liner.

```json
{
  "name": "pc-temperature",
  "description": "Sample the CPU temperature for two minutes and report the average, minimum and maximum.",
  "inputs": [],
  "nodes": [
    { "id": "start", "kind": "start", "label": "Start", "position": { "x": 0, "y": 0 },
      "params": { "trigger": { "kind": "manual" } } },
    { "id": "sample", "kind": "repeat", "label": "Sample", "position": { "x": 240, "y": 0 },
      "params": { "forSeconds": 120, "everySeconds": 10, "collect": "read_sensor" } },
    { "id": "read_sensor", "kind": "shell", "label": "Read sensor", "position": { "x": 480, "y": 120 },
      "params": { "language": "powershell", "timeoutSeconds": 15,
        "script": "$t = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object -First 1 -ExpandProperty CurrentTemperature\n[math]::Round($t / 10 - 273.15, 1)" } },
    { "id": "stats", "kind": "script", "label": "Average, min, max", "position": { "x": 480, "y": 0 },
      "params": { "language": "python",
        "files": { "samples": "{{ nodes.sample.outputs }}" },
        "code": "vals=[float(l) for l in open('/scratch/inputs/samples').read().split() if l.strip()]\nprint(f\"{len(vals)} samples: avg {sum(vals)/len(vals):.1f} C, min {min(vals):.1f} C, max {max(vals):.1f} C\")" } },
    { "id": "report", "kind": "notify", "label": "Report", "position": { "x": 720, "y": 0 },
      "params": { "text": "CPU temperature over two minutes — {{ nodes.stats.output }}" } }
  ],
  "edges": [
    { "from": "start", "port": "out", "to": "sample" },
    { "from": "sample", "port": "each", "to": "read_sensor" },
    { "from": "sample", "port": "done", "to": "stats" },
    { "from": "stats", "port": "out", "to": "report" }
  ],
  "limits": { "wallClockMinutes": 10 }
}
```

`read_sensor` is static and classifies below tier 3, so no cartouche. `stats`
reads only trusted values, so `report` is trusted. Binding `forSeconds` to an
input is a follow-up in §13; until then the duration is edited on the node.

### 12.2 imagegen

Assumes two endpoints registered on the Tools screen: `comfy-prompt` as `POST
http://127.0.0.1:8188/prompt` and `comfy-history` as `GET
http://127.0.0.1:8188/history`. Endpoints are fixed URLs today, so the poll
reads the whole history and waits for its own id to appear, and the finished
picture is taken from ComfyUI's output folder by a static shell node rather
than fetched by a URL that would need the id in it. "Endpoint URL templates"
in §13 is what would make that fetch one `http` node.

The `body` below carries a placeholder where ComfyUI's own workflow graph goes;
the template ships with a real minimal graph for the default checkpoint, which
is too long to reproduce here.

```json
{
  "name": "imagegen",
  "description": "Generate an image from a prompt with the local ComfyUI and keep it in the Library.",
  "inputs": [
    { "kind": "text", "name": "prompt", "label": "Prompt" }
  ],
  "nodes": [
    { "id": "start", "kind": "start", "label": "Start", "position": { "x": 0, "y": 0 },
      "params": { "trigger": { "kind": "manual" } } },
    { "id": "queue", "kind": "http", "label": "Queue the prompt", "position": { "x": 240, "y": 0 },
      "params": { "endpoint": "comfy-prompt", "saveAs": "text",
        "body": "{\"prompt\": <ComfyUI graph JSON with \"{{ inputs.prompt }}\" in its CLIPTextEncode node>}" } },
    { "id": "extract_id", "kind": "script", "label": "Read the prompt id", "position": { "x": 480, "y": 0 },
      "params": { "language": "python",
        "files": { "queued": "{{ nodes.queue.output }}" },
        "code": "import json; print(json.load(open('/scratch/inputs/queued'))['prompt_id'])" } },
    { "id": "poll", "kind": "repeat", "label": "Wait for it", "position": { "x": 720, "y": 0 },
      "params": { "times": 60, "everySeconds": 5, "collect": "check",
        "until": { "check": "contains", "node": "check", "phrase": "{{ nodes.extract_id.output }}" } } },
    { "id": "check", "kind": "http", "label": "Check the history", "position": { "x": 960, "y": 120 },
      "params": { "endpoint": "comfy-history", "saveAs": "text" } },
    { "id": "keep", "kind": "shell", "label": "Keep the newest picture", "position": { "x": 960, "y": 0 },
      "params": { "language": "powershell", "timeoutSeconds": 30,
        "script": "$f = Get-ChildItem \"$env:USERPROFILE\\ComfyUI\\output\\*.png\" | Sort-Object LastWriteTime -Descending | Select-Object -First 1\nNew-Item -ItemType Directory -Force workflows\\imagegen | Out-Null\nCopy-Item $f.FullName workflows\\imagegen\\\nWrite-Output $f.Name" } },
    { "id": "tell", "kind": "notify", "label": "Tell me", "position": { "x": 1200, "y": 0 },
      "params": { "text": "Image ready for “{{ inputs.prompt }}” — workflows/imagegen/{{ nodes.keep.output }}" } }
  ],
  "edges": [
    { "from": "start", "port": "out", "to": "queue" },
    { "from": "queue", "port": "out", "to": "extract_id" },
    { "from": "extract_id", "port": "out", "to": "poll" },
    { "from": "poll", "port": "each", "to": "check" },
    { "from": "poll", "port": "done", "to": "keep" },
    { "from": "keep", "port": "out", "to": "tell" }
  ],
  "limits": { "wallClockMinutes": 15 }
}
```

What the example exercises: `queue` is a POST with a template in its body, so
it is dynamic and asks at run time — the owner sees the exact body once per
run. Its output is untrusted; `extract_id` reads it and is therefore untrusted
too, and the `until` phrase is allowed to test it because the result is a
boolean. `keep` is a static shell script that references nothing, so it is
classified once at save (`Copy-Item` inside the workspace is tier 2, no
cartouche) and no untrusted value ever reaches it. The ComfyUI output folder
path is the second line the owner edits for their machine.

---

## 13. Assumptions and follow-ups

Assumptions made without asking, stated so they can be corrected:

- Templates reference nodes by **id**, which the UI derives from the label.
  Section 2 of the conversation said "by label"; ids are unambiguous when a
  label has spaces, and the UI shows labels everywhere.
- The operator token is acceptable as a loopback-only, workflow-only credential
  in the owner-ACL state directory. It adds no trust the SQLite file does not
  already carry.
- `script` output over trusted inputs is trusted. The code runs with no
  network in a container and was saved by the owner.

Follow-ups, filed in `docs/tasks.md` when this ships:

- Threading a prompt node's approval back into the run (resume the Claude
  session inside the walk).
- "Run to this node" on the canvas.
- Endpoint URL templates, so `GET /history/{{ id }}` is one node.
- Binding `repeat` bounds to inputs.
- Concurrent branches.
- Overlay and open-links node kinds, when those features exist.
- Workflow version history, reusing `custom_job_versions`' shape.
