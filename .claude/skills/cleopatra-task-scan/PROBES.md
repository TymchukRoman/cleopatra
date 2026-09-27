# Probes

Commands that were run against this repo, in the order they are worth running.
All are read-only. Run them from the repo root, in the Bash tool (Git Bash) —
the primary shell here is PowerShell and the two syntaxes must not be mixed in
one call.

Each probe says what a hit *means*, because most of them also produce noise.
**The finding is the interpretation, not the output.** Where a probe currently
returns nothing, that is recorded too: it is a regression guard, and a hit means
something has come back.

---

## 0. Orientation

```bash
# The ledger, first. Open rows are already filed; cancelled and rejected rows
# carry the reason. Re-proposing either wastes a round.
cat docs/tasks.md

# The rejected list, and the reason for each.
sed -n '/deliberately \*not\* built/,/^---$/p' docs/cleopatra-decisions.md

# Known-open work that is waiting on time or an account, not on a decision.
sed -n '/^## Still open/,/^## What the building taught/p' docs/build-record.md

# Every decision title and its state, as an index.
grep -n '^### D-' docs/cleopatra-decisions.md
```

The decision index is a faithful summary — if a title looks close to what you
are about to propose, read that decision before writing.

**Per candidate, before writing it up:**

```bash
grep -rni "<noun>" docs/          # calendar, watch, transcription, digest, …
```

A hit inside **[settled]** or **[superseded]** means the question is answered.

---

## 1. Seams between layers

The highest-yield probes. Each looks for a capability that exists on one side of
a boundary and not the other.

```bash
# A tool defined but in no profile — unreachable capability.
defined=$(grep -rh "registry.define({" -A2 packages/gateway/src --include=*.ts \
  | grep "name: '" | sed "s/.*name: '\([^']*\)'.*/\1/" | sort -u)
for t in $defined; do
  n=$(grep -c "'$t'" packages/gateway/src/mcp/tools.ts)
  [ "$n" -eq 0 ] && echo "UNREACHABLE: $t"
done
```
**Currently returns nothing.** This is the exact defect the D-49 audit found, so
it is a regression guard: any hit is a tool that was built and cannot be called.

```bash
# API routes with no client caller.
routes=$(grep -rhoE "app\.(get|post|patch|delete)\('/api/[^']+'" \
  packages/gateway/src/gateway.ts | sed "s/.*'\(\/api\/[^']*\)'/\1/" \
  | sed 's/:[a-zA-Z]*/X/g' | sort -u)
for r in $routes; do
  base=$(echo "$r" | sed 's|/X.*||' | sed 's|^/api/||')
  [ "$(grep -c "$base" packages/ui/src/api.ts)" -eq 0 ] && echo "NO UI CALLER: $r"
done
```
**Returns two, both expected:** `/api/mcp/tools` and `/api/mcp/invoke` are the
runner's bridge. A *third* hit is the interesting case. Read the route's
comment before calling anything orphaned.

```bash
# Store methods nothing calls — split by who calls them.
for m in $(grep -oE "^  [a-z][a-zA-Z]+\(" packages/gateway/src/store/store.ts \
  | tr -d ' (' | sort -u); do
  src=$(grep -rl "\.$m(" packages/gateway/src --include=*.ts | grep -v "store/store.ts" | wc -l)
  tst=$(grep -rl "\.$m(" packages/gateway/test tests --include=*.ts 2>/dev/null | wc -l)
  if [ "$src" -eq 0 ] && [ "$tst" -eq 0 ]; then echo "DEAD:       Store.$m()"
  elif [ "$src" -eq 0 ]; then echo "TESTS ONLY: Store.$m()  ($tst files)"; fi
done
```
> **Do not** drop the `tst` half. The first version of this probe searched only
> `src/` and reported five dead methods; every one is exercised by tests, and
> four are infrastructure (`migrate`, `pragma`, `rawExec`, `schemaVersion`). A
> `TESTS ONLY` line is a question, not a finding.

```bash
# Navigation and the views it points at, in both directions.
for id in $(grep -oE "\{ id: '[a-z]+'" packages/ui/src/nav.ts | sed "s/.*'\([a-z]*\)'/\1/"); do
  [ "$(grep -c "view === '$id'" packages/ui/src/Shell.tsx)" -eq 0 ] \
    && echo "DESTINATION WITH NO VIEW: $id"
done
for v in $(grep -oE "view === '[a-z]+'" packages/ui/src/Shell.tsx \
  | sed "s/.*'\([a-z]*\)'/\1/" | sort -u); do
  [ "$(grep -c "id: '$v'" packages/ui/src/nav.ts)" -eq 0 ] \
    && echo "VIEW WITH NO DESTINATION: $v"
done
```
**Currently clean in both directions.** A hit either way is a screen nobody can
reach or a menu entry that renders nothing.

---

## 2. Computed and rendered nowhere

The shape that has bitten twice — `bind.restartPending` was computed on every
health check and shown to no one, so Tailscale silently stayed off.

```bash
# Fields on health/capability objects, and whether any component draws them.
fields=$(grep -hoE "^  [a-zA-Z]+\??:" packages/gateway/src/http/bind.ts \
  packages/gateway/src/capabilities/registry.ts | tr -d ' ?:' | sort -u)
for f in $fields; do
  [ "$(grep -rl "\b$f\b" packages/ui/src --include=*.tsx 2>/dev/null | wc -l)" -eq 0 ] \
    && echo "NOT DRAWN: $f"
done
```
**Returns four.** Three (`hasPassword`, `tailscaleEnabled`, `tailscaleRefused`)
are inputs to the plan rather than things to render, and `tailscaleIp` is
reachable through `addresses`, which the Service block now draws (D-57). It
returned *five* until that shipped — the fifth was `addresses` itself, and the
owner could not see what she was bound to or the address that reaches her from
a phone. Recorded because it is the shape, not a one-off: this probe found the
same thing three times (`restartPending`, `setupHref`, `checkedAt`).

Widen the file list to any type that crosses the wire. A field typed,
transported, and drawn nowhere is the `restartPending` shape, and that one shipped
twice.

---

## 3. Prose against mechanism

```bash
# Sentences the product says about itself, checked against the comparison.
grep -rn "reserve\|keeping\|will be\|is kept" packages/gateway/src/quota/governor.ts
grep -rn "reason:" packages/gateway/src/engines/engine.ts
```
Check the sentence against the code that would have to implement it, not against
a field of the same name. The quota governor advertised a 30% reserve that
appeared in the interface, the constructor and the string, and in no comparison
anywhere.

---

## 4. Declared but never exercised

```bash
# Sandbox images, and whether anything builds or runs each.
ls sandbox/*.Dockerfile | sed 's|.*/||; s|\.Dockerfile||'
grep -rn "cleo-browser\|cleo-exec\|cleo-fetch" packages/gateway/src --include=*.ts \
  | grep -v "^.*spec.ts"
```
`cleo-browser` had an image, an agent and a profile and had never been started.
A name appearing only in a spec table is a declaration, not a capability.

```bash
# What the CLI would actually offer a run — catches deny-list rot after upgrade.
npm run cleo -- doctor
```
`runner-settings.json` is an enumeration and the CLI adds tools. Run this after
every CLI upgrade; a red line here is the upgrade hazard CLAUDE.md warns about.

---

## 5. Guards applied to some of their cases

Enumerate the callers of an agreed pattern and find the one that was missed.

```bash
# Every spawn, and whether it hides its console window (D-54).
grep -rn "spawn(\|execFile(\|execFileSync(" packages/gateway/src --include=*.ts \
  | awk -F: '{print $1":"$2}' | while IFS=: read f l; do
    sed -n "${l},$((l+12))p" "$f" | grep -q windowsHide \
      && echo "OK   $f:$l" || echo "MISS $f:$l"
  done
```
**Returns three misses, all benign.** Two are `open` / `xdg-open` in
`gateway.ts` — macOS and Linux branches, where the flag means nothing. The third
is `run.ts`'s call site, whose `windowsHide` lives inside `buildSpawnOptions`
more than twelve lines away, so the window this probe reads cannot see it. The
line numbers move; the shape does not.

Widening the pattern to a bare `exec(` also matches `.exec()` on regexes and on
SQLite, which is why it is not used. Open each miss before believing it — the
real one this found ran on every chat and put a window on the desktop (D-54).

```bash
# Jobs that refuse to be paused, and jobs that can be.
grep -n "ESSENTIAL\|isEssential" packages/gateway/src/jobs/job-settings.ts
```

---

## 6. Unattended work that reports as silence

Worth a read whenever the scan wants severity rather than volume. A healthy
quiet watch and a broken one look identical from outside.

```bash
grep -rn "consecutiveFailures\|lastError\|overdue\|health" \
  packages/gateway/src/jobs/*.ts packages/gateway/src/agent/scheduler.ts
```
For each signal, ask where it surfaces. One that reaches only the morning digest
is one the owner sees once and cannot act on later.

---

## 7. The new-work engine — what should exist and does not

Run these every time, and hardest when the defect probes above came back clean.
They produce *candidates*, never findings: each one is a name to go and check.

```bash
# The blueprint's own survey of what other products do well. Seven lessons,
# each an idea this product wrote down for itself.
grep -n '\*\*Lesson:\*\*' docs/cleopatra-feature-blueprint.md
```

```bash
# What a specified section names, as a checklist. §3 Proactivity, §5
# Capabilities and §8 Operations are the richest for daily work.
sed -n '109,150p' docs/cleopatra-feature-blueprint.md | grep -oE '^- \*\*[^*]+\*\*'
```
**§3 currently names ten.** Verified on this tree: *feedback-curated briefings*
and *location/context triggers* have no implementation; *auto-pause ignored
automations*, *follow-up tracking*, *monitoring tasks* and *external triggers*
are built.

```bash
# For each candidate, where it would live and what is there now.
ls packages/gateway/src/jobs/ packages/gateway/src/mcp/
grep -rni '<noun>' docs/            # then the gate: settled? rejected? an anti-feature?
```

### Three worked examples, because the gate matters more here than anywhere

**A cap on automations** looks obviously missing and **is built** — ten, at
`jobs/job-book.ts:36`, with a comment explaining why it cannot be raised
quietly. Proposing it would have been the embarrassing kind of entry.

**Natural-language scheduling** returns nothing for `parseSchedule|fromWords`
and **is built anyway**: `create_automation` takes a cron field the *model*
fills in from ordinary words (`jobs/automation-tools.ts:85`). What is actually
missing is narrower — the dashboard form still demands an expression. The
grep would have produced a wrong task; reading the tool produced a right one.

**Per-watch time windows** are genuinely absent. `jobs/watch-spec.ts` has four
modes and no schedule, so every watch polls every fifteen minutes forever, while
blueprint §10 names "monitoring jobs with time windows" as a lesson worth
taking. This is the shape a good new-work entry has: a feature with one
dimension that wants a second.

### The trap this engine walks into

Step 5's third failure mode — **zero results read as a missing feature** — is
rare in the defect engine and constant here. A grep for a function name you
invented proves nothing. The rule: name the file you read, not the pattern that
missed.

---

## Notes on this environment

- Primary shell is PowerShell; the Bash tool runs Git Bash. Do not mix syntaxes
  in one call.
- Write scratch scripts to the session scratchpad, never the repo.
- `grep -rn` without `--include` will search `node_modules` and `dist`. Scope it.
- `npm test` is 1450+ tests and about 30s. `npm run typecheck` is separate and
  catches what Vite's esbuild strips without checking — run both.
