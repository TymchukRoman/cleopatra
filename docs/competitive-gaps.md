# What the field has that Cleopatra does not

A survey of comparable products — frontier assistants, self-hosted assistants,
automation platforms, monitoring tools, PKM systems, personal CRMs, AI
calendars, document managers, health and finance apps — and the **55 features**
they have that this product does not.

> **Corrected 2026-08-26 (D-79).** Nine of the original fifty-five were wrong —
> the features already exist — and five more were partial. **The real figure is
> 46.** The error: this survey inventoried the nav, the tools, the jobs and the
> capability registry, and did not read `store.ts`'s migration list, which is
> this project's actual feature log. Struck rows are kept rather than deleted,
> because a list that quietly loses its mistakes teaches nobody anything.

**Method.** Every item was checked against Cleo's actual surface first: the
twenty nav destinations, the twenty-nine MCP tools, the twenty-two job modules,
the capability registry and the memory namespaces. That check killed a lot of
obvious-looking candidates — semantic search, an away-brief, multiple named
briefings, weather as a condition, vision, a fact graph over people, mood
check-ins with streaks, provenance on answers, desktop notification sinks,
reminder snoozing and quiet hours all already exist. A false "we are missing
this" is the expensive kind of error: it survives all the way to someone
building a thing twice.

**Excluded on purpose.** Nothing here is an anti-feature (Blueprint §9): no
email in any form, no ambient voice or wake word, no GUI automation, no browser
login, no public exposure, no multi-user. Nothing here is infrastructure or
developer tooling. Nothing here is about writing code.

**⚠ marks an item that needs a decision** before it could be built — it touches
a settled constraint.

---

## A. Research and synthesis

Cleo can search the web and read a page. Nothing here goes deeper than one
question at a time, and nothing produces a durable, sourced document.

**1. Deep research — a long investigation that ends in a cited report.**
*ChatGPT, Gemini, Perplexity, Elicit.* Twenty minutes, forty sources, a written
report with a bibliography and an explicit account of what it could not
establish. Cleo has `web_search` and `browse_page`, which answer a question;
this answers a *brief*. The gap is most obvious on exactly the work Cleo is
otherwise best placed for — the unattended kind, run overnight.

**2. Audio briefings.** *NotebookLM Audio Overviews, Readwise Audio Reviews.*
A spoken, produced walkthrough of a set of sources — the morning digest, a
research report, a week of reading — for a commute or a walk. Cleo has TTS, so
it can read a paragraph aloud; it cannot turn a body of material into something
worth listening to for ten minutes.

~~3. Video and podcast ingestion.~~ **✗ WRONG.** Already built — `library/transcript.ts` fetches published YouTube captions (migration 41). Original entry:

>  *NotebookLM, Glasp.* Hand it a YouTube or
podcast URL and get a transcript, a summary and timestamped notes. Cleo can
fetch a page; a media URL is a page it gets nothing from.

**4. A model council.** *Perplexity Max.* Run one question through three models,
compare, and synthesise an answer that flags where they disagreed. Cleo's Side
by side shows two answers next to each other and leaves the reading to you —
disagreement is the signal, and finding it is currently manual.

**5. A canvas — a document you edit together.** *ChatGPT Canvas, Claude
Artifacts.* A draft that persists between turns, where a change is a diff rather
than a regeneration. Right now revising a long piece means the whole thing comes
back and you re-read it to find what moved.

~~6. Highlights and annotation.~~ **✗ WRONG.** Already built — the `highlights` table, migration 34. Original entry:

>  *Readwise, Glasp, Matter.* Keep the passage,
not the page, with its source attached and a note on why you kept it. Cleo keeps
whole links and whole documents; the sentence that mattered is not a unit it
has.

**7. A decision matrix from research.** *Perplexity, ChatGPT deep research.*
"Compare these six, on these criteria, with these weights" — and a table where
the weights are yours and visible. `make_table` renders a table; nothing
structures a comparison or holds the criteria across a re-run.

---

## B. Monitoring, sharper

Watching is one of Cleo's three nouns and the strongest thing it does. These are
the moves the dedicated tools have that it does not.

**8. Visual diff.** *Visualping, changedetection.io.* Compare rendered
screenshots, not text. A layout change, a new banner, a product image swap, a
chart that moved — all invisible to a text diff, all things you would want to
know about.

~~9. Conditions, not just changes.~~ **✗ WRONG.** Already built — watch-spec `number` and `price` modes. Migration 12 names "tell me when it drops below 40" as the thing it added. Original entry:

>  *Distill.* Fire only when a number falls
below a threshold, or inside a range, or when a regex matches. Cleo's watches
have modes and words; "tell me when this drops under £400" cannot be expressed,
so you get told about every change and learn to ignore the alert.

**10. Price history, charted, with a verdict.** *Visualping, RatePunk, camelcamelcamel.*
Keep the extracted number over time, draw it, and say whether this is a good
price by its own history. A single "it changed" is much less useful than "it is
lower than it has been in four months".

**11. Version history for a watched page.** *changedetection.io.* Keep the last
N snapshots and let you diff any two. Cleo tells you what changed since last
time; it cannot answer "what did this page say in March".

**12. Watch a query rather than a URL.** *Google Alerts, Feedly AI, F5Bot.*
"Tell me when anything new appears anywhere about X." Every watch today needs an
address, which means you have to already know where the thing will show up.

**13. Watch a site section, not one page.** *changedetection.io, PageCrawl.*
Follow a sitemap or a path prefix so a *new* page appearing is itself the event.
A watch on `/blog` never fires when `/blog/the-post-you-wanted` is created.

~~14. Availability and restock as a first-class type.~~ **✗ WRONG.** Already built — watch-spec `stock` mode. Original entry:

>  *Distill, Visualping.*
"In stock", "tickets released", "appointment free" — a boolean that flips, with
alerting tuned for a flip that may last minutes rather than for a text delta.

---

## C. Automation, more expressive

Cleo's automations are a schedule plus a prompt, with auto-pause when nobody
reads the output. That is a good shape and a narrow one.

**15. Branching, multi-step flows.** *n8n, Make, Activepieces.* If/else,
loops over a list, a step that feeds the next. Today a multi-step automation is
one prompt hoping the model holds the whole thing together, which is exactly the
kind of work that fails silently at 4am.

**16. A template library.** *Zapier (80+ ready-made agents), n8n, Home Assistant
blueprints.* Automations you install and fill in, rather than compose from
nothing. Cleo ships five of its own and a blank page — and a blank page is why
most people never write the second one.

**17. Dry runs.** *n8n, Zapier, Activepieces.* Run it against real data without
side effects and show what it *would* have done. The current alternative is to
schedule it and find out, on a thing that spends quota and may message someone.

**18. Per-automation guardrails.** *Zapier AI Guardrails.* A ceiling on what one
automation may spend, which tools it may reach, and how far it may go before it
has to ask. Budgets are global; blast radius is per-profile. Neither is per-job.

~~19. Failure branches.~~ **✗ WRONG.** Already built — `on_failure`: notify, pause, or run a fallback. Migration 38. Original entry:

>  *n8n, Activepieces.* "If this step fails, do that
instead" — a fallback, an escalation, a notification with the error. A failed
automation currently just fails and waits for you to look.

**20. Version history and rollback for an automation.** *n8n, Home Assistant.*
See what you changed and go back. An automation you edited three weeks ago and
which now behaves oddly has no history to consult.

**21. ⚠ Inbound triggers.** *n8n, Zapier, Home Assistant, IFTTT.* Something
outside says "this happened" and Cleo reacts, rather than Cleo polling on a
clock. Everything reactive today is a schedule. *Needs a decision: D-27 fixes
the bind set to loopback plus Tailscale, so this is only conceivable as a
tailnet-only endpoint, and it is a new inbound surface.*

---

## D. Time and the calendar

Cleo reads the calendar and can add an event. It does not *manage* time.

**22. Auto-scheduling work into the gaps.** *Motion, Reclaim.* Take the todo
list, look at the calendar, and put the work in real slots — sized, prioritised,
around the meetings. A todo list and a calendar that never meet is the oldest
unsolved thing in personal productivity, and Cleo currently has both and no
bridge.

**23. Protecting focus blocks.** *Reclaim, Motion.* Hold defended time and treat
it as real when scheduling around it, rather than as the space everything else
gets to fill.

**24. Travel and buffer time.** *Motion, Reclaim, Morgen.* An event with a
location implies leaving earlier and arriving back later. Cleo has both the
event and the weather and joins neither to "leave at 08:20".

**25. Meeting prep, fired by the calendar.** *Lindy, Granola, Clay.* Before an
event: who this is, when you last spoke, what you said you would do, what is
outstanding. Cleo has briefings on a schedule; a briefing whose trigger is *the
next event* is a different and better thing.

~~26. Habits that find a slot.~~ **✗ WRONG.** Already built — the `habits` table carries minutes, a preferred time and permission to move. Migration 32. Original entry:

>  *Reclaim.* "Three runs a week, mornings if
possible" — placed where the week allows and moved when it does not. Cleo's
recurrence is cron, which is a fixed time and nothing else.

**27. Re-planning when the day slips.** *Motion.* A meeting overruns and
everything downstream moves. Today the plan is written once and is wrong from
the first overrun onwards.

---

## E. Knowledge, structured

Memory here is namespaces, documents, and a fact graph over people. These are
the structures the PKM generation has that it does not.

**28. Typed records with fields.** *Tana supertags, Notion databases,
Capacities.* A Book, a Person, an Appliance, a Trip — with a shape, so a record
*updates* rather than going stale as a paragraph. "Which appliances are out of
warranty" is a query against records and an impossibility against prose.

~~29. Backlinks and a graph.~~ **✗ WRONG.** Backlinks already built — `library/notelinks.ts`, `[[wiki links]]`. Only the *graph view* is missing. Original entry:

>  *Obsidian, Logseq, Roam, Tana.* See what
references a thing, and navigate by connection rather than by search. Facts link
today; nothing shows you the shape of what you know.

~~30. Spaced resurfacing.~~ **✗ WRONG.** Already built — Leitner `box` and `last_shown_at` on `highlights`. Migration 34. Original entry:

>  *Readwise, Mem.* Bring something you kept six months
ago back in front of you, on a schedule that assumes you will otherwise never
see it again. Everything Cleo keeps is retrievable and nothing is ever *offered*
— which makes the Library an archive rather than a memory.

**31. A page per day.** *Reflect, Logseq, Roam, Obsidian daily notes.* One place
everything about today lands — captures, check-in, what ran, what you decided —
that you can go back to. The record exists across six screens; the *day* is not
an object.

**32. On this day.** *Day One, Timehop, Readwise.* What you wrote, kept or
decided a year ago today. Nearly free given the record already exists, and the
single most-loved feature of every journal that has it.

~~33. Facts with a validity period.~~ **✗ WRONG.** Already built — `facts.valid_from` / `valid_until`. Migration 40. Original entry:

>  *Zep/Graphiti temporal knowledge graphs.*
"Where does X work" should answer correctly *as of a date*, and the previous
answer should remain findable rather than being overwritten. Memory today is
current-state, so its own history is lost.

**34. Contradiction detection.** *Zep, Mem0.* Flag when something new conflicts
with something known, rather than silently keeping both. Two contradictory
memories are worse than one missing memory, because they are invisible.

---

## F. People

There is a `people` namespace and a fact graph. There is nothing that helps you
be better at knowing people.

**35. Keep-in-touch cadence.** *Monica, Dex, Clay.* "I want to speak to this
person quarterly" — and to be told when it has been seven months. The single
feature the whole personal-CRM category exists for.

**36. An interaction timeline per person.** *Dex, Clay, Monica.* Every note,
mention, meeting and message about someone, in order. Cleo has the facts; it
does not have the person's page.

**37. Dates that matter, with lead time.** *Monica, Dex.* Birthdays,
anniversaries, the date someone starts a new job — surfaced 30 days, 7 days and
day-of, not on the morning of.

**38. What you owe and what you were given.** *Monica.* Gifts, debts, favours,
"I said I would send them that link". The small ledger between people that
nobody keeps and everybody wishes they had.

---

## G. Life admin

The most valuable and least glamorous category, and the one where a machine that
already runs on your own hardware has an unfair advantage.

**39. A document inbox that files itself.** *Paperless-ngx, Paperless-AI.* Drop
a scan or a photo, get OCR, a type, a correspondent, and — the part people
underrate — the *document's* date rather than the date you scanned it. Cleo has
`read_document` and a local vision model; it has no inbox and no filing.

**40. Expiry tracking.** *Paperless-ngx workflows, Cozi.* Passport, insurance,
MOT, warranty, subscription renewal, the domain that lapses. A date attached to
a thing, that raises its hand before it matters. This is what half of "life
admin" actually is.

**41. Subscription and recurring-charge detection.** *Monarch, Copilot Money.*
Find the recurring things, list them, and warn before a renewal or a price rise.

**42. A money ledger you feed.** *Lunch Money, Copilot Money.* CSV in, categories
learned, trends and anomalies out — no bank connection, which would be a
credentialed integration and is already ruled out. "You spent 40% more on this
category than usual" is a monitoring problem and Cleo is a monitoring product.

**43. Household inventory and reorder timing.** *Grocy, Pistachio.* What you have,
what is running out, what expires. Consumption is periodic, so it is forecastable
— and it is the rare automation that saves a trip rather than a click.

**44. Meal planning into a shopping list.** *Cozi, Maple, Nori, Grocy.* Recipes to
a week to a list, with what is already in the cupboard subtracted.

**45. A trip dossier.** *Wanderlog, TripIt.* Everything about one trip in one
object — confirmations, documents, times, a countdown, a packing list built from
the destination and the forecast. Cleo has projects, weather and the Library and
joins none of them for this.

---

## H. Knowing yourself

Cleo records check-ins with a mood, an energy level and a streak, and it records
everything it does. It draws almost no conclusions from either.

**46. ⚠ What you actually spent the day on.** *RescueTime, Rize, Timing.*
Automatic activity tracking on the host, with a weekly report. Cleo is the only
product in this survey that already runs as a service on the machine, which
makes this uniquely available to it — and it is the one item here that would
watch the owner rather than the world. *Needs a decision: reading foreground
window titles brushes against D-26, and the surveillance question deserves an
explicit answer rather than a default.*

**47. Correlations.** *Daylio, Reflectly, Oura Advisor, Whoop.* "Your energy is
lower on days after a late finish." "You have not touched that project in three
weeks." The check-in data exists and is currently only ever displayed back.

**48. Goals with progress.** *Reclaim, Motion, Notion.* Something you are trying
to do over months, that the digest reports against, so it does not quietly
become something you used to be trying to do. `plans` are per-task direction;
there is no object for an intention that outlives a week.

**49. A decision log.** *Obsidian/PKM practice, engineering decision records.*
Record a decision, its reasoning and its assumptions — and schedule the review.
This repo does exactly this for itself in `cleopatra-decisions.md` and offers
its owner nothing equivalent for their own life.

**50. Where the quota actually went.** *LibreChat token tracking, OpenAI usage
dashboards.* Cost per automation, per watch, per conversation, over time. Cost is
recorded on every run and never aggregated, so "which of these is expensive" has
no answer and the auto-pause heuristic is the only cost control.

---

## I. Reach and interface

**51. ⚠ Push notifications on a phone.** *Every product in this survey.* Cleo is
installable as a PWA and can notify a desktop or a Slack webhook — but if
Telegram and Discord are unconfigured, nothing reaches a phone. Push is the
difference between monitoring and monitoring you find out about. *Needs a
decision: Web Push routes through a browser vendor's push service, which is a
third party in the path on a product whose argument is that your machine is
enough.*

**52. Location and presence as a trigger.** *Home Assistant companion app,
Apple Shortcuts.* "When I get home", "when I leave the office", "when I am at the
supermarket". Time and content are the only triggers today; place is the other
obvious one, and the tailnet already reaches the phone.

**53. Named personas.** *Custom GPTs, Gemini Gems, AnythingLLM workspaces,
Claude Projects.* "Money Cleo", "Travel Cleo" — each with standing instructions,
its own memory scope and its own tools. Cleo's profiles are a security boundary,
which is a different axis entirely and not one the owner should be steering with.

**54. A Home you can arrange.** *Home Assistant dashboards, Notion, most
dashboards.* Choose the tiles, the order and what each shows. Home is currently
one composition, and the rail is now configurable while the screen that matters
most is not.

**55. Capture an image.** *Nori (snap a flyer), Google Lens, Apple Shortcuts.*
The capture screen takes text. A photograph of a poster, a receipt, a
whiteboard, a parking sign or an error message is the commonest way anything
gets captured on a phone — and the local vision model to read it already exists
and is wired to `seeing`.

---

## Where this list stands

**This list is closed.** Every row is either built or decided. The build ran from
D-78 to D-102; each row's decision is cited in `docs/tasks.md`.

The three rows flagged `⚠` when the survey was written were put to the owner on
26 August 2026 and all three were **declined**. They are in the decisions doc's
"deliberately not built" list with their reasons, which is the gate a future
scan consults:

| # | Declined | Because |
|---|---|---|
| **21** Inbound triggers | Everything reactive stays on a clock | The shared secret makes it a credentialed HTTP endpoint (Blueprint §9). D-27 already permits the tailnet interface, so **the binding was never the question** — do not re-propose this as "tailnet-only, therefore safe". |
| **46** Host activity tracking | Not built at all | It is the only feature ever proposed here that watches the owner rather than the world. Correlations (D-83) keep working from check-ins the owner writes themselves — the version where they chose what was recorded. |
| **51** Push to a phone | Half built, and that is the half worth having | Web Push routes through a browser vendor. D-102 built the part underneath the request: the product now says where anything urgent would land, and records when something reached nobody. |

Two rows were also found to be **wrong** when checked against the store
migrations rather than the nav — see D-79.

## Built since (D-78)

Four rows are now done: **28** typed records (seven kinds with fields), **40**
expiry tracking, **35** keep-in-touch cadence, **43** household inventory — plus
**47** correlations and **50** spend-by-job. Records also carry **37** dates with
lead time, **38** the ledger between people, **41** subscription renewals and
**45** trip dossiers as types, though none of those has a dedicated surface yet.

Those "partial rather than missing" rows — **10** price history, **11** page
version history, **15** branching flows, **20** automation history, **34**
contradiction detection — are all finished now. **10** in particular went
further than the row asked: the chart it names was built (D-80) and then found
to be spacing its readings by index, so a fortnight of silence drew at the same
width as an afternoon of checks (D-96).

## What this survey suggests

Three observations worth more than any single row.

**The biggest gaps are joins, not features.** Cleo has a todo list and a
calendar and no bridge (22). It has weather and events and no "leave at 08:20"
(24). It has vision and capture and no photograph (55). It has check-ins and
activity and no correlation (47). It has cost on every run and no total (50).
Several of these are days of work, not months, because both halves already exist.

**Life admin is the least contested ground.** Everything in §G is unglamorous,
genuinely useful, and mostly served today by products that want your bank login
or your documents on their servers. A thing that runs on your own machine, has a
local vision model and already knows how to watch and remind is better placed
for that than anything in this survey.

**The structural gaps are memory's.** Typed records (28), temporal validity
(33), contradiction detection (34) and resurfacing (30) are not features so much
as the difference between a store and a memory. They also compound: keep-in-touch
cadence (35), expiry tracking (40) and inventory (43) are all much easier once
records have a shape.
