---
name: cleopatra-task-scan
description: >-
  Use when asked to "generate a todo list", "find what to work on next", "review
  the repo and propose tasks", "what should we build", or to refresh a backlog
  for Cleopatra. Also use before starting a work session with no agreed goal.
  Do NOT load for executing a task that already exists, for reviewing a diff, or
  for planning the implementation of one agreed feature.
---

# Cleopatra — task scan

Produce a backlog whose every entry is a thing the owner would notice, and whose
every claim was verified in the code before it was written down.

Read `PROBES.md` in this skill directory for the concrete commands. This file is
the method and the judgement.

## The output

**Report in the conversation. Write no backlog file.** This repo deleted its
`ideas.md` wishlist on purpose, and says a plan that has been carried out is a
worse description of the system than the system. A file of unbuilt intentions
rots the same way. Group findings as **confirmed defects**, **gaps**, and
**needs a decision**, and say plainly which are blocked.

Each entry carries:

- **A subject naming the defect or the change**, not the area. "The digest
  archive lists mornings nobody can open" — not "improve Mornings".
- **Evidence with `file:line`.** The reader must be able to confirm it without
  redoing the search.
- **Why it matters to the owner**, in one sentence.

Default to 15 entries unless a count is given. Prefer cutting a weak one to
padding the list — an unverified entry costs more than a missing one, because
someone will act on it.

## Step 1 — the documents are a gate, not background

This repo keeps its own worklog, in halves. Read them before proposing anything.

| Source | What it forecloses |
| --- | --- |
| `docs/cleopatra-decisions.md` — "What was deliberately **not** built, and why" (end of D-49) | The rejected list. Credentialed HTTP endpoints, deleting a built-in job, a Library document viewer, generated tools in `host-work`. Each has a reason. Re-proposing one without new information wastes a round. |
| `docs/build-record.md` — "Still open" | Already known, and waiting on an account, a file, or elapsed time — not on someone deciding to do it. Proposing these reads as noise. |
| `docs/build-record.md` — "What the building taught" | The bugs this repo has already paid for. A task recreating one of these shapes is the highest-value kind; a task that *is* one of them, already fixed, is the most embarrassing. |
| `CLAUDE.md` — Invariants | Thirteen binding rules. A task that violates one is not a task. See Step 2. |
| `docs/cleopatra-feature-blueprint.md` | What the product claims to be. A source of claims to check, never of facts. |

Then grep the whole `docs/` tree for the feature's noun before writing it up:

```bash
grep -rni "<noun>" docs/          # e.g. calendar, watch, transcription, digest
```

A hit inside a **[settled]** or **[superseded]** decision means the question has
been answered. Read it before writing, whatever the code shows.

## Step 2 — the invariants are a filter, not advice

Four of the thirteen kill task ideas outright, and all four look helpful:

- **No profile both reads untrusted content and executes on the host (D-02).**
  "Let `web-research` write its result to the workspace" is not a task.
- **All capability goes through the gateway MCP server (D-31).** "Give the
  runner `Bash` for this one case" is not a task.
- **Untrusted content leaves the sandbox only as a typed extract.** "Return a
  short summary of the page" is a smuggling channel, not a feature.
- **Cleopatra starts with zero credentials (D-36, D-37).** "Throw when the token
  is missing" is not a task; absence is a `CapabilityState`.

If a good idea requires breaking one, the task is *amending that decision*. It
goes under **needs a decision**, with the invariant named.

## Step 3 — hunt at the seams

The best findings are not inside a layer. They are where two layers disagree and
neither is wrong alone. Every shape below has produced a real bug here, and each
is recorded in `build-record.md`.

**A capability with no profile.** A tool defined in `mcp/register.ts` and absent
from every `tools` list in `mcp/tools.ts` is unreachable. This is what the D-49
audit found. The probe is now a regression guard — a hit means it recurred.

**A mechanism wired and pointed at the wrong place.** `chooseProfile` tested for
a URL first, so every "watch this page" went to `web-research`, the one profile
with no `watch_for`. It had passing tests. Look for a routing rule whose *first*
condition is the one most requests happen to satisfy.

**Something computed and rendered nowhere.** `bind.restartPending` was computed
on every health check and shown to nobody, so Tailscale stayed off. This has now
happened twice. Any field on a health or capability object is a candidate.

**A message describing a mechanism that does not exist.** The quota governor said
it was "keeping 30% in reserve" for months; there was no reserve. Check the
sentence against the comparison, not against the field.

**Something asking its own process for history it cannot have.** `healthOf` read
`Cron.previousRun()`, which is null for a cron built at boot — so every job read
healthy for one interval after each restart. Anything deriving "has this
happened" from in-process state is suspect across a restart.

**An image, agent or profile that has never been run.** `cleo-browser` had all
three and had never started: Chromium cannot run without a writable `/tmp`. A
declared thing is not an exercised thing.

**A spawn that assumes a console.** Nine spawn sites set `windowsHide`; the tenth
ran on every chat and put a window on the desktop once she started detached.
Enumerate the callers of any agreed pattern and look for the one that was missed.

## Step 4 — verify before writing

Grep locates; it does not confirm. Three failure modes, by name:

- **Proxy metrics.** A count of files, routes or violations is not a defect.
  Open the file and decide whether the behaviour is wrong.
- **Your own filter lying to you.** The Store probe in `PROBES.md` first searched
  only `src/` and reported five dead methods; all five are exercised by tests.
  When a result reads "nothing calls this", confirm a second way before
  believing it.
- **Zero results read as a missing feature.** The dangerous one. Before writing
  "X does not exist", find where X *would* live and read it — the module, the
  profile table, the screen the owner would open. `ls packages/gateway/src/`
  costs one call.

The asymmetry: a false "this is broken" is corrected the moment you open the
file. A false "this is missing" survives all the way to someone building it
twice.

## Step 5 — apply the relevance test

**The three nouns are the test (D-49): automate, monitor, reach.** A task that is
none of them needs a reason. Repo and project work is built, works, and is
explicitly not the point — propose it only when something there is broken.

**A task must change what the owner experiences.** A bug fix, an unreachable
control, a failure that reports as silence, a capability with no surface.

**Excluded outright:** test coverage as its own goal, refactors justified only by
cleanliness, CI tooling, and anything whose whole benefit is tidier code. If a
cleanup has a user-visible consequence, lead with the consequence.

**Under "needs a decision" when the task would:** amend or contradict a settled
decision, add a schema migration, change what a profile may do, spend quota
unattended, or reach the network in a new way. Name the decision and state the
open question. Where the choice is genuinely the owner's, give both options and
their cost rather than picking one.

## Step 6 — close the loop

The record is maintained by the change that does the work. When a task from this
scan ships, the decision it touched is updated, and `build-record.md` gets the
lesson if it cost one. When a task is dropped, it goes in the decisions doc's
"deliberately not built" list **with the reason** — that list is the next scan's
Step 1, and a scan that never feeds it degrades the one after.
