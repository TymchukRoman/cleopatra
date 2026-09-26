---
name: cleo-workflows
description: >-
  Author, validate and save a Cleopatra workflow from a terminal — a graph of
  typed nodes that runs on this PC. Use when asked to "make a workflow",
  "automate X on my PC with cleo", or to run one with arguments. Do NOT use
  for repository work or for prompts; a workflow is a program, not a chat.
---

# Cleopatra workflows from a terminal

The gateway must be running (`cleo start --detach`). Everything below talks
to it through `cleo workflow`, which uses the operator token in the state
directory — loopback only, workflow routes only.

## Author

1. `cleo workflow schema` prints the JSON schema. Read it once.
2. Write `<name>.json`: `name`, `description`, `inputs`, `nodes`, `edges`.
   - Exactly one `start` node; every other node reachable from it by edges.
   - Ports: `out`; `if` has `true`/`false`; `repeat` has `each` (the body,
     once per pass) and `done`.
   - Templates are references only: `{{ inputs.x }}`, `{{ nodes.<id>.output }}`,
     `{{ nodes.<repeat>.outputs }}`, `{{ now }}` (UTC instant), `{{ today }}` and `{{ time }}`
     (local date and time, for messages). No functions.
3. `cleo workflow validate <name>.json` — fix every problem it names. It says
   everything a save would: a missing endpoint, tool or called workflow too.
4. `cleo workflow put <name>.json` — saves. It lists the steps that need the
   owner's approval; tell them, and do not claim it can run until they decide.

## The rules the validator enforces

- **Trust.** `http` nodes and `prompt` nodes with `web`/`sandbox` produce
  untrusted output; a `script` or `tool` reading one does too. A `shell` node
  or a `host` prompt may never reference an untrusted value. This is
  invariant 1 of the product and the save is refused.
- **Approval.** A dangerous script whose text is fixed is approved once when
  saved. A script with a template in it is approved at run time and the run
  waits. A node inside a `repeat` cannot wait — keep its text static.
- **Schedule.** On the start node: `"trigger": {"kind":"schedule","expression":"0 9 * * 1"}`.
  Every required input then needs a default.

## What else a node can do

- **Read one value** with an `extract` node: `{"from":"<id>","json":"items[0].name"}`
  or `{"from":"<id>","regex":"Battery: ([0-9]+)%","group":1}`. Nothing runs;
  it is as trusted as the node it reads. A list becomes lines with `each`:
  `{"from":"<id>","json":"feed.results","each":"{#}. {name} — {artistName}"}`.
- **Templates are exact.** `{{ nodes.fetch-charts.output }}` is not a reference
  (ids are lower_snake) and the check says so.
- **Try again**: `shell`, `script`, `tool`, `prompt` and `http` take
  `"retries"` (0-5) and `"retryDelaySeconds"`.
- **Build an address**: an `http` node takes `"path"` after the endpoint
  address and `"query"` values; both may use templates.
- **Bound a repeat by an input**: `"forSeconds": "{{ inputs.minutes }}"` with a
  `number` input called `minutes`.
- **Overlap independent branches**: `"limits": {"concurrency": 3}`; one at a
  time is the default.
- **Keep an overlay up to date**: an `overlay` node,
  `{"overlay":"PC temperature","overlayKind":"metrics","text":"CPU: {{ nodes.read.number }} °C"}`.
  The panel over the owner's windows is made the first time and kept; `"mode":"append"`
  adds lines instead of replacing them (a metric row with the same label is updated).
- **Say what it hands back**: a top-level `"result": "{{ nodes.read.output }}"`.
  A workflow that calls it, a scheduled delivery and `cleo run` get that.
  Without one it is the last node that said something (never an `if`), which
  in a workflow that branches is not always the one you mean.
- **Reuse a workflow**: a `workflow` node, `{"workflow":"<name>","args":{…}}`.
  Its result is the node output, as trusted as what it can return; outside
  content may not be passed into an input it runs on this PC. At most three
  deep, no loops.

## Or let Cleo draft it

On the Workflows screen, "Describe a workflow" drafts one from a sentence, and
a workflow's page has "Change with AI". Neither saves: the draft opens in the
editor with what it assumed and the endpoints it proposes, for the owner to
save (D-151).

## Run

`cleo run <name> --input value …` streams nodes as they settle, then prints what
it handed back; a `file` input takes a path. `--json` prints only the run, as
JSON. Exit 0 done, 3 failed or blocked, 4 waiting for approval with `--no-wait`.
`cleo workflow runs <name>` lists what it did before.
