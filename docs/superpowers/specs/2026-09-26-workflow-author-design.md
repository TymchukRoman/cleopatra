# Workflow author — make and change a workflow from a prompt

Status: approved in brainstorming, 2026-09-26. Folds into a decision (D-151)
when built, as the D-149 spec did.

## Asked for

1. "Create a workflow that will: check music charts → give a top 10 songs of
   the day" — a prompt in, a whole workflow out.
2. A button on a workflow's page that opens a text box: "this workflow runs
   too often, update it to run once a week" → the workflow is changed to match.

Settled while designing:

- **End to end.** The first version includes what the music-charts request
  needs to actually run today without Docker: proposed endpoints and list
  formatting (below).
- **Assume and say so.** When a prompt leaves something open (which country's
  chart, what time, which channel), the author picks a sensible default and
  lists it on the draft. It does not ask questions first.
- **A dedicated author, not the chat.** Chat's `create_workflow` stays; the
  screen gets its own path that has no tools and never saves by itself.

## What was measured before designing

On the only engine signed in (local `qwen3:14b`; Claude is signed out):

| Probe | Prompt size | Time | Result |
|---|---|---|---|
| Create, full JSON schema in the prompt | 12,859 tokens | 171 s | Invalid: hyphenated ids; invented endpoint `music-charts`, path `/top10`, field `songs` |
| Change release-watch to weekly, rules only | 2,001 tokens | 42 s | Valid; schedule `0 9 * * *` → `0 9 * * 1`; nothing else touched |

A real no-key chart source exists:
`https://rss.marketingtools.apple.com/api/v2/us/music/most-played/10/songs.json`
(`feed.results[].name`, `.artistName`).

So: changing works now; creating needs a short brief instead of the schema, a
check-and-fix loop, deterministic repair of trivial mistakes, a way to name a
data source that exists, and a way to turn a JSON list into lines.

## Design

### 1. The author (`workflows/author.ts`)

`WorkflowAuthor.draft({ prompt, current?, signal, onStep })` returns a
`DraftResult`:

```ts
interface DraftResult {
  ok: boolean;                 // passes the same check a save runs
  workflow: unknown;           // the draft, normalised; valid when ok
  problems: Problem[];         // what still fails when !ok
  assumptions: string[];       // what the author decided that the prompt did not say
  endpoints: ProposedEndpoint[]; // GET endpoints to register on save
  changes: string[];           // a change: what differs from `current`, in words
  rounds: number;              // model calls made, 1–3
  engine: string;              // 'claude' | 'local'
}
interface ProposedEndpoint { name: string; url: string; description: string }
```

Steps: build the brief → ask the model → take the first JSON object from the
answer → normalise → check → if there are problems and fewer than three
rounds have run, send the problems back with the draft and ask for the whole
corrected workflow.

The model answers `{ "workflow": {…}, "assumptions": [...], "endpoints": [...] }`.

- **Create:** a name that is already taken gets `-2`, `-3`… appended.
- **Change:** the name is forced to the current one; `changes` comes from
  comparing the two (never from the model).

### 2. The brief (`workflows/author-brief.ts`)

Replaces the 48 KB schema with a catalogue of about 2–3k tokens: one entry per
node kind with its params and defaults (a test fails if a kind is missing),
the `WORKFLOW_RULES`, one small example, the output contract, and what exists:
the owner's endpoints (name, method, address, what it returns), tools (name,
inputs) and workflows (name, what it does, inputs). A change also carries the
current workflow as JSON and "change only what the owner asked for".

### 3. Normalisation (`workflows/author-normalize.ts`, pure)

- Node ids to `^[a-z][a-z0-9_]{0,39}$` (`fetch-charts` → `fetch_charts`), kept
  unique, and every reference rewritten: edges, `from`, conditions,
  `collect`, and `{{ nodes.<id>.… }}` in every template.
- The workflow name to `^[a-z][a-z0-9-]{1,39}$`.
- A missing label comes from the id; an http `path` loses a leading `/`.
- Missing or piled-up positions are laid out left to right by depth.

### 4. Proposed endpoints

- GET only, a valid name and an http(s) address; anything else is dropped and
  reported to the model as a problem.
- During the check, proposed names count as registered.
- One with the same name and address as a registered endpoint is dropped
  quietly; the same name with another address is a problem.
- The draft lists them with a "Try the address" check. **They are registered
  only when the owner presses Save**, through the existing `POST /api/endpoints`
  session route, before the workflow is saved.

### 5. List formatting on extract

The `extract` node gains an optional `each` (with `json` only):

```json
{ "from": "fetch", "json": "feed.results", "each": "{#}. {name} — {artistName}" }
```

- The value at the path must be a list; otherwise the step fails with a
  sentence.
- Each item renders the pattern: `{#}` is its 1-based position, `{.}` the item
  as text, `{a.b}` a field (same path rules as `json`); a missing field is empty.
- At most 50 items; lines joined by newlines.
- Nothing runs; the output is as trusted as its source, like every extract.

The editor's extract panel gets an "Each item as" field.

### 6. Drafts and routes (`workflows/drafts.ts`)

Drafting takes a minute or three on the local model, so it runs in the
background:

- `POST /api/workflow-drafts` `{ prompt, name?, spec? }` → `202 { draft }`.
  With `name` it is a change of that workflow; `spec` is the editor's current
  draft (falls back to the stored one).
- `GET /api/workflow-drafts/:id` → `{ draft }` with `status`
  (`working | ready | failed | stopped`), `steps`, and the result when ready.
- `DELETE /api/workflow-drafts/:id` stops it.
- One at a time: a second draft while one is working is a 409 with a sentence.
- Kept in memory, twenty at most, thirty minutes each.
- An activity card, "Drafting a workflow", narrates the steps.
- **Session routes only.** Not the operator token (its prefixes are
  `/api/workflows` and `/api/workflow-runs`), not the run token.
- A prompt is at most 2,000 characters.

### 7. Which model

- Claude signed in and the engine not set to local: one `agent.turn` with the
  **`router` profile** (no tools, reads nothing untrusted), in the background.
- Otherwise the local model through `LocalModel.complete`, which gains
  `timeoutMs` and `json` options: five minutes a round, 8,000 tokens.
- Neither ready: the draft fails with "No model is ready to draft with: sign
  Claude in (`claude auth login`) or start ollama."

### 8. Screens

- **Workflows list:** a "Describe a workflow" button opens a dialog: a text
  box, "Draft it", then the steps with the time so far and Stop. When ready it
  opens `#workflows/new?draft=<id>`.
- **Opening a draft:** the editor loads it unsaved and the side panel shows
  "Drafted by Cleo": what it assumed, the endpoints it proposes (each with Try),
  and what still fails when it could not fix everything. Save registers the
  proposed endpoints, then saves the workflow.
- **Workflow page:** a "Change with AI" button opens a text box under the
  canvas. On Submit the page drafts against the editor's current draft; when
  ready the result replaces the draft as **one undo step**, and a "What
  changed" list appears. Nothing is saved until Save.

### 9. Safety

- The model gets the owner's words and the owner's own lists and workflows,
  never a run's output or anything fetched. It has no tools on either engine.
  D-02 and invariant 3 are untouched.
- A draft is never saved or run by itself; a save goes through the one door
  (`book.save`), so a dangerous step still asks for approval as it does today.
- Endpoints are read-only (GET) and registered only by the owner's Save.
- Budgets are time and rounds, never money (D-08).

### 10. When it goes wrong

| Case | What the owner sees |
|---|---|
| No model ready | The sentence in §7, at once |
| Answer has no JSON | Counts as a round; asked again |
| Still invalid after three rounds | The draft opens anyway, its problems marked on the canvas and listed in the panel |
| Stopped, or the page closed | Nothing changes; the card says stopped |
| Another draft running | "Cleo is already drafting one. Wait for it, or stop it." |

## Not in this version

A chat tool that changes a workflow through the author; `cleo workflow draft`
from a terminal; asking questions before drafting. Each is a ledger row.

## Tests

- Author, with a scripted fake model: create; ids repaired and references
  rewritten; problems fed back and fixed in round two; still failing after
  three rounds; a change keeps its name and lists what changed; proposed
  endpoints counted as present, bad ones refused; no JSON; stopping.
- Brief: every node kind present; lists what exists; under 16,000 characters.
- Normalisation and the change list, as pure functions.
- `each`: schema, the extract itself, the list limit, a value that is not a list.
- Routes: create, poll, stop, one at a time, 404, refused with the operator token.
- Browser: "Describe a workflow" opens a draft with its assumptions; "Change
  with AI" changes the schedule, lists the change, and saves. The preview
  gateway uses a canned model.
- Live: the music-charts prompt on qwen3, saved, run, the ten songs delivered.

## Build order

1. `each` on extract (shared, engine, panel field).
2. Normalisation and the change list.
3. The brief.
4. The author, against a fake model.
5. `LocalModel` options and the model choice.
6. Drafts, routes, the activity card, gateway wiring.
7. Describe a workflow, and opening a draft.
8. Change with AI.
9. Browser tests, the live run, D-151, the ledger, the skill.
