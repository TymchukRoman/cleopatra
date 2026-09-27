---
name: cleopatra-finalize
description: >-
  Finish a change that already works — the pass between "it does the thing" and
  "it can be merged". Use when asked to "finalize", "clean this up", "polish
  it", "get it ready to ship", "productionize", or after a feature or fix is
  functionally complete. Covers reuse and decomposition, comment truth, the
  security boundary, cost, tests that fail without the fix, and pruning the
  decisions, ledger and build record the change touched. Do NOT load to build
  the feature in the first place, to review someone else's diff, or to hunt for
  new work — that is `cleopatra-task-scan`.
---

# Cleopatra — finalize

The change works. This pass makes it small, safe, and cheap to own — without
changing what the owner sees.

Read `CHECKS.md` in this skill directory for the commands. This file is the
method and the judgement.

## The one rule

**Finalization does not change behaviour.** Every step below is a
transformation the owner cannot observe. The moment a step would alter what
appears on a screen, what a route returns, or what a run is allowed to do, it
stops being finalization and becomes a task — write it into `docs/tasks.md`,
tell the owner, and leave the code alone.

Two corollaries:

- **The suite must be green before you start**, not only at the end. A refactor
  on top of a failing test cannot be told apart from a refactor that broke it.
- **A bug you find here is a finding, not a fix.** Report it, file it as a row.
  Folding an unrelated fix into a finalize diff is how a cleanup becomes
  unreviewable.

## Establish the diff first

Everything below applies to **the change and what it touched**, not the
repository. `git status` and `git diff --stat` are the scope. A finalize pass
that wanders into unrelated files is a different, worse change.

## Order, and why it is not the order you were asked in

| # | Pass | Why here |
| --- | --- | --- |
| 1 | **Reuse and decomposition** | It deletes code. Nothing below is worth doing to code about to disappear. |
| 2 | **The boundary** | On what survives, before tests pin the shape in place. |
| 3 | **Cost** | Structure is settled, so a measurement means something. |
| 4 | **Comments** | After the code is final, because most of this pass is checking a sentence against the line beside it. |
| 5 | **Tests** | Written against the final shape, so they are not rewritten twice. |
| 6 | **Documents** | Last, because only now is it true. |
| 7 | **Verify** | Once, whole. Not after every fix. |

---

## 1. Reuse and decomposition

**Search before you keep.** The expensive error here is not bad code, it is a
*second* implementation of something that exists. `CHECKS.md` §1 has the
inventory commands; run them against every new file in the diff.

The precedent is in the build record twice over. `weighTopics` and
`suppressedTopics` were written, tested, and imported by nothing. The grader was
built, wired to nothing, and eventually cut. Both would have been settled by
`grep -rn "<name>" packages --include=*.ts | grep -v test`.

**Then shrink what remains:**

- **A helper with one call site is a cost with no benefit yet.** Inline it and
  wait for the second caller.
- **One concern per file.** `gateway.ts` is the standing counter-example, not
  the model: it is long because routes accumulate, and a new subsystem belongs
  in its own module under `packages/gateway/src/<area>/` with the route as a
  thin caller.
- **Shared types go in `packages/shared`** only when the gateway *and* the UI
  both need them. A type used by one is not shared, it is misplaced.
- **The UI has house components.** `Loading`, `Empty`, `Failed`, `useResource`,
  `relative` in `views/shared.tsx`; `PinButton`; `Cartouche`. A view that
  hand-rolls a spinner or an empty state is a view that will drift from the
  other eleven.
- **CSS uses the design tokens.** A literal `#hex`, `px` or `rem` in
  `shell.css` is the finding — the tokens are in
  `packages/ui/src/design/tokens/`, and `CHECKS.md` §1 will also catch a
  `var(--token)` that no file defines.

**The measure of this pass is lines removed.** If the diff grew, say so and say
why.

## 2. The boundary

This is where finalize differs most from the same pass in an ordinary web app.
Cleopatra's security model is not a list of hardening tips; it is thirteen
invariants in `CLAUDE.md`, and a diff either respects them or has quietly
undone one. Review the diff against `CHECKS.md` §2, in this order:

- **Did a route join the run-token set?** `RUN_TOKEN_ROUTES` is two entries
  long. Anything in it is reachable by a spawned MCP subprocess, therefore by a
  sandboxed run. `/api/service/*` in that set would be a sandbox escape wearing
  the clothes of a convenience; `/api/skills` in it would let a run rewrite the
  instructions of every run after it (D-01, D-02, D-72). Adding to that set is
  a decision, not a refactor.
- **Did a tool reach a profile that reads untrusted content?** `PROFILES` in
  `mcp/tools.ts` is the D-02 boundary written down. A tool that can act on the
  host, create a schedule, or reach a credential must not appear in
  `web-research` or `code-work`. The test to apply is not "is this tool
  dangerous" but "would a hostile page want it".
- **Did anything gain a free-text field crossing out of the sandbox?**
  `defineExtract` throws at import on an unbounded string, which catches the
  crude version. It does not catch `summary: z.string().max(2000)` — that
  passes, and it is a prose channel wearing a schema. Every field crossing the
  boundary is typed, bounded, and *not a sentence*.
- **Can a secret reach a prompt or a log?** `redact` is configured at logger
  construction and there is no path around it, so the failure mode is a
  credential interpolated into a string *before* it is logged, or into a
  prompt. Grep the diff for both.
- **Does a new capability throw when its secret is absent?** D-36: absence is a
  `CapabilityState`, never an exception. A fresh clone with no credentials must
  reach a working UI.
- **Does a tier-3 action still show the exact payload?** No summary, no Edit,
  no bulk approve (D-11).

Client-side gating is not gating. A hidden button is a courtesy; the gateway
decides.

## 3. Cost

**Measure first, and keep the number.** "Feels faster" is not a finding, and an
optimization without a before and after is indistinguishable from a random
change.

**The database.** SQLite, single writer, one process. The costs that matter:

- **A read with no bound.** `SELECT *` with no `LIMIT` on a table that grows —
  activities, audit, journal, messages, watch checks — is a query that is fine
  for a month. Every list reader takes a limit; `CHECKS.md` §3 finds the ones
  that do not.
- **A query inside a loop.** One statement joining is right; N statements in a
  `for` is the shape to look for, especially in a new reader written against a
  table that already has a join available.
- **A migration out of order.** The runner filters by `user_version` and then
  iterates **in array order**, so a migration numbered 28 placed before 27
  leaves `user_version` at 27 and re-runs 28 on the next boot —
  `SqliteError: table already exists`, on a database that was fine yesterday.
  `CHECKS.md` §3 asserts sortedness; it costs one command and this repo has
  already paid for it once.
- **A migration that is not idempotent**, or that assumes a column it adds in
  the same statement.

**The runner.** Budgets are turns, tokens and wall-clock, never dollars (D-08).
A new run path inherits them only if it goes through the wrapper — a spawn that
bypasses it has no ceiling. `total_cost_usd` is recorded and displayed and
**never gated on**; it is imputed, and on a local run it is fiction.

**The UI.** React 19 with the plain plugin and no compiler. Memoization is
manual and getting it wrong is the common case: `React.memo` defeated by an
inline object or arrow prop, a `useMemo` cheaper to recompute than to compare,
an extra dependency that re-runs it for nothing. Profile before you memoize.
Bundle size is printed by `npm run build`; if it moved, say by how much.

**Know what actually refetches before calling something a cost.** `useResource`
fetches **once** per mount and reloads only when asked; live updates arrive over
a single `EventSource` on `/api/activities/stream`; the `setInterval`s in
`Shell.tsx` and `Running.tsx` tick a *clock* for relative times and fetch
nothing. Only `EngineSwitch` (60s) polls.
So a new `useResource` is one query per mount, not a query per second — and the
finding to look for is the opposite one: a `setInterval` added around a fetch.

## 4. Comments

**This is the pass that is inverted from most repositories, and it is
deliberate.** This tree comments densely — long headers explaining why a
mechanism exists, what failed before it, and which decision governs it. That is
the house style and finalize does **not** strip it. The decisions, the build
record and these headers are one system; deleting the third breaks it.

What finalize does here is check that they are **true**.

**A wrong comment is worse than no comment**, and this repo has the scar: the
quota governor advertised a 30% reserve that appeared in the interface, the
constructor and the string, and in no comparison anywhere. It said so for
months (D-09). A sentence describing a mechanism that does not exist sends the
next reader to look for it.

So, for every comment the diff adds or moves:

- **Does the code beside it still do what it says?** The commonest failure is a
  header written for the first version of a function and left over the third.
- **Does it cite a decision that exists, and the right one?** `CHECKS.md` §4
  cross-references every `D-nn` in the tree against
  `docs/cleopatra-decisions.md`.
- **Does it name a field, route or flag that still exists?** A header
  describing `checkedAt` after `checkedAt` was removed is a map to nothing.
- **Is it about *why*, not *what*?** `// set the title` earns nothing. "Cleared
  before the run rather than after, so a run that dies halfway cannot replay
  it" earns its line.

**Delete outright:** commented-out code, and a changelog in the source. Git has
both. Note that the ordinary "was X, now Y" grep is nearly all false positives
here, because that phrasing is how the real headers explain themselves —
`CHECKS.md` §4 says what the noise looks like.

**Prefer making a comment unnecessary** where it is cheap: a named constant
(`LONG_RUN_MS`, `CATCH_UP_SKIP`, `NAMED_DAY`) or a test name says it without
prose, and a test name runs.

## 5. Tests

**High-impact, not high-coverage.** Write a test when the code is one of these:

- Pure logic with branches — schedules, windows, parsers, arithmetic on dates
  and counts.
- Anything deciding what a profile may do, what crosses the boundary, or what a
  run may reach.
- A store migration's effect.
- **A bug you just fixed.**

**A regression test must fail against the unfixed code.** This is the one that
bites, and it has bitten here: a test for `settledAt` passed because two rows
were created in the same millisecond and the sort was stable — it was testing
the clock, not the fix. Verify by reverting the fix and watching it go red
(`CHECKS.md` §5). If it stays green, it is testing something else, and the
honest move is to say so in the test name.

**Inject the clock.** A test that reads the wall clock passes today and rots
tomorrow. Every date-dependent test here fixes `now` explicitly, and the ones
that did not are the ones that had to be rewritten.

**Use the fixtures.** `tests/fixtures/stream-json/` is real captured CLI output.
Tests read it instead of spending quota — and it answers questions about the
engine that guessing cannot: whether `--resume` branches a session was settled
by one `grep` over two captures (D-72).

**A guard that asserts an exact list is doing its job when it fails.**
`skills-subagents.test.ts` pins the method names on `SkillLibrary` so any
addition stops and demands a written reason. Do not relax such a test to make
it pass — add the reason.

Do not test what the typechecker guarantees, or a third-party library, or "it
renders".

## 6. Documents

**Documents describe the state, not the transition.** Most staleness is a
sentence written about a change and never re-read as a description.

Which file owns what — `CHECKS.md` §6 has the commands:

| File | Update when |
| --- | --- |
| `docs/cleopatra-decisions.md` | A decision changed, or the change made one. **Wins on any conflict.** New entries are `D-nn`, with the reasoning and the costs. |
| `docs/tasks.md` | Always, if the change closes a row. `done` cites the decision or the file; `cancelled`/`rejected` carry the reason. |
| `docs/build-record.md` | Something shipped, something is still open, or the change taught a lesson worth the next person's time. |
| `CLAUDE.md` | An invariant, a command, an engine fact, or the install path changed. |
| `docs/cleopatra-feature-blueprint.md` | The feature surface changed. |
| `docs/cleopatra-security-concerns.md` | The threat model or a constraint changed. |
| `docs/spike-findings.md` | Only for measurements. Facts, not intentions. |

**The ledger is updated by the change that does the work**, not afterwards from
memory. This has gone wrong twice: rows marked `done` in bulk from recollection
when the work had not been built, both reverted. A row is marked by the diff
that earns it.

**Never delete:** a `rejected` row and its reason, what remains of an
incomplete item, or a decision entry. Those exist to stop the next round
rebuilding something already declined, and `docs/tasks.md` is read before any
new scan.

**A decision can describe a mechanism that does not exist, exactly as code
can.** If the change makes a decision's text untrue, amend the decision — do
not silently diverge from it. That rule is in `CLAUDE.md` and it is the one
most often skipped.

**Documents must not outrun the code.** Before documenting a capability, open
the file that provides it. `cleo doctor` is the executable version of this
check for the parts it covers, and it must be re-run after any CLI upgrade.

## 7. Verify, once

```bash
npm run typecheck && npm run build && npm test
```

**Do not run the gate after every fix.** Batch it: one verification per
package, or per ~200 mechanical changes. A per-fix loop turns a twenty-minute
pass into an afternoon and finds the same thing each time.

`npm test` includes the Playwright suites — `axe`, `spacing`, `accessibility` —
so a UI change is checked for contrast, focus order and rhythm without a
separate command. They are slow; that is what batching is for.

Then verify the behaviour is genuinely unchanged. **A green suite proves the
tests still pass, not that the screen still works.** Start her and click the
thing you refactored:

```bash
npm run cleo -- start        # http://127.0.0.1:8787
```

## What else this pass owns

Small, easy to skip, and each has shipped broken here before:

- **The four states.** Anything new that fetches needs loading, empty, error
  and — where a credential is involved — unconfigured. The failure mode is an
  error rendering as an empty state, so the owner reads "nothing yet" when the
  request failed.
- **Degradation, not exceptions.** A capability with no credential reports
  `unconfigured` and the product keeps working (D-36, D-37). Test the absent
  case, not only the configured one.
- **A mechanism is not finished until something calls it and a surface shows
  it.** The single most repeated lesson in the build record: `restartPending`,
  `setupHref`, `checkedAt`, the digest weighting, the grader. `CHECKS.md` §1
  has the probe — a new module with no importer, a server field with no reader.
- **Dead code from your own change.** The thing you replaced: is anything still
  importing it?
- **Keyboard reach** for anything clickable.
- **`windowsHide` on any new `spawn`.** Nine of ten spawn sites had it; the
  tenth ran on every chat and put a console window on the owner's screen
  (D-54). Native `child_process` only — no GUI automation dependency ever
  enters this tree (D-26).

## Definition of done

- [ ] Diff scoped; nothing unrelated touched
- [ ] Nothing new that a module already provides; lines removed reported
- [ ] No route added to `RUN_TOKEN_ROUTES`; no host tool added to an untrusted profile
- [ ] Every field crossing the sandbox is typed, bounded and not a sentence
- [ ] No secret reachable from a prompt or a log; no capability throws when unset
- [ ] Migrations sorted, idempotent; every new read bounded
- [ ] Every comment kept is true, and every `D-nn` it cites exists
- [ ] Every fixed bug has a test that fails without the fix; clocks injected
- [ ] Decision written or amended; `docs/tasks.md` rows closed by this change
- [ ] `npm run typecheck && npm run build && npm test` green
- [ ] The owner is told what you did **not** do, and what still needs their call

## Over-application

Finalizing too hard makes the change worse. Do not:

- **Strip the explanatory comments.** They are the house style, they are half
  the documentation, and removing them is the most damaging thing this pass
  could do here.
- Rename for taste, or reformat files the diff did not otherwise touch.
- Extract an abstraction with one call site.
- Add `useMemo`/`memo` without a profile.
- Add tests for trivia to raise a number.
- Relax an exact-list guard so it stops failing.
- Flatten a decision into blandness — the specifics and the costs are the value.
- Fold in an unrelated fix because you were already in the file.
