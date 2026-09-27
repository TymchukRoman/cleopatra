---
name: cleopatra-task-scan
description: >-
  Use when asked to "generate a todo list", "find what to work on next", "what
  should we build", "review the repo and propose tasks", or to refresh a backlog
  for Cleopatra. Produces bugs, gaps and new features — not only defects.
  Do NOT load for executing a task that already exists, for reviewing a diff, or
  for planning the implementation of one agreed feature.
---

# Cleopatra — task scan

Produce a backlog of work worth doing — **bugs, gaps, and features** — whose
every entry is a thing the owner would notice, and whose every claim was
verified in the code before it was written down.

Read `PROBES.md` in this skill directory for the concrete commands. This file is
the method and the judgement.

## Two engines, not one

A scan that only hunts defects goes dry. Once the seams are clean it reports
"nothing found", which is true and useless — a healthy tree still has a product
that is not finished. **Both engines run every time:**

| Engine | Asks | Section |
| --- | --- | --- |
| **Defects** | What is built and wrong, or built and unreachable? | Step 3 |
| **New work** | What should exist and does not? | Step 4 |

If the defect engine returns little, that is a result to report, not a reason to
stop. Go to Step 4 and keep going.

## The output

**Write `docs/tasks.md`, and report the same table in the conversation.**

One row per task, newest scan on top. The file is a *ledger*, not a wishlist:
nothing is ever deleted from it, and every row ends in a terminal status. That
distinction is the whole reason it is allowed to exist — this repo deleted its
`ideas.md` on purpose, and a list of unbuilt intentions rots exactly the way it
did. A row marked `rejected` with a reason is the opposite: it is what stops the
next scan proposing the same thing.

| Status | Means |
| --- | --- |
| `open` | Proposed, not yet acted on. |
| `done` | Shipped. Cite the decision or the file. |
| `cancelled` | Dropped without a decision — a false positive, superseded, or no longer true. Say which. |
| `rejected` | Decided against. **Also goes in the decisions doc's "deliberately not built" list**, with the reason. |

The table's columns are fixed, and short enough to read at a glance:

```markdown
| # | Task | Kind | Status | Note |
|---|------|------|--------|------|
| 1 | A watch cannot be told to only check during the day | new | open | `watch-spec.ts` has modes, no schedule |
| 2 | `checkedAt` timed the request, not the probe | defect | done | D-59 |
| 3 | Fall back to the local model when quota is spent | new | rejected | Manual by design — decisions.md:390 |
```

`Kind` is one of `defect`, `gap`, `new`, `decision`. Keep `Task` to one line —
the subject names the defect or the change, not the area.

**Longer reasoning goes in the conversation, not the file.** The file stays a
table; the scan's prose — evidence, `file:line`, why it matters — is reported in
chat where it can be argued with. A row that needs a paragraph to justify it is
a row that has not been verified yet.

**Default to 20 entries unless a count is given.** Prefer cutting a weak one to
padding — an unverified entry costs more than a missing one, because someone
will act on it. But a short list is only honest if Step 4 actually ran.

## Step 1 — the documents are a gate, not background

This repo keeps its own worklog, in halves. Read them before proposing anything.

| Source | What it forecloses |
| --- | --- |
| **`packages/gateway/src/store/store.ts` — the migration list** | **Read this first, before anything else.** Forty-five-odd migrations, each with a paragraph saying what was missing and why it was added. It is the only place in the tree where every shipped feature wrote down what it replaced, and one `awk` reads the lot: `awk '/version: [0-9]+,/{v=$0} /^      -- /{if(v!=""){print v; v=""} print}' packages/gateway/src/store/store.ts`. A survey that skipped it once claimed nine features as missing that had all shipped (D-79). |
| **`docs/tasks.md`** | Every task ever proposed, and how each ended. Read it first: an `open` row is already filed, and a `rejected` or `cancelled` row carries the reason it was dropped. Re-proposing either wastes a round. |
| `docs/cleopatra-decisions.md` — "What was deliberately **not** built, and why" (end of D-49) | The rejected list. Each has a reason. Re-proposing one without new information wastes a round. |
| `docs/cleopatra-feature-blueprint.md` **§9 Anti-features** | Popular ideas cut on purpose: email in any form, ambient voice input, GUI automation, browser login, public exposure, multi-user. A feature idea that is one of these is not a task. |
| `docs/build-record.md` — "Still open" | Already known, waiting on an account, a file, or elapsed time — not on someone deciding to do it. |
| `docs/build-record.md` — "What the building taught" | The bugs already paid for. A task recreating one of these shapes is the highest-value kind; a task that *is* one of them, already fixed, is the most embarrassing. |
| `CLAUDE.md` — Invariants | Thirteen binding rules. A task that violates one is not a task. See Step 2. |

Then grep the whole `docs/` tree for the feature's noun before writing it up:

```bash
grep -rni "<noun>" docs/          # calendar, watch, transcription, digest, …
```

A hit inside a **[settled]** or **[superseded]** decision means the question has
been answered. Read it before writing, whatever the code shows.

## Step 2 — the invariants are a filter, not advice

Four of the thirteen kill task ideas outright, and all four look helpful:

- **No profile both reads untrusted content and executes on the host (D-02).**
- **All capability goes through the gateway MCP server (D-31).**
- **Untrusted content leaves the sandbox only as a typed extract.** "Return a
  short summary of the page" is a smuggling channel, not a feature.
- **Cleopatra starts with zero credentials (D-36, D-37).** Absence is a
  `CapabilityState`, never a throw.

If a good idea requires breaking one, the task is *amending that decision*. It
goes under **needs a decision**, with the invariant named.

## Step 3 — the defect engine: hunt at the seams

The best defects are not inside a layer. They are where two layers disagree and
neither is wrong alone. Every shape below has produced a real bug here.

**A capability with no profile.** A tool defined in `mcp/register.ts` and absent
from every `tools` list in `mcp/tools.ts` is unreachable. Regression guard now.

**A mechanism wired and pointed at the wrong place.** `chooseProfile` tested for
a URL first, so every "watch this page" went to the one profile with no
`watch_for`. Look for a routing rule whose *first* condition is the one most
requests happen to satisfy.

**Something computed and rendered nowhere.** `restartPending`, then `setupHref`,
then `checkedAt` — three instances. Any field crossing the wire is a candidate.

**A message describing a mechanism that does not exist.** The quota governor
advertised a 30% reserve that was in no comparison anywhere. Check the sentence
against the code that would implement it, not against a field of the same name.

**Something asking its own process for history it cannot have.** `healthOf` read
`Cron.previousRun()`, null for a cron built at boot. Anything deriving "has this
happened" from in-process state is suspect across a restart.

**A declared thing that has never been run.** `cleo-browser` had an image, an
agent and a profile, and had never started.

**A guard applied to some of its callers.** Nine spawn sites set `windowsHide`;
the tenth ran on every chat.

**An alarm built for one layer and not its neighbours.** Jobs and watches
watched themselves; capabilities — underneath both — watched nothing.

## Step 4 — the new-work engine: what should exist and does not

Run this every time, and hardest when Step 3 came back clean.

**Source 1 — the blueprint's own survey.** `docs/cleopatra-feature-blueprint.md`
§10 catalogues what the 2026 platform generation does well, each with an explicit
**"Lesson:"** line. These are transferable feature ideas the product wrote down
for itself and has not finished acting on: monitoring jobs with *time windows*
and a frequency floor, a "curate for tomorrow" feedback loop on the morning
delivery, push-on-completion for long tasks, "go do the legwork, come back with
options before committing".

**Source 2 — the specified sections.** §§1–8 describe the product. Read one, and
ask what it names that the code does not have. §3 (Proactivity), §5
(Capabilities) and §8 (Operations & owner UX) are the richest for daily work.

**Source 3 — the three nouns, taken seriously.** For each of *automate, monitor,
reach*, ask what an owner would obviously want next. A watch that can only run
every fifteen minutes forever is a monitor with one setting.

**Source 4 — the shape of what already exists.** A feature with one dimension
usually wants a second: watches have modes but no schedule; automations have
schedules and delivery but no way to run a *one-off*; the digest can pause
itself but cannot be tuned.

**The discipline is the same as for defects.** Before writing a feature down:

1. Check the rejected list and §9 anti-features. (The cap on automations *looks*
   unbuilt and is built — `job-book.ts:36`. The gate earns its keep here.)
2. Find where it *would* live and read it. `ls packages/gateway/src/jobs/` costs
   one call and settles most of these.
3. Cite what is there now, so the reader can see the gap rather than trust it.

## Step 5 — verify before writing

Grep locates; it does not confirm. Three failure modes, by name:

- **Proxy metrics.** A count of files, routes or violations is not a defect.
- **Your own filter lying to you.** The Store probe first searched only `src/`
  and reported five dead methods; all five are exercised by tests.
- **Zero results read as a missing feature.** The dangerous one, and the one
  Step 4 makes easy to commit. Before writing "X does not exist", find where X
  *would* live and read it.

The asymmetry: a false "this is broken" is corrected the moment you open the
file. A false "this is missing" survives all the way to someone building it
twice.

## Step 6 — apply the relevance test

**The three nouns are the test (D-49): automate, monitor, reach.** A task that is
none of them needs a reason. Repo and project work, records, memory, search and
the rest of the D-148 list were removed on purpose — never propose them back.

**A task must change what the owner experiences.** A bug fix, **a feature**, an
unreachable control, a failure that reports as silence, a capability with no
surface.

**Excluded outright:** test coverage as its own goal, refactors justified only by
cleanliness, CI tooling, and anything whose whole benefit is tidier code. If a
cleanup has a user-visible consequence, lead with the consequence.

**Under "needs a decision" when the task would:** amend or contradict a settled
decision, add a schema migration, change what a profile may do, spend quota
unattended, or reach the network in a new way. Name the decision and state the
open question. Where the choice is genuinely the owner's, give both options and
their cost rather than picking one.

## Step 7 — close the loop

**The ledger is updated by the change that does the work, not afterwards from
memory.** When a task ships, its row becomes `done` and cites the decision or
the file. When one is dropped, it becomes `cancelled` or `rejected` **with the
reason in the Note** — and a `rejected` row is also written into the decisions
doc's "deliberately not built" list, because that is the gate a future reader
consults when they have not opened this file.

A row must never be deleted, and `open` is not a terminal state. A scan that
leaves last round's rows untouched has broken its own Step 1: the next scan will
re-derive findings that were already answered, which is precisely what the three
scans before this contract existed spent their effort on.
