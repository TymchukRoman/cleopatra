# What the field has that Cleopatra does not — second pass

The first survey (`competitive-gaps.md`) is closed: 43 rows built, three declined
by the owner. This is the next fifty, taken from ground the first pass did not
walk — self-hosted archival, local-first object databases, envelope budgeting,
personal analytics, media and household tooling, and the parts of the flagship
assistants that are about *attention* rather than answers.

## How this list was built, and why that matters

The first survey proposed twelve features that already existed. The cause is
recorded in D-79: it inventoried the navigation, the MCP tools and the job
modules, and never read the store migrations — where most of this product's
features actually live. So this pass started from the schema.

**The inventory taken before a single row was written:** 52 migrations, 76 tables
and columns, 32 MCP tools, 29 job modules, 12 library modules, 22 destinations,
102 decisions, the nine entries in "deliberately not built", and the thirteen
anti-features in Blueprint §9.

**Six candidates died in that check**, and they are worth naming because each one
looked like a gap right up until the file was opened:

| Looked missing | Actually |
|---|---|
| Full-text search over saved documents | `document_text`, migration with `path/text/bytes/modified` and a LIKE query |
| An "away" mode for holidays | `jobs/away.ts` — `AwayBrief`, `GatheredActivity`, the lot |
| Undo something she did | `RevertBook`, wired into `register.ts` at every tier-3 site |
| Show the plan before a long run spends the time | `plans` table + `PlanBook` (ledger #123) |
| Watch an RSS feed | `mode: 'feed'` in `watch-spec.ts` |
| Watch a query, and watch a set of pages | `mode: 'search'` and `mode: 'pages'` — these were survey 1's #12 and #13, built since |

Nothing below is in the first survey, the rejected list, or §9.

---

## A. What she keeps, and what happens to it

**1. Archive the page, not the address.** *ArchiveBox, Wallabag, Omnivore.*
Keep the article's text and a rendered snapshot, so it survives the site going
down. Cleo detects rot — `links.reachable` and `last_checked_at` — and that is
the whole of it: she tells you the thing you saved is gone, having kept nothing
of it. The one moment the archive would pay for itself is the exact moment she
has nothing.

**2. An export a person can read without her.** *Obsidian, Anytype, Actual
Budget.* Everything in one folder of Markdown and CSV. The state repo (D-40)
backs up a SQLite file, which is a restore path, not an exit. There is no
`/api/export` and no button: the answer to "what if I stop using this" is
currently "learn the schema".

**3. A page for whoever comes after you.** *Legacy Vault, digital-legacy apps.*
One printable sheet: where the documents are, which accounts exist, who to call,
what recurs. Cleo already holds every one of those as a record, a link or a
subscription — and cannot produce the page. It is the highest-value document in
the product and it is the one that does not exist.

**4. Highlights that ask instead of show.** *Anki, RemNote, Mochi.* The
`highlights` table has `box` and `last_shown_at` — Leitner scheduling, and it
*shows* you the passage. Recognition is not recall. Nothing asks you a question,
nothing records whether you knew it, and the box therefore advances on having
been looked at rather than on having been remembered.

**5. A picture is described once and never read again.** *Immich, PhotoPrism.*
Capture reads an image through the vision model at the moment it arrives and
writes the caption to memory. If no model was loaded that day the picture is
kept and never read; if a better model arrives next year, nothing re-reads it.
There is no "read this again" for anything in the Library.

**6. A file attached to a record.** *Paperless-ngx, Notion.* The `records` table
is `type / name / fields / archived` — fields are strings. The warranty PDF for
the appliance, the photo of the serial plate, the receipt: all of them live in
the Library, unconnected to the record they are about.

**7. The same document, kept twice.** *Paperless-ngx, Immich.* Nothing notices
that the bank statement was filed in January and again in March under a different
name. The Library grows and the duplicate is only ever found by a person
scrolling.

## B. Structure the owner defines

**8. Record types you can invent.** *Tana supertags, Capacities, Notion,
Anytype.* `RECORD_TYPES` in `packages/shared/src/records.ts` is a hard-coded
array of ten. Everything about the record system is right except that the owner
cannot add "plant", "instrument", "client" or "bike part" without a code change
and a release. This is the single largest structural gap in the product.

**9. A question you can ask of records.** *Notion databases, Tana queries,
Capacities.* `list_records(type)` filters by type and `records_due` sweeps
expiries. "Which documents expire before the trip", "which appliances are out of
warranty", "everything I bought from that shop" — none of these can be expressed
at all, against a store that has exactly the data to answer them.

**10. A saved view that stays current.** *Notion, Tana, Capacities.*
`saved_queries` exists for *search*, not for records. The list you want on
Monday is the list you want every Monday, and re-deriving it by hand is how a
structured store degrades back into a filing cabinet.

**11. Records that point at each other.** *Tana, Anytype, Notion relations.*
Notes link (`[[wiki links]]`, D-97) and records do not. The appliance and its
warranty document and the shop it came from are three rows with no edge between
them, so the appliance's page cannot show you the paperwork.

**12. Bringing a list in from a spreadsheet.** *Notion, Airtable, Grocy.* Todos
import from Markdown and CSV (`import-todos.ts`); records do not import from
anything. Forty rows of household inventory is a morning of typing, which is the
reason most people never start.

## C. Finding things

**13. Search reaches fifteen kinds and misses the newest five.** *Every tool
here.* `ResultKind` covers link, memory, conversation, activity, tool,
automation, watch, audit, task, digest, project, repo, endpoint, artifact,
journal. It does **not** cover records (D-78), to-dos, facts, highlights or
drafts (D-99). This is precisely the shape D-55 fixed once — "the screen said
everything the owner keeps and meant nine kinds of fourteen" — reappearing
behind five features built since.

**14. Search by when.** *Rewind, DEVONthink, Day One.* "What was I doing in
March", "the thing about the boiler from around Easter". Search takes a `days`
parameter as a filter; a date is not something you can search *for*, and
approximate time is how people actually remember.

## D. Money

**15. Will there be enough on the 28th.** *Actual Budget, YNAB, Monarch.* The
ledger (D-93) parses a CSV and reports what *changed* — it looks backwards only.
Cleo knows the subscriptions, their renewal dates and their amounts, and cannot
add them up against a date. "Three renewals and the insurance land in the same
week" is the sentence that changes a decision.

**16. A budget with rollover.** *Actual Budget, YNAB.* Envelope budgeting: money
assigned to a category, what is left carrying over, overspend visible. Cleo
categorises transactions (`categorise`) and compares months, which tells you what
happened and never what is allowed.

**17. More than one currency.** *Firefly III, Wallet.* `readAmount` reads
`£12.30`, `1,234.56` and `(12.30)` — and treats every figure as the same unit.
One trip abroad, or one client paid in another currency, and every total silently
becomes fiction. The honest behaviour is the one `meals.ts` already models for
units: keep them apart rather than add them up.

**18. A receipt photo becomes lines.** *Veryfi, Paperless-AI, Foreceipt.* Capture
takes a photograph and reads it (`seeing.ts`); the ledger takes a CSV. There is
no path from the first to the second, so the receipt in your hand is either typed
in or lost — and the itemised detail, which is the part a bank export never has,
is lost either way.

**19. The date you can still take it back.** *Rocket Money, receipt apps.*
Documents have `expires`; a purchase has no return window and no warranty claim
deadline. It is the most perishable date in a household and the only one Cleo
cannot hold.

**20. What you paid last time.** *camelcamelcamel, Grocy.* Price watches track a
*page*'s price over time (D-80). What you actually paid, for a thing you buy
repeatedly, is not recorded anywhere — so "this is dearer than usual" is a
question about your own spending that only the shop can answer.

## E. Time and the day

**21. The evening counterpart to the morning.** *Sunsama, Reclaim.* The digest
runs once, in the morning. A shutdown review — what got done, what slipped, what
tomorrow looks like — is where a plan actually gets corrected, and it is the half
of the ritual that is missing. `checkins` records how the day *felt*, not what
became of it.

**22. Whether your estimates are any good.** *Sunsama, Toggl.* `todos` carries
`estimate_minutes` and `completed_at`. Nothing ever compares them. "You think
these take forty minutes and they take ninety" is available, unasked, from two
columns that already exist.

**23. The week, not the day.** *Sunsama, Amie, Morgen.* Everything proactive in
Cleo is scoped to today: the digest, the planner, the overdue sweep. There is no
surface that shows the shape of the week — which is the horizon at which you can
still move something.

**24. When it is due against when you will do it.** *Todoist, Things,
Amie.* `todos.due_at` is one date doing two jobs. A tax return due on the 31st
that you intend to do on the 12th is two different facts, and collapsing them is
why every to-do list eventually shows a wall of things "due today" that are not.

**25. Things that recur and are not events.** *Cozi, Grocy, council apps.* Bin
day, the meter reading, the filter change, the quarterly return. Reminders
(`remind_me`) are one-off; habits are for behaviour. A recurring obligation with
no calendar behind it has nowhere to live.

## F. Attention

**26. Not now.** *Todoist, Reclaim, every mail client.* Watches can be snoozed
and reminders can be snoozed. Nothing the *digest* raises can be — you read
"your passport expires in 60 days" every morning for sixty mornings, which is how
a person learns to skim the one message that mattered.

**27. What she raised and you ignored.** *Reclaim, Motion.* `digest_feedback`
records "less of this" when you press the button. Nothing notices the item you
silently never acted on, which is the more common and more informative signal.

**28. How sure she is.** *Perplexity, Elicit, Bearable.* Every proactive line
arrives in the same voice at the same weight. A watch verdict below four readings
goes quiet (D-80) — that instinct is right and lives in exactly one feature. The
morning has no way to say "this one is a guess".

**29. Tell her she is wrong and have it stick.** *Mem0, Zep.* Memory writes go
through an approval gate (D-06), which controls what goes *in*. There is no path
for "that fact is wrong" after the fact, and no record of corrections — so the
same wrong thing can be proposed again next week and approved again by a tired
person.

**30. A retrospective longer than a day.** *Day One, Exist.io, Reflect.* On this
day (#32) shows a slice; the digest shows today. "What actually changed this
year" — projects finished, records added, what you kept, what you stopped —
is a report the store could produce and nothing asks it for.

## G. Monitoring

**31. Watch a folder on this machine.** *Hazel, Paperless-ngx, DEVONthink.*
Every watch mode is a URL: page, phrase, number, price, stock, appearance, feed,
search, pages. The inbox sweep (D-86) is a scheduled scan, not a watch. "Tell me
when something lands in this folder" is unavailable on the one machine Cleo
actually runs on.

**32. This always changes in January.** *changedetection.io, monitoring tools.*
A watch that fires every year at renewal season is doing its job and reads as
noise. `watch-history.ts` has the readings to know that; nothing looks for the
seasonal shape.

**33. What normal looks like for this page.** *Visualping, uptime tools.* A page
that changes twice a day and a page that changes twice a year both fire the same
alert. `series()` and `verdict()` do this for *numbers* (D-80). Change frequency
itself has no baseline.

**34. Tell me when it stops.** *Dead-man's-switch monitors, Healthchecks.io.*
Every watch fires on a change. The opposite alarm — the blog that has not posted
in six months, the supplier who has gone quiet, the page that stopped updating —
is often the more meaningful one, and cannot be expressed.

## H. The household

**35. Where the parcel is.** *17TRACK, Parcel, Deliveries.* A tracking number is
the most common short-lived thing a person wants watched, and it has no type, no
record and no watch mode. It also ends — which nothing in Cleo's watch model
expresses except by you remembering to delete it.

**36. A checklist you use again.** *Cozi, Todoist templates.* The trip packing
list is generated from the forecast (D-88) and thrown away. "Before we leave the
house", "when someone stays over", "closing up for winter" — a list you keep and
re-run — has no form. `import-todos` reads a Markdown checklist once and then it
is just to-dos.

**37. Servicing by mileage, not by date.** *Grocy, car apps.* The `vehicle`
record holds MOT, insurance and tax — three dates. A service is due at a distance
travelled, and a boiler service at a count of months since the last one, and the
record system can only express a date in the future.

**38. What the house costs to run.** *Home Assistant energy, utility apps.* A
bill is a document with a number on it. "This quarter is 40% above the same
quarter last year" needs the reading beside the bill, and neither has anywhere to
go.

**39. What is in the cupboard, from a photograph.** *Grocy, Nori.* Supplies (D-78)
are typed by hand. She can read a photograph. The shelf, photographed, is the
one input method anybody actually sustains.

## I. Out there

**40. Air, pollen and the sun.** *AirCare, Ambee, AllergyCast.* `weather.ts`
requests `weather_code`, temperature, precipitation and wind. Open-Meteo serves
air quality, pollen and UV from the same account-free API, on the same typed
extract, and none of it is asked for — which for anyone with hay fever or a
condition is the part of the forecast that matters.

**41. It is dark by four now.** *Every weather app, Home Assistant.* No sunrise,
no sunset, no daylight length. "Leave by 15:30 if you want to walk it in the
light" is a proactive sentence Cleo cannot form, and the seasonal collapse of
daylight is one of the few environmental facts that reliably changes behaviour.

**42. Getting there, today.** *Moovit, Citymapper, Motion.* `planner.ts` has
`travelMinutes` and `leaveBy` — a static estimate. A line closed this morning
does not reach the sentence, so "leave at 08:20" is confidently wrong on exactly
the days it matters.

## J. What you meant to get to

**43. The pile.** *Trakt, Letterboxd, Goodreads, Backloggd.* Books, films,
games, courses, restaurants — things you intend to get to, with a way to pick
one. Links are bookmarks and reading is a feed. "I have two free hours, what was
I meaning to do" has no answer.

**44. How long this will take to read.** *Readwise Reader, Pocket, Matter.*
`feed_items` carry a title and a source. Nothing carries length, so a reading
queue cannot be filtered to what fits the twenty minutes you actually have —
which is the only filter anybody uses.

**45. What you finished.** *Trakt, Goodreads, Beeminder.* Reading items are read
or unread; there is no record of having *completed* anything, so no year-end
answer to "what did I actually get through", and no way for the pile to teach
her what you abandon.

## K. Reaching her, and her reaching you

**46. Something you can print.** *Cozi, Sunsama, every family organiser.* There
is not one `@media print` rule in the stylesheet. The week on the fridge, the
packing list in a pocket, the emergency page in the drawer — the moments a
household actually needs the information are the moments there is no screen.

**47. A screen on the wall.** *Home Assistant dashboards, DAKboard.* Everything
in the UI assumes a session and a person at a keyboard. A read-only view at
arm's length — today, the weather, what is due — on an old tablet in the kitchen
is a different design, and the tailnet binding (D-27) already makes it reachable.

**48. Answering in the language you asked in.** *Every flagship assistant.* The
`translate` tool translates on request. Nothing detects that the message arrived
in Ukrainian and answers in it, and every fixed string in the UI is English.

**49. A long note, dictated.** *Otter, Granola, voice-first apps.* Voice notes
are transcribed (D-56) and become text. A dictated paragraph does not become a
draft, a record or a to-do — so speaking, which is the fastest input a person
has, ends in the slowest place.

**50. One thing said well, at the right moment.** *Sunsama, Reclaim, Bearable.*
Quiet hours decide *whether* to deliver (`policy.ts`) and the digest decides
*what*. Neither decides *when* within the day: a thing worth knowing before you
leave the house and a thing worth knowing at the end of the afternoon arrive
together at 07:30, and the second one is gone by the time it was useful.

---

## What this list suggests

**The store has outgrown the surfaces.** Five features shipped since D-55 are
invisible to search (#13); records cannot be queried, viewed, linked or imported
(#9–#12) despite holding exactly the data those questions need; two columns
already sitting in `todos` would answer "are your estimates any good" (#22).
Several of these are hours, not weeks — the data is there and nothing asks it.

**The product is strong on noticing and weak on forgetting.** She detects link
rot and keeps nothing (#1). She reads a photograph once and never again (#5).
She proposes memories through a gate and cannot be told she was wrong (#29). The
asymmetry runs one way throughout: getting information *in* is well built, and
correcting, retrieving or taking it *out* is not.

**"Everything is scoped to today" is a single design decision showing up eight
times.** The digest, the planner, the overdue sweep, the check-in, the briefing
— all one day wide. #21, #23, #25, #30, #32, #34, #45 and #50 are each a
consequence of it, and one horizon change would move all of them.

**The three nouns still hold, and this list is mostly *reach*.** Automate and
monitor are well covered; what recurs here is the owner not being able to get at
what she already knows — by query, by print, from a wall, in their own language,
or on the way out of the door.
