# Checks

Commands for the finalize passes, in the order `SKILL.md` runs them. All are
read-only unless marked. Run from the repo root, in the **Bash tool** (Git
Bash) — the primary shell here is PowerShell and the two syntaxes must not be
mixed in one call.

Each says what a hit *means*. Most produce noise, and **the finding is the
interpretation, not the output**. Where a probe currently returns nothing, that
is recorded: it is a regression guard, and a hit means something has come back.

Two pieces of local grit, both of which will otherwise waste a round:

- **`git` floods stderr with CRLF warnings** on this checkout — one line per
  file, drowning the answer. Every `git` command below ends in `2>/dev/null`.
- **`grep` calls some source files binary** and prints `Binary file … matches`
  instead of the line. Use `-a` on any `grep` whose output you intend to
  process.

---

## 0. Scope

```bash
git status --short 2>/dev/null
git diff --stat 2>/dev/null                    # unstaged
git diff --cached --stat 2>/dev/null           # staged
git diff --name-only HEAD 2>/dev/null          # everything, for the file list below
```

Keep that file list. Every section below is scoped to it.

```bash
# New files are where duplication and dead exports hide
git status --short 2>/dev/null | grep -E '^\?\?|^A '
```

---

## 1. Reuse, decomposition, and wiring

**Before keeping any new module, look for it.**

```bash
# The inventories, cheapest first
ls packages/gateway/src/                 # one directory per subsystem
ls packages/shared/src/                  # only what BOTH gateway and UI need
grep -n "^export " packages/ui/src/views/shared.tsx   # Loading, Empty, Failed, useResource, relative

# Does something like it already exist? Search by concept, not by your name for it
grep -rln "<concept>" packages/gateway/src packages/ui/src --include=*.ts --include=*.tsx
```

A hit means delete yours and import theirs. A miss proves nothing on its own —
open the directory it *would* live in before concluding it is missing. The
build record's standing example: Markdown export was proposed as missing while
it existed, tested, behind a menu.

**A mechanism nothing calls.** The most repeated defect in this tree.

```bash
# Every new source module, and how many files import it
for f in $(git status --short 2>/dev/null | grep -E '^A |^\?\? ' | awk '{print $NF}' | grep -E 'src/.*\.ts$'); do
  base=$(basename "$f" .ts)
  n=$(grep -rl "$base.js" packages --include=*.ts --include=*.tsx 2>/dev/null | grep -v "$f" | wc -l)
  echo "$n importers  $f"
done | sort -n
```

Zero importers is either debt to delete or a feature wired only halfway. One
importer that is only its own test is the same thing wearing a disguise.

```bash
# A field the server computes that no screen reads. Set the names to yours.
for f in quietUntil forkedFrom watchEveryMinutes; do
  printf "%-22s gateway:%s ui:%s\n" "$f" \
    "$(grep -rl "$f" packages/gateway/src --include=*.ts 2>/dev/null | wc -l)" \
    "$(grep -rl "$f" packages/ui/src --include=*.ts --include=*.tsx 2>/dev/null | wc -l)"
done
```

`ui:0` is the finding — *unless* the field is deliberately internal.
`forkedFrom` reads `ui:0` and is correct: it is bookkeeping that is cleared on
the fork's first turn and never rendered. Say which kind yours is.

```bash
# Every reader of a field you added to a row type (the D-64 lesson: the
# reader you did not think of is the one that breaks)
grep -rn "<fieldName>" packages/gateway/src packages/ui/src --include=*.ts --include=*.tsx
```

**Design tokens.** A literal colour or pixel value belongs in the token files.

```bash
# Hardcoded values the diff adds
git diff HEAD -U0 2>/dev/null | grep -E "^\+" \
  | grep -E "(color|background|padding|margin|font-size): *(#[0-9a-fA-F]{3,6}|[0-9]+px)"

# A var(--token) that nothing defines — renders as nothing, silently
grep -rhoE "\-\-[a-z0-9-]+ *:" packages/ui/src/design/tokens/*.css packages/ui/src/design/components.css \
  | sed 's/ *:$//' | sort -u > /tmp/def.txt
grep -rhoE "var\(--[a-z0-9-]+" packages/ui/src/*.css packages/ui/src/**/*.css 2>/dev/null \
  | sed 's/var(//' | sort -u > /tmp/used.txt
comm -23 /tmp/used.txt /tmp/def.txt
```

Noise: tokens defined locally on a selector (`--orb-hue`, `--brain-hue` in
`shell.css`) and `@property`-style names. Everything else is a real dangling
reference — this probe currently returns **`--surface-1`**, used once by
`.act-reversible` in `shell.css` and defined nowhere, so the Undo panel has no
background. `--surface`, `--surface-2` and `--surface-3` exist.

---

## 2. The boundary

**Did anything join the run-token set?**

```bash
grep -n "RUN_TOKEN_ROUTES = " packages/gateway/src/gateway.ts
```

Currently, and correctly, two entries: `/api/mcp/tools` and `/api/mcp/invoke`.
Anything in that set is reachable by a spawned MCP subprocess and therefore by
a sandboxed run. Growing it is a decision, not a refactor — `/api/service/*`
there is a sandbox escape (D-01, D-02); `/api/skills` there lets a run rewrite
the instructions of every run after it (D-72). Both properties are asserted in
`packages/gateway/test/service-routes.test.ts`; a new route of that shape gets
a case there.

```bash
# Routes the diff adds — read each one and decide which set it belongs to
git diff HEAD -U0 2>/dev/null | grep -E "^\+.*app\.(get|post|put|patch|delete)\('/api"
```

**Did a tool reach a profile that reads untrusted content?**

```bash
# The D-02 boundary, written down
sed -n '/^export const PROFILES/,/^};/p' packages/gateway/src/mcp/tools.ts

# Profile tool lists the diff touched
git diff HEAD -U0 2>/dev/null | grep -E "^[+-].*'(host_exec|sandbox_exec|create_automation|create_tool|calendar_add|http_request|workspace_write)'"
```

The test is not "is this tool dangerous" but "would a hostile page want it". A
tool appearing under `web-research` or `code-work` needs a sentence saying why
a page that fully owns the container still gets nothing useful from it.

**Did anything gain a prose channel out of the sandbox?**

```bash
grep -rn "defineExtract(" packages/gateway/src --include=*.ts | grep -v test
```

Five today: `LinkExtract`, `PageExtract`, `SearchExtract`, `ExecExtract`,
`OptionsExtract`. For each schema the diff touches, read every field.
`defineExtract` throws at import on an *unbounded* string, so the crude mistake
cannot ship — it does **not** catch `summary: z.string().max(2000)`, which
passes the check and is a paragraph of page-authored text rendered in the
owner's dashboard. Bounded is necessary, not sufficient: the field must not be
a sentence.

**Secrets.**

```bash
# A credential interpolated toward a log or a prompt
git diff HEAD 2>/dev/null | grep -nEi '^\+.*(password|token|secret|apiKey|authorization).*(log\.|console\.|prompt)'

# The redact configuration, which has no code path around it
grep -n "REDACT_PATHS\|redact:" packages/gateway/src/logging/*.ts
```

Both currently empty in the diff sense. `redact` catches credentials passed as
structured fields; it cannot catch one already concatenated into a string, so
that is what this grep is for.

**Does a capability throw when unset?**

```bash
# D-36: absence is a CapabilityState, never an exception
grep -rn "throw new Error" packages/gateway/src/capabilities packages/gateway/src/channels \
  --include=*.ts | grep -v test
```

Noise: `registry.ts` throwing on an *unregistered id* and `secret-store.ts`
throwing on an *unknown secret name* are programmer errors, not missing
credentials, and are correct. A throw on a credential that is merely absent is
the finding.

**Spawn sites.**

```bash
# Every spawn, and whether windowsHide is within a dozen lines of it (D-54)
grep -rn "spawn(\|spawnSync(\|execFile(\|execSync(" packages/gateway/src scripts \
  --include=*.ts --include=*.mjs 2>/dev/null | grep -v test | while IFS=: read -r f l rest; do
    hit=$(sed -n "$l,$((l+12))p" "$f" | grep -c "windowsHide")
    echo "$hit  $f:$l"
  done
```

Two kinds of noise, both currently present. `runner/run.ts` reads `0` because
its options come from `buildSpawnOptions`, which sets it — follow the helper
before believing the number. The `scripts/*.mjs` entries are build-time
commands run from a terminal the owner is already looking at, which is not the
D-54 case. Anything else reading `0` is a console window on the owner's screen.

---

## 3. Cost

**Migrations.** The runner filters by `user_version` and then iterates in
**array order**, so an out-of-order entry re-runs on the next boot.

```bash
grep -n "^    version: " packages/gateway/src/store/store.ts | sed 's/.*version: //;s/,//' > /tmp/v.txt
if diff -q /tmp/v.txt <(sort -n /tmp/v.txt) >/dev/null; then
  echo "migrations in order: OK ($(wc -l < /tmp/v.txt))"
else
  echo "OUT OF ORDER:"; diff /tmp/v.txt <(sort -n /tmp/v.txt)
fi
```

Currently 30, in order. This repo has already shipped the failure this catches
— a 28 placed before 27, `user_version` left at 27, and
`SqliteError: table digest_feedback already exists` on the next start.

**Unbounded reads.**

```bash
# A list reader with no LIMIT, on a table that grows
grep -n "SELECT \* FROM\|SELECT .* FROM" packages/gateway/src/store/store.ts \
  | grep -v "LIMIT" | grep -vE "WHERE (id|name|key) = \?"

# A query inside a loop
grep -rn "for (const" -A 4 packages/gateway/src/store/store.ts | grep "this.db.prepare"

# Indexes that exist, to check a new filter against
grep -n "CREATE INDEX" packages/gateway/src/store/store.ts
```

Noise: a single-row read by primary key needs no limit, and several unbounded
reads are over tables with a fixed small population (`secrets`). The
finding is an unbounded read over anything that accumulates — activities,
audit, messages, watch checks, automation runs. Twenty indexes exist;
a new filter that matches none of them is a scan.

**The runner.** Budgets are turns, tokens and wall-clock — never dollars (D-08).

```bash
# A new spawn of the engine that bypasses the wrapper has no ceiling
grep -rn "claude" packages/gateway/src --include=*.ts | grep -i "spawn" | grep -v test

# A cost COMPARED, in the four places that could gate on one.
grep -rnE "(costUsd|total_cost_usd)[A-Za-z]* *(<|>|<=|>=)" \
  packages/gateway/src/quota packages/gateway/src/router packages/gateway/src/runner \
  packages/gateway/src/agent --include=*.ts 2>/dev/null | grep -v test
```

The second must stay empty, and is. A comparison on an imputed number is a gate
on fiction, and on a local run there is no cost at all (D-08).

Two details keep this probe honest. **Scope it to those four directories** —
run tree-wide it returns `receipt.ts` comparing against zero to decide whether
to *show* the line and against `0.01` to *format* it, which is display and
required. And **match a comparison, not the identifier** — a bare grep for
`costUsd` returns two dozen declarations, and one loose enough to include `=`
matches the `=>` in `scheduler.ts`'s seven-day sum for the digest.

**The UI.**

```bash
# Memoization the diff adds — each needs a reason
git diff HEAD -U0 2>/dev/null | grep -E '^\+.*(useMemo|useCallback|React\.memo|memo\()'

# React.memo defeated by an inline prop at the call site
git diff --name-only HEAD 2>/dev/null | grep -E '\.tsx$' | xargs -r grep -nE '=\{\{|=\{\[|=\{\(\) =>'

# Bundle size, printed by the build
npm run build 2>&1 | grep -E "index-.*\.(js|css)"
```

If a number moved, say by how much. Today: ~383 kB of JS (113 kB gzipped) and
~93 kB of CSS (17 kB gzipped).

---

## 4. Comments

This tree comments densely and **finalize does not strip that** — see
`SKILL.md` §4. These probes check that the comments are *true*.

```bash
# Every D-nn cited anywhere in code, against the decisions that exist.
# -a because grep calls several of these files binary.
grep -rhoaE '\bD-[0-9]{2}\b' packages/*/src packages/*/test scripts 2>/dev/null | sort -u > /tmp/cited.txt
grep -oE '^### D-[0-9]{2}' docs/cleopatra-decisions.md | sed 's/^### //' | sort -u > /tmp/exist.txt

echo "cited in code, absent from the doc:"; comm -23 /tmp/cited.txt /tmp/exist.txt
echo "documented, cited nowhere:";          comm -13 /tmp/cited.txt /tmp/exist.txt | tr '\n' ' '
```

The first list **must be empty** — a comment pointing at a decision that does
not exist is a map to nothing. It is empty today: 58 cited, 71 documented. The
second list is not a defect; it is the process and roadmap decisions, which
govern no single line of code.

```bash
# Does a comment name something that no longer exists? Take the nouns out of
# the headers the diff touched and look each one up.
git diff HEAD -U0 2>/dev/null | grep -E '^\+.*\*.*`[a-zA-Z_][a-zA-Z0-9_.]*`' \
  | grep -oE '`[a-zA-Z_][a-zA-Z0-9_.]*`' | tr -d '`' | sort -u \
  | while read -r n; do
      [ "$(grep -rl "\b$n\b" packages --include=*.ts --include=*.tsx 2>/dev/null | wc -l)" = "0" ] \
        && echo "names nothing: $n"
    done

# Commented-out code, and a changelog in the source.
# \b matters: without it, `const` matches a comment beginning "construction".
git diff --name-only HEAD 2>/dev/null | grep -E '\.tsx?$' \
  | xargs -r grep -nE '^\s*//\s*\b(const|return|if|import)\b|^\s*//\s*<'
```

The noun probe needs filtering by hand and **currently finds nothing real** —
which is what a clean tree looks like, so a new hit is worth reading. It also
matches prose in the markdown the diff touches, not only code comments. Today's
five, all noise, in the shapes to expect:

- Bare filenames — `doctor.ts`, `server.test.ts` — matched because the pattern
  accepts a dot.
- A fragment of a longer identifier: `tst`.
- **Deliberate absences**, which are the interesting near-miss. Both
  `CapabilityReport.checkedAt` and `workspace_delete` name things that do not
  exist, and both are correct: `checkedAt` was removed and the header
  *records the removal* (D-59); `workspace_delete` appears in a decision as a
  tool that was never built, in the sentence saying so.

A comment about something that no longer exists is right when the absence is
its subject. The finding is the other case — a comment naming a thing it
expects to still be there.

**Do not run the usual `//.*(was |renamed|previously)` sweep here without
reading every hit.** It is nearly all false positives in this repo, because
that is exactly how the real headers explain themselves — "recording it would
resurrect a card that was already settled", "as a capability that was never set
up". The genuine target is a *changelog* line ("renamed from X", "added
2026-08-13"), and those are rare.

---

## 5. Tests

```bash
npm test                                     # whole suite, Playwright included
npx vitest run packages/gateway/test/<file>  # one file, while writing it
```

```bash
# Source files in the diff with no test naming them. Most will not need one —
# read the list against the "high impact" definition; do not try to clear it.
git diff --name-only HEAD 2>/dev/null | grep -E 'src/.*\.ts$' | grep -v '\.test\.' \
  | while read -r f; do
      base=$(basename "$f" .ts)
      grep -rql "$base" packages/*/test tests 2>/dev/null || echo "no test names: $f"
    done
```

Noise: `git diff --name-only HEAD` lists **deleted** files too, so a module the
change removed reports "no test names" forever. Today that is
`quality/grader.ts`, deleted in D-67. Check the status letter before chasing
one.

**Prove a regression test fails without the fix.** Revert, run the one file,
watch it go red, restore:

```bash
git stash push -- <fixed-file> && npx vitest run <test-file>; git stash pop
```

Green with the fix reverted means the test does not test the fix. The scar
here: a `settledAt` test passed because two rows landed in the same millisecond
and the sort was stable — it was testing the clock.

```bash
# Tests that read the wall clock instead of injecting one
git diff --name-only HEAD 2>/dev/null | grep -E 'test.*\.tsx?$' \
  | xargs -r grep -nE 'new Date\(\)|Date\.now\(\)' | grep -v 'now:'
```

A fixed `now` is the house pattern (`away.test.ts`).

```bash
# Fixtures, so a test does not spend quota — and can answer engine questions
ls tests/fixtures/stream-json/
python -c "import json,pathlib; print(json.loads(pathlib.Path('tests/fixtures/stream-json/MANIFEST.json').read_text())['cli'])"
```

Captured against CLI 2.1.241. If the installed CLI differs, `cleo doctor`
first — the deny list rots on upgrade, and the fixtures describe the old one.

---

## 6. Documents

```bash
# The ledger: nothing should be left open by a finished change
grep -n '| open |' docs/tasks.md

# Every decision title and state, as an index
grep -n '^### D-' docs/cleopatra-decisions.md | tail -20

# What is known-open and waiting on time or an account, not on a decision
sed -n '/^## Still open/,/^## What the building taught/p' docs/build-record.md
```

The one `| open |` match in a finished tree is the sentence in the ledger's own
header explaining the grep. Anything else is a row this change was supposed to
close, or a row it should have added.

```bash
# Does a document claim something the code does not do? Check the noun both ways.
grep -rni "<capability>" docs/*.md CLAUDE.md
grep -rln "<capability>" packages --include=*.ts --include=*.tsx

# Stale-prose sweep over the documents the diff touched
grep -rniE "coming soon|will be|for now|temporar|once we|planned|\[open\]" docs/*.md CLAUDE.md
```

A hit in the documents with no hit in the code is the thing to fix — by
deleting the claim, not by building the feature. `[open]` inside a decision is
different: it is a deliberate marker, and closing one is a decision amendment.

```bash
# Engine facts, which rot on a CLI upgrade
npm run cleo -- doctor
```

---

## 7. Final gate

```bash
npm run typecheck && npm run build && npm test
```

Run it **once**, at the end. Batch mechanical fixes and verify per package or
per ~200 changes — a per-fix loop finds the same thing and costs an afternoon.
`npm test` carries the Playwright `axe`, `spacing` and `accessibility` suites,
which is why it takes minutes rather than seconds.

Then start her and click the thing you refactored. A green suite proves the
tests pass.

```bash
npm run cleo -- start        # http://127.0.0.1:8787
npm run cleo -- stop
```
