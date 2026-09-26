import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { RunReceipt } from '../activity/receipt.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertTransition, type TaskState } from '@cleo/shared';
import { WorkflowStore } from './workflows.js';
import { OverlayStore } from './overlays.js';

/**
 * The single writer (D-05, Concerns §9).
 *
 * This module holds the only `Database` handle in the process. Everything else asks
 * it. better-sqlite3 is synchronous, which makes "one writer" a property of the
 * driver rather than a discipline nobody remembers at 2 a.m.
 *
 * The state machine is enforced *here*, at the persistence boundary, not only in the
 * caller. A transition that never reaches disk cannot be relied on; a transition
 * that reaches disk without being checked is how an expired approval comes back to
 * life and sends the message anyway.
 */

export interface TaskRow {
  id: string;
  state: TaskState;
  source: string;
  payload: unknown;
  dedupeKey: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface TransitionRow {
  taskId: string;
  fromState: TaskState;
  toState: TaskState;
  reason: string | null;
  at: string;
}

export interface AuditEntry {
  taskId: string | null;
  action: string;
  detail: unknown;
}

export interface CreateTaskInput {
  source: string;
  payload: unknown;
  dedupeKey?: string;
}

export interface ConversationRow {
  id: string;
  title: string;
  surface: string;
  sessionKey: string;
  /** How many messages it holds — the list needs it and a second query would not. */
  messages: number;
  /**
   * The conversation this one was split from, until its first turn (D-72).
   *
   * Cleared once the fork has been spoken to, because that is what it is for:
   * while it is set, the model has not yet been told what came before.
   */
  forkedFrom: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRow {
  id: string;
  conversationId: string;
  role: string;
  text: string;
  meta: unknown;
  at: string;
}

/** One line of "what is happening right now", written down so a reload keeps it. */
export interface ActivityStep {
  at: string;
  text: string;
}

export interface ActivityRow {
  id: string;
  kind: string;
  label: string;
  state: 'running' | 'done' | 'failed';
  detail: string | null;
  /** What it produced: a tool name, a link id, a conversation id. */
  ref: string | null;
  steps: ActivityStep[];
  /** What it cost and why it ran that way. Null until it finishes. */
  receipt: RunReceipt | null;
  /** The task that raised it, so an approval can be shown beside its cause. */
  taskId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Migration {
  version: number;
  sql: string;
}

/**
 * A tracker as it sits on disk.
 *
 * Named rather than inlined once it grew past the fields a signature can carry
 * legibly — and because `TrackerBook` now has to spell out the same shape when
 * it saves one.
 */
export interface TrackerRow {
  id: string;
  kind: string;
  what: string;
  dueAt: string | null;
  satisfied: boolean;
  /** Held without being deleted. Drops out of `open()` and comes back (D-60). */
  paused: boolean;
  /** When it was satisfied or cancelled. Null while it is still live (D-65). */
  settledAt: string | null;
  /** How it ended: `satisfied`, `cancelled`, or null while it is still live. */
  outcome: string | null;
  lastValue: string | null;
  createdAt: string;
  firedAt: string | null;
  /** JSON `WatchSpec`. NULL is the original whole-page hash. */
  spec: string | null;
  lastCheckedAt: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  /** Steps before this watch reads. JSON, or null (ledger #144). */
  steps: string | null;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE tasks (
        id          TEXT PRIMARY KEY,
        state       TEXT NOT NULL,
        source      TEXT NOT NULL,
        payload     TEXT NOT NULL,
        dedupe_key  TEXT UNIQUE,
        attempts    INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX idx_tasks_state ON tasks(state);

      CREATE TABLE task_transitions (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        from_state TEXT NOT NULL,
        to_state   TEXT NOT NULL,
        reason     TEXT,
        at         TEXT NOT NULL
      );
      CREATE INDEX idx_transitions_task ON task_transitions(task_id);

      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Concerns §13: consequential actions go to a ledger the agent process
      -- cannot rewrite. Triggers make that structural rather than a convention.
      CREATE TABLE audit_ledger (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT,
        action  TEXT NOT NULL,
        detail  TEXT NOT NULL,
        at      TEXT NOT NULL
      );
      CREATE TRIGGER audit_ledger_no_update BEFORE UPDATE ON audit_ledger
        BEGIN SELECT RAISE(ABORT, 'audit_ledger is append-only'); END;
      CREATE TRIGGER audit_ledger_no_delete BEFORE DELETE ON audit_ledger
        BEGIN SELECT RAISE(ABORT, 'audit_ledger is append-only'); END;

      -- Ciphertext only. The plaintext never touches this file (D-39).
      CREATE TABLE secrets (
        name       TEXT PRIMARY KEY,
        ciphertext TEXT NOT NULL,
        set_at     TEXT NOT NULL
      );

      CREATE TABLE rejected_senders (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        channel  TEXT NOT NULL,
        sender   TEXT NOT NULL,
        at       TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE sessions (
        id                TEXT PRIMARY KEY,
        key               TEXT NOT NULL,
        claude_session_id TEXT,
        tokens_used       INTEGER NOT NULL DEFAULT 0,
        created_at        TEXT NOT NULL,
        last_used_at      TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_key ON sessions(key, last_used_at);

      -- Episodic recall: "what did we decide about the server move?"
      -- Full-text search is enough; embeddings are optional polish (Blueprint §4).
      CREATE VIRTUAL TABLE episodic USING fts5(
        title, body, kind UNINDEXED, at UNINDEXED, task_id UNINDEXED
      );
    `,
  },
  {
    version: 3,
    sql: `
      -- Dashboard sessions, so a service restart does not sign the owner out.
      -- The TOKEN is never stored: only its SHA-256, so a stolen database file
      -- still carries no live session with it (D-34).
      CREATE TABLE ui_sessions (
        token_hash TEXT PRIMARY KEY,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_ui_sessions_expiry ON ui_sessions(expires_at);
    `,
  },
  {
    version: 4,
    sql: `
      -- Quick links. Classification is advisory metadata; the url is the record,
      -- and it survives whether or not any model ever looked at it.
      CREATE TABLE links (
        id         TEXT PRIMARY KEY,
        url        TEXT NOT NULL UNIQUE,
        label      TEXT,
        title      TEXT NOT NULL,
        category   TEXT NOT NULL,
        service    TEXT NOT NULL,
        icon       TEXT NOT NULL,
        classified INTEGER NOT NULL DEFAULT 0,
        added_at   TEXT NOT NULL
      );
      CREATE INDEX idx_links_category ON links(category, added_at);
    `,
  },
  {
    version: 5,
    sql: `
      -- Tools the owner had generated (D-43). The spec IS the tool: it is
      -- re-registered at every boot, so a tool survives a restart the same way
      -- a skill does.
      CREATE TABLE generated_tools (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        language    TEXT NOT NULL,
        inputs      TEXT NOT NULL,
        code        TEXT NOT NULL,
        produces    TEXT NOT NULL,
        created_at  TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    sql: `
      -- Registered repositories agents may work in (D-44). Nothing becomes
      -- reachable by being on disk; it is in scope because the owner named it.
      CREATE TABLE projects (
        id       TEXT PRIMARY KEY,
        name     TEXT NOT NULL,
        root     TEXT NOT NULL UNIQUE,
        added_at TEXT NOT NULL
      );

      -- One run of a multi-agent workflow, and its steps.
      CREATE TABLE workflows (
        id         TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task       TEXT NOT NULL,
        state      TEXT NOT NULL,
        steps      TEXT NOT NULL,
        stopped_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_workflows_project ON workflows(project_id, created_at);
    `,
  },
  {
    version: 7,
    sql: `
      -- "Projects" meant two different things, so one of them had to give up the
      -- name. A registered repository with a crew of agents on it is a *repo*;
      -- a project is the workspace built around a piece of work, which may point
      -- at several repos. Two features with one name is one feature nobody finds.
      ALTER TABLE projects RENAME TO repos;
      ALTER TABLE workflows RENAME COLUMN project_id TO repo_id;

      -- The workspace. Everything below hangs off it.
      CREATE TABLE projects (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL UNIQUE,
        summary    TEXT NOT NULL DEFAULT '',
        state      TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- A project points at repos rather than owning them: the same repository
      -- can serve two projects, and deleting a project must not unregister it.
      CREATE TABLE project_repos (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        repo_id    TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
        PRIMARY KEY (project_id, repo_id)
      );

      -- The project's own store of what is known about it. Typed rows rather
      -- than a free-text blob, so the same "no prose smuggling channel" rule the
      -- extract boundary enforces holds for anything Cleopatra writes here.
      CREATE TABLE project_facts (
        id         TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind       TEXT NOT NULL,
        title      TEXT NOT NULL,
        body       TEXT NOT NULL,
        source     TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_project_facts ON project_facts(project_id, updated_at);

      -- A link may belong to a project. Null is the general link book.
      ALTER TABLE links ADD COLUMN project_id TEXT;

      -- Conversations, at last. A chat that is not written down is a chat that
      -- did not happen the moment the page reloads.
      CREATE TABLE conversations (
        id          TEXT PRIMARY KEY,
        title       TEXT NOT NULL,
        surface     TEXT NOT NULL,
        project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
        session_key TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX idx_conversations_recent ON conversations(updated_at DESC);

      CREATE TABLE messages (
        id              TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role            TEXT NOT NULL,
        text            TEXT NOT NULL,
        meta            TEXT,
        at              TEXT NOT NULL
      );
      CREATE INDEX idx_messages_conversation ON messages(conversation_id, at);

      -- Work that outlives the request that started it (and the tab that asked).
      -- Generating a tool takes minutes; a page reload must not be what decides
      -- whether it finishes.
      CREATE TABLE activities (
        id         TEXT PRIMARY KEY,
        kind       TEXT NOT NULL,
        label      TEXT NOT NULL,
        state      TEXT NOT NULL,
        detail     TEXT,
        ref        TEXT,
        project_id TEXT,
        steps      TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_activities_recent ON activities(updated_at DESC);
    `,
  },
  {
    version: 8,
    sql: `
      -- Tier-3 approvals (D-11, D-32). These lived in a Map and nothing read
      -- them back, so a decision raised at 22:00 was gone the moment the service
      -- bounced — and D-32's own reasoning is that a restart is a weekly event
      -- on this machine. The task was then stuck in awaiting_approval with
      -- nothing left alive that could resolve it.
      CREATE TABLE approvals (
        id                TEXT PRIMARY KEY,
        task_id           TEXT NOT NULL,
        claude_session_id TEXT,
        tool              TEXT NOT NULL,
        payload           TEXT NOT NULL,
        rationale         TEXT NOT NULL,
        status            TEXT NOT NULL,
        waking_elapsed_ms INTEGER NOT NULL DEFAULT 0,
        decided_reason    TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
      );
      CREATE INDEX idx_approvals_status ON approvals(status, created_at);
    `,
  },
  {
    version: 9,
    sql: `
      -- Tags the owner writes themselves (issue 4). The category is the model's
      -- one guess; a tag is the owner's own word and there can be several.
      --
      -- Added rather than backfilled: links already on disk are untagged, which
      -- is a true statement about them, and JSON '[]' is what the reader gets
      -- for a NULL anyway.
      ALTER TABLE links ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 10,
    sql: `
      -- Reminders, follow-ups and watches (D-47, D-49).
      --
      -- These lived in a Map and nothing read them back, so everything the owner
      -- asked to be reminded of vanished on the next restart — while the
      -- dashboard went on listing them. Exactly the bug D-47 was written about
      -- for approvals, never applied here, in the one place a workspace most has
      -- to be trusted: "tell me when this changes".
      CREATE TABLE trackers (
        id         TEXT PRIMARY KEY,
        kind       TEXT NOT NULL,
        what       TEXT NOT NULL,
        due_at     TEXT,
        satisfied  INTEGER NOT NULL DEFAULT 0,
        last_value TEXT,
        created_at TEXT NOT NULL,
        fired_at   TEXT
      );
      CREATE INDEX idx_trackers_open ON trackers(fired_at, satisfied, due_at);
    `,
  },
  {
    version: 11,
    sql: `
      -- Automations the owner writes (D-49). The five that shipped were
      -- hardcoded, so "every Monday at 9, summarise the week" was impossible —
      -- the automate pillar was a page you read rather than a thing you use.
      CREATE TABLE custom_jobs (
        name        TEXT PRIMARY KEY,
        expression  TEXT NOT NULL,
        prompt      TEXT NOT NULL,
        enabled     INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL,
        last_run_at TEXT,
        last_result TEXT
      );
    `,
  },
  {
    version: 12,
    sql: `
      -- What a watch is watching, and how it has been getting on (D-49).
      --
      -- A watch was a URL and a hash: it fired on a rotating advert and on a
      -- footer year, while "tell me when it drops below 40" could not be
      -- expressed at all. The spec column carries the condition; NULL means the
      -- original whole-page hash, which is what every existing row is.
      ALTER TABLE trackers ADD COLUMN spec TEXT;

      -- Health. A watch that has been 404ing for three weeks reads exactly like
      -- one where nothing has happened, which is the worst failure a monitor can
      -- have: it is silent either way.
      ALTER TABLE trackers ADD COLUMN last_checked_at TEXT;
      ALTER TABLE trackers ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE trackers ADD COLUMN last_error TEXT;

      -- Every check, so a watch can be trusted rather than believed. "It
      -- changed" with no record of when, or how often, is one bit.
      CREATE TABLE watch_checks (
        id         TEXT PRIMARY KEY,
        tracker_id TEXT NOT NULL,
        at         TEXT NOT NULL,
        -- unchanged | fired | failed
        outcome    TEXT NOT NULL,
        detail     TEXT,
        FOREIGN KEY (tracker_id) REFERENCES trackers(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_watch_checks ON watch_checks(tracker_id, at DESC);
    `,
  },
  {
    version: 13,
    sql: `
      -- HTTP endpoints the owner registered, callable by name (D-49).
      --
      -- The tool takes a name, never a URL, and that is the security design:
      -- fetch_page can already GET anything, so what is new is a method other
      -- than GET. Binding writes to a table the owner wrote is what stops an
      -- unrestricted POST tool from being a confused deputy with a socket.
      CREATE TABLE endpoints (
        name        TEXT PRIMARY KEY,
        url         TEXT NOT NULL,
        method      TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at  TEXT NOT NULL
      );
    `,
  },
  {
    version: 14,
    sql: `
      -- Notifications waiting for quiet hours to end (D-19, D-49).
      --
      -- A table rather than a queue in memory, for the reason D-47 gives about
      -- approvals and followups.ts repeats about trackers: this machine restarts
      -- weekly, and "you were not woken up" is only a service if the message
      -- still arrives afterwards. Held in memory it would become "you were never
      -- told", which is a bug.
      CREATE TABLE held_notifications (
        id        TEXT PRIMARY KEY,
        kind      TEXT NOT NULL,
        text      TEXT NOT NULL,
        reason    TEXT NOT NULL,
        held_at   TEXT NOT NULL
      );
      CREATE INDEX idx_held_notifications ON held_notifications(held_at);
    `,
  },
  {
    version: 15,
    sql: `
      -- What a run cost, and why it ran the way it did (D-08, D-49).
      --
      -- Three complaints with one cause: the router picked a model on rules
      -- nobody could see, the CLI reported a cost that was recorded and never
      -- shown, and every early stop surfaced as "failed" whether it was denied,
      -- out of turns, or unable to reach a provider. Nothing wrote down what
      -- happened, so nothing could say it afterwards.
      ALTER TABLE activities ADD COLUMN receipt TEXT;

      -- Which task raised this activity, so an approval can be shown next to the
      -- work that asked for it. Approving is easier when you know what for.
      ALTER TABLE activities ADD COLUMN task_id TEXT;
      CREATE INDEX idx_activities_task ON activities(task_id);
    `,
  },
  {
    version: 16,
    sql: `
      -- The digest, kept (D-49).
      --
      -- It was composed each morning, thrown at Telegram, and forgotten. A
      -- message you scrolled past at 07:30 is not a record: "what did she tell
      -- me on Tuesday" had no answer, and the quiet mornings — the ones that
      -- prove the monitoring is working rather than merely silent — left no
      -- trace at all.
      CREATE TABLE digests (
        id        TEXT PRIMARY KEY,
        at        TEXT NOT NULL,
        -- JSON DigestItem[]. Empty on a quiet morning, which is a real outcome.
        items     TEXT NOT NULL,
        footer    TEXT NOT NULL,
        quiet     INTEGER NOT NULL DEFAULT 0,
        delivered INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX idx_digests_at ON digests(at DESC);
    `,
  },
  {
    version: 17,
    sql: `
      -- Where an automation's answer goes (D-49).
      --
      -- It went to the chat channels and nowhere else, which is right for "three
      -- things are due" and wrong for anything you would want to keep: a weekly
      -- summary that exists only as a Telegram message is one you cannot search,
      -- diff, or open next month. 'notify' is the old behaviour and the default.
      ALTER TABLE custom_jobs ADD COLUMN deliver TEXT NOT NULL DEFAULT 'notify';
    `,
  },
  {
    version: 18,
    sql: `
      -- The narration, kept past the end of the run (D-50).
      --
      -- \`activities.steps\` is the live card and is deliberately cleared when a
      -- run settles, so the finished card reads as one sentence rather than as a
      -- log competing with its own outcome. That was right about the card and
      -- wrong about the record: a job that failed at 04:12 left one line of
      -- detail and no trace of what it had been doing, and the moment you most
      -- want the story is the moment it had already been dropped.
      --
      -- A separate table rather than a second column, because the card wants the
      -- last forty and the journal wants all of them. One JSON blob cannot be
      -- both without the card paying for the journal's size on every read.
      CREATE TABLE activity_journal (
        activity_id TEXT NOT NULL,
        seq         INTEGER NOT NULL,
        at          TEXT NOT NULL,
        text        TEXT NOT NULL,
        PRIMARY KEY (activity_id, seq)
      );
      CREATE INDEX idx_journal_at ON activity_journal(at);
    `,
  },
  {
    version: 19,
    sql: `
      -- Holding a tracker, and ending one honestly (D-60).
      --
      -- A tracker had two states, and both of the owner's real intentions
      -- collapsed into one of them. A watch could be deleted and not held, so a
      -- site down for a week meant deleting and remembering to recreate it. And
      -- the row's single × called \`satisfy()\`, recording "the thing happened"
      -- whether the owner meant that or "never mind" — which is the one
      -- distinction a follow-up exists to make.
      ALTER TABLE trackers ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE trackers ADD COLUMN outcome TEXT;
    `,
  },
  {
    version: 20,
    sql: `
      -- Whether a kept link still goes anywhere (D-60).
      --
      -- Links were filed and never looked at again, so the place the owner
      -- keeps addresses slowly filled with ones that 404. NULL means never
      -- checked, which is every link written before this and is not a fault.
      ALTER TABLE links ADD COLUMN last_checked_at TEXT;
      ALTER TABLE links ADD COLUMN reachable INTEGER;
    `,
  },
  {
    version: 21,
    sql: `
      -- Work that runs once, at a time (D-60).
      --
      -- Automations were recurring only, and a reminder merely notifies — so
      -- "draft the summary at 5pm today" had nowhere to live. Blueprint §10
      -- names one-off, recurring and monitoring jobs as the three shapes; this
      -- is the one that was missing. NULL means recurring, which is every
      -- automation written before this.
      ALTER TABLE custom_jobs ADD COLUMN run_at TEXT;
    `,
  },
  {
    version: 22,
    sql: `
      -- When a watch may look, and how often (D-62).
      --
      -- A watch had one setting: the global sweep, forever. NULL in both means
      -- exactly the old behaviour, which is every watch written before this.
      ALTER TABLE trackers ADD COLUMN watch_hours TEXT;
      ALTER TABLE trackers ADD COLUMN watch_every_minutes INTEGER;
    `,
  },
  {
    version: 23,
    sql: `
      -- Whether a registered endpoint still answers (D-62).
      --
      -- Links got this in D-60 and endpoints did not, though the failure is
      -- worse: a dead link is a click that goes nowhere, a dead endpoint is a
      -- run that fails halfway through doing something. NULL is never checked.
      ALTER TABLE endpoints ADD COLUMN last_checked_at TEXT;
      ALTER TABLE endpoints ADD COLUMN reachable INTEGER;
    `,
  },
  {
    version: 24,
    sql: `
      -- Which channel an automation's answer goes to (D-62).
      --
      -- Every notification went to every running adapter, so the noisy hourly
      -- one you want on Discord and not on your phone had two settings:
      -- everywhere, or off. NULL means everywhere, which is the old behaviour.
      ALTER TABLE custom_jobs ADD COLUMN channel TEXT;
    `,
  },
  {
    version: 25,
    sql: `
      -- Which channel a watch's alert goes to (D-64).
      --
      -- Automations got this in D-62 and watches did not, which is the
      -- "guard applied to some of its callers" shape: the noisy watch you want
      -- on Discord and not on your phone had two settings, everywhere or off.
      -- NULL means everywhere, which is every watch written before this.
      ALTER TABLE trackers ADD COLUMN channel TEXT;
    `,
  },
  {
    version: 26,
    sql: `
      -- What an automation has said, not only what it said last (D-64).
      --
      -- custom_jobs.last_result is one slot, overwritten every run - so a
      -- weekly summary could be compared with nothing, and "has this been
      -- getting shorter" had no answer. Bounded by the same retention the
      -- journal uses; this is a record to glance back over, not an archive.
      CREATE TABLE automation_runs (
        id      TEXT PRIMARY KEY,
        name    TEXT NOT NULL,
        at      TEXT NOT NULL,
        result  TEXT NOT NULL
      );
      CREATE INDEX idx_automation_runs ON automation_runs(name, at DESC);
    `,
  },
  {
    version: 27,
    sql: `
      -- When a tracker was settled (D-65).
      --
      -- D-64 added satisfied-versus-cancelled and never recorded the moment,
      -- so the Settled list fell back to the creation date and showed it as
      -- when the thing ended. A follow-up made three weeks ago and marked done
      -- this morning read as three weeks old.
      ALTER TABLE trackers ADD COLUMN settled_at TEXT;
    `,
  },
  {
    version: 28,
    sql: `
      -- "Less of this" on a morning item (D-72).
      --
      -- weighTopics() and suppressedTopics() were written, tested, and imported
      -- by nothing: the arithmetic for a curate-for-tomorrow loop with no way
      -- to give it a signal. D-70 gave the digest per-source switches; this is
      -- the finer grain the blueprint actually named.
      CREATE TABLE digest_feedback (
        id     TEXT PRIMARY KEY,
        topic  TEXT NOT NULL,
        signal INTEGER NOT NULL,
        at     TEXT NOT NULL
      );
      CREATE INDEX idx_digest_feedback ON digest_feedback(at DESC);
    `,
  },
  {
    version: 29,
    sql: `
      -- Forking a conversation (D-72).
      --
      -- Holds the id of the conversation this one was split from, and is
      -- CLEARED the first time the fork is spoken to. That is not tidiness: it
      -- is the flag that says "this fork has never had a turn of its own, so
      -- the model has not been told what came before". Once it has been told,
      -- the flag has done its job and clearing it is what stops the transcript
      -- being replayed a second time.
      --
      -- The provenance survives in the fork's title and in the audit ledger,
      -- which are where a person looks for it.
      ALTER TABLE conversations ADD COLUMN forked_from TEXT;
    `,
  },
  {
    version: 30,
    sql: `
      -- Coming back with options rather than a decision (D-72, Blueprint §10).
      --
      -- Not an approval. D-11 approvals are binary and about permission — this
      -- exact payload, yes or no. A shortlist is about preference: several
      -- things are all allowed and only the owner knows which. Sharing the
      -- table would have made "pick the second one" into three approvals, two
      -- of which have to be denied.
      --
      -- The options are JSON because they arrive validated through
      -- OptionsExtract and are never queried by field. claude_session_id is
      -- what lets the choice go back to the run that did the legwork, the same
      -- way D-32 resumes an approval.
      CREATE TABLE option_sets (
        id                TEXT PRIMARY KEY,
        question          TEXT NOT NULL,
        options           TEXT NOT NULL,
        chosen            INTEGER,
        declined          INTEGER NOT NULL DEFAULT 0,
        claude_session_id TEXT,
        task_id           TEXT,
        created_at        TEXT NOT NULL,
        decided_at        TEXT
      );
      CREATE INDEX idx_option_sets_recent ON option_sets(created_at DESC);
    `,
  },
  {
    version: 31,
    sql: `
      -- A list of open work (ledger #132).
      --
      -- Reminders, follow-ups and watches are three shapes of "check this
      -- later" and none of them is "a thing I have to do": a reminder fires
      -- once whether or not it happened, and neither carries a priority or
      -- survives being missed.
      --
      -- Called todos, not tasks. The tasks table is agent runs and has been
      -- since migration 1; two things called tasks is how the wrong one gets
      -- read. This one belongs to the owner.
      CREATE TABLE todos (
        id                TEXT PRIMARY KEY,
        title             TEXT NOT NULL,
        notes             TEXT NOT NULL DEFAULT '',
        priority          TEXT NOT NULL DEFAULT 'should',
        due_at            TEXT,
        estimate_minutes  INTEGER,
        status            TEXT NOT NULL DEFAULT 'open',
        project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
        created_at        TEXT NOT NULL,
        completed_at      TEXT
      );
      -- The two reads that happen constantly: what is still open, and what is
      -- past its date.
      CREATE INDEX idx_todos_open ON todos(status, due_at);
    `,
  },
  {
    version: 32,
    sql: `
      -- Habits: a thing that should happen most days, at roughly a time
      -- (ledger #134).
      --
      -- Not a recurring reminder, which fires at 12:30 whether or not you are
      -- in a meeting. A habit carries the time it prefers and permission to
      -- move, which is the entire difference and the reason it needs a row of
      -- its own rather than a flag on todos.
      --
      -- days is a 7-character mask, Sunday first: "0111110" is weekdays.
      CREATE TABLE habits (
        id           TEXT PRIMARY KEY,
        title        TEXT NOT NULL,
        minutes      INTEGER NOT NULL,
        preferred_at INTEGER,
        days         TEXT NOT NULL DEFAULT '1111111',
        active       INTEGER NOT NULL DEFAULT 1,
        created_at   TEXT NOT NULL
      );
    `,
  },
  {
    version: 33,
    sql: `
      -- Meaning, alongside the literal match (ledger #109).
      --
      -- One row per indexed thing, keyed by what it is and which one — so
      -- re-indexing replaces rather than accumulating, and a deleted document
      -- can be forgotten by the same key.
      --
      -- The vector is a Float32 BLOB. Float32 is plenty for a similarity
      -- comparison and halves what the file carries; a full scan over a
      -- single owner's corpus is milliseconds, so there is no index format
      -- here to rebuild or corrupt.
      CREATE TABLE embeddings (
        kind       TEXT NOT NULL,
        ref        TEXT NOT NULL,
        text       TEXT NOT NULL,
        vec        BLOB NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (kind, ref)
      );
    `,
  },
  {
    version: 34,
    sql: `
      -- The passage, not the page (ledger #116, #117).
      --
      -- box and last_shown_at are the Leitner schedule: a passage kept again
      -- moves up a box and waits longer, and past the last interval it stops
      -- on its own. retired means "stop showing me" and never "forget it",
      -- which is why the text is still here.
      CREATE TABLE highlights (
        id            TEXT PRIMARY KEY,
        source_kind   TEXT NOT NULL,
        source_ref    TEXT NOT NULL,
        text          TEXT NOT NULL,
        note          TEXT NOT NULL DEFAULT '',
        box           INTEGER NOT NULL DEFAULT 0,
        retired       INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL,
        last_shown_at TEXT
      );
      CREATE INDEX idx_highlights_source ON highlights(source_kind, source_ref);
    `,
  },
  {
    version: 35,
    sql: `
      -- A question worth asking twice (ledger #114).
      --
      -- Every search was retyped: "everything touching this project in the
      -- last month" was reconstructed each time rather than being a thing that
      -- exists. Kinds and the day window are stored beside the text because a
      -- saved query without its filters is not the same query.
      CREATE TABLE saved_queries (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        query      TEXT NOT NULL,
        kinds      TEXT NOT NULL DEFAULT '',
        days       INTEGER,
        created_at TEXT NOT NULL,
        used_at    TEXT
      );
    `,
  },
  {
    version: 36,
    sql: `
      -- A run asking for one fact (ledger #128).
      --
      -- Not an approval (permission, D-11) and not a shortlist (preference,
      -- D-72). The answer space is open, which is why suggestions are stored
      -- separately from the answer and are never binding.
      --
      -- declined is how "I would rather not say" ends the wait: without it a
      -- run stays blocked for ever on a question the owner has decided not to
      -- answer.
      CREATE TABLE questions (
        id                TEXT PRIMARY KEY,
        question          TEXT NOT NULL,
        suggestions       TEXT NOT NULL DEFAULT '[]',
        answer            TEXT,
        declined          INTEGER NOT NULL DEFAULT 0,
        claude_session_id TEXT,
        task_id           TEXT,
        created_at        TEXT NOT NULL,
        answered_at       TEXT
      );
      CREATE INDEX idx_questions_recent ON questions(created_at DESC);
    `,
  },
  {
    version: 37,
    sql: `
      -- How the owner is doing (ledger #147-150).
      --
      -- She tracked everything about herself and nothing about the person she
      -- works for. One row per day, keyed by the day, because answering twice
      -- is a correction rather than a second data point — appending both would
      -- weight that day double in every average.
      --
      -- Streaks and the weekly reflection are derived from these rows rather
      -- than stored, so they cannot drift out of agreement with them.
      CREATE TABLE checkins (
        day    TEXT PRIMARY KEY,
        mood   INTEGER,
        energy INTEGER,
        note   TEXT NOT NULL DEFAULT '',
        at     TEXT NOT NULL
      );
    `,
  },
  {
    version: 38,
    sql: `
      -- What to do when an automation fails, and what to run after it
      -- (ledger #152, #153).
      --
      -- A failed automation was reported and that was all: it could not
      -- escalate, fall back, or stop itself after failing all week. And every
      -- automation was a leaf, so shared steps were copied between them and
      -- drifted apart.
      --
      -- on_failure: 'notify' (the old behaviour and still the default),
      -- 'pause' (stop after repeated failure), or 'run:<name>' (a fallback).
      -- then_run names an automation to run when this one succeeds.
      ALTER TABLE custom_jobs ADD COLUMN on_failure TEXT NOT NULL DEFAULT 'notify';
      ALTER TABLE custom_jobs ADD COLUMN then_run TEXT;
      ALTER TABLE custom_jobs ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 39,
    sql: `
      -- More than one briefing (ledger #146).
      --
      -- There was the morning digest, at one time, about everything. A weekly
      -- review, an end-of-day summary and a per-topic briefing all had to be
      -- that same message or nothing at all.
      --
      -- sources is a comma-separated list of what a briefing draws on, so two
      -- briefings can be about different things rather than the same message
      -- sent twice.
      CREATE TABLE briefings (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        expression  TEXT NOT NULL,
        sources     TEXT NOT NULL DEFAULT '',
        channel     TEXT,
        enabled     INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL,
        last_sent_at TEXT
      );
    `,
  },
  {
    version: 40,
    sql: `
      -- Facts that can stop being true (ledger #110, #111).
      --
      -- Memory was a document per subject, rewritten in place: nothing
      -- expired, so last year's job was asserted as current, and nothing
      -- linked, so "who else works there" was unanswerable.
      --
      -- valid_until closes a fact rather than deleting it. What was true last
      -- year is exactly what makes last year's notes readable.
      CREATE TABLE facts (
        id          TEXT PRIMARY KEY,
        subject     TEXT NOT NULL,
        relation    TEXT NOT NULL,
        object      TEXT NOT NULL,
        valid_from  TEXT NOT NULL,
        valid_until TEXT,
        source      TEXT NOT NULL DEFAULT 'owner'
      );
      -- The two directions the graph is walked: about a subject, and what
      -- points at a thing.
      CREATE INDEX idx_facts_subject ON facts(subject);
      CREATE INDEX idx_facts_object ON facts(object);
    `,
  },
  {
    version: 41,
    sql: `
      -- The text inside the documents worth searching (ledger #121).
      --
      -- Library search covers only formats that are already text, for a good
      -- reason recorded in library.ts: parsing a PDF on every keystroke is a
      -- different thing wearing the same name. So the parsing happens once, in
      -- the background, and search reads the result.
      --
      -- Keyed by path, with the size and mtime it was extracted from, so a
      -- file that has changed is re-read and one that has not is skipped.
      CREATE TABLE document_text (
        path       TEXT PRIMARY KEY,
        text       TEXT NOT NULL,
        bytes      INTEGER NOT NULL,
        modified   TEXT NOT NULL,
        indexed_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 42,
    sql: `
      -- Somewhere to read the feeds she already watches (ledger #120).
      --
      -- A feed watch parsed the entries, said "three new items", and threw
      -- them away — so the alert named something the owner then had to go and
      -- find. Titles and links only, which is what the notification already
      -- quotes and the established line for this boundary (Concerns §2).
      CREATE TABLE feed_items (
        id         TEXT PRIMARY KEY,
        tracker_id TEXT NOT NULL,
        entry_id   TEXT NOT NULL,
        title      TEXT NOT NULL,
        url        TEXT,
        seen_at    TEXT NOT NULL,
        read_at    TEXT,
        UNIQUE (tracker_id, entry_id)
      );
      CREATE INDEX idx_feed_items_unread ON feed_items(read_at, seen_at DESC);
    `,
  },
  {
    version: 43,
    sql: `
      -- Steps to take before a watch reads (ledger #144).
      --
      -- A page behind a cookie banner or a collapsed section could not be
      -- watched at all. JSON, and only two verbs — click something, wait a
      -- moment. There is deliberately no way to type into a field, because
      -- that is the shape a password takes and D-24 says the browser is never
      -- authenticated.
      ALTER TABLE trackers ADD COLUMN steps TEXT;
    `,
  },
  {
    version: 44,
    sql: `
      -- Seeing a long run before it spends the time (ledger #123).
      --
      -- A long task was agreed in a sentence and then ran: no way to see what
      -- it intended, cut a branch that was wrong, or add the source it had not
      -- thought of. Twenty minutes built on a misunderstanding is twenty
      -- minutes spent confirming it.
      --
      -- Not an approval (permission, D-11), not a shortlist (preference,
      -- D-72), not a question (a missing fact, #128). This is direction, and
      -- it is asked while changing it is still free.
      CREATE TABLE plans (
        id                TEXT PRIMARY KEY,
        goal              TEXT NOT NULL,
        steps             TEXT NOT NULL,
        status            TEXT NOT NULL DEFAULT 'proposed',
        claude_session_id TEXT,
        task_id           TEXT,
        created_at        TEXT NOT NULL,
        decided_at        TEXT
      );
      CREATE INDEX idx_plans_recent ON plans(created_at DESC);
    `,
  },
  {
    version: 45,
    sql: `
      -- Things with a shape (D-78, ledger #209).
      --
      -- Memory is a document per subject with a fact graph threaded through
      -- it, which is right for what is *known* and wrong for what is *owned*:
      -- prose cannot be queried, and "which appliances are out of warranty",
      -- "who have I not spoken to since spring" and "what renews this month"
      -- are three shapes of one question that is trivial once a record has
      -- fields.
      --
      -- fields is JSON because the shape lives in shared/records.ts, where the
      -- dashboard reads the same definition the gateway validates against. It
      -- is never queried by field: a personal store is hundreds of rows, so
      -- the sweeps scan, and an index here would be ceremony.
      CREATE TABLE records (
        id         TEXT PRIMARY KEY,
        type       TEXT NOT NULL,
        name       TEXT NOT NULL,
        fields     TEXT NOT NULL DEFAULT '{}',
        -- Archived rather than deleted: last year's passport is exactly what
        -- makes last year's paperwork legible, and the sweeps skip it.
        archived   INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_records_type ON records(type, archived);
    `,
  },
  {
    version: 46,
    sql: `
      -- What the watch actually saw, not only that it saw something (D-80).
      --
      -- The state has been computed on every check since the spec modes
      -- arrived and written to one slot on the tracker, overwritten each
      -- sweep. So a price watch knew what the price is and had never once
      -- known what the price *was* — and "is this a good price" is the only
      -- question anybody has about a price.
      --
      -- Safe to keep, and safe to draw, because a state is a number or a
      -- fingerprint and never page text (Concerns §2). That is also why this
      -- cannot diff two snapshots and is not meant to: keeping the text to
      -- diff would be building the store that boundary exists to prevent.
      --
      -- NULL on every row written before this, which is not a fault: those
      -- checks happened and their outcome is still the record of them.
      ALTER TABLE watch_checks ADD COLUMN state TEXT;
    `,
  },
  {
    version: 47,
    sql: `
      -- What one automation may do, and how hard it may think (D-81).
      --
      -- Budgets are global and blast radius is per-profile; neither is per
      -- job. So the hourly watch-summary and the monthly deep review are
      -- given identical licence, and the only cost control in the product is
      -- auto-pause — which fires on nobody reading the output rather than on
      -- anything being expensive.
      --
      -- JSON, holding an effort ceiling and a tool narrowing. Both are
      -- NARROWING ONLY: resolveRunOptions intersects them with the profile,
      -- so nothing here can widen what a run may reach past the D-02
      -- boundary. A guardrail that could grant a capability would be a
      -- permission system with a text box.
      --
      -- NULL means the old behaviour, which is every automation to date.
      ALTER TABLE custom_jobs ADD COLUMN guardrails TEXT;
    `,
  },
  {
    version: 48,
    sql: `
      -- What an automation used to say (D-82, ledger #230).
      --
      -- automation_runs keeps what a job *produced*, going back a month. What
      -- it *was* has only ever existed in one row, overwritten on every edit —
      -- so an automation changed three weeks ago and behaving oddly now has no
      -- history to consult, and "what did I change" is a question with no
      -- answer anywhere in the product.
      --
      -- One row per version, written before the change rather than after: the
      -- row records the state being replaced, so the newest version row is the
      -- previous configuration and the live one is in custom_jobs. That is the
      -- ordering that makes a restore trivial and an off-by-one impossible.
      CREATE TABLE custom_job_versions (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        at         TEXT NOT NULL,
        expression TEXT NOT NULL,
        prompt     TEXT NOT NULL,
        guardrails TEXT,
        -- Free text from the owner or the route: "renamed", "paused", the
        -- reason it changed. Never shown to a model.
        note       TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX idx_job_versions ON custom_job_versions(name, at DESC);
    `,
  },
  {
    version: 49,
    sql: `
      -- Named ways of working (D-90, ledger #246).
      --
      -- The standing instructions that are true for a whole class of
      -- conversation and tedious to repeat: "amounts in GBP, never round",
      -- "I fly from Lviv". Every frontier product has these, and what they buy
      -- is not capability — it is not having to say the same thing every time.
      --
      -- A persona is PREFERENCE. The profile is PERMISSION, is chosen from
      -- what the message is, and is deliberately not something the owner sets
      -- (D-02). So there is no profile column here and there never will be:
      -- a persona that could widen a run would be a profile with a friendly
      -- name, and the whole security model is that those are different things.
      CREATE TABLE personas (
        id           TEXT PRIMARY KEY,
        label        TEXT NOT NULL,
        instructions TEXT NOT NULL DEFAULT '',
        -- JSON: an optional tool narrowing and an effort ceiling. Read through
        -- a validator; anything unreadable means "no persona", which is the
        -- behaviour every conversation had before this existed.
        narrowing    TEXT,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
    `,
  },
  {
    version: 50,
    sql: `
      -- What runs next, and on what condition (D-92, ledger #250).
      --
      -- then_run names one job to run afterwards and on_failure names a
      -- fallback. Between the two there is no *choice*: "if the sweep found
      -- something, write it up; otherwise do nothing" is the shape of most
      -- useful chains and could not be expressed at all.
      --
      -- JSON, at most six rules, evaluated in the order written. Deliberately
      -- not an expression language: a chain nobody can read at a glance is a
      -- program, and this is not a place for one.
      --
      -- NULL means "use then_run", which is every automation to date.
      ALTER TABLE custom_jobs ADD COLUMN branches TEXT;
    `,
  },
  {
    version: 51,
    sql: `
      -- A draft that survives the turn that made it (D-99, ledger #258).
      --
      -- Every long piece Cleo has written until now came back whole, once, in a
      -- chat bubble. Revising it meant asking again and getting the whole thing
      -- again, then reading two versions against each other to find the three
      -- sentences that moved — which is more work than making the edit by hand,
      -- which is why nobody did it and why long pieces were written elsewhere.
      --
      -- The document is the row; the history is the other table. Kept in the
      -- store rather than as a Library file because the *versions* are the
      -- feature, and a folder of near-identical markdown files is not a history
      -- anybody reads.
      CREATE TABLE drafts (
        id         TEXT PRIMARY KEY,
        title      TEXT NOT NULL,
        text       TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- One row per version, written *before* the change — so the newest
      -- version row is the previous text and the live one is in drafts. The
      -- same ordering as custom_job_versions (D-82), for the same reason: it
      -- makes a restore trivial and an off-by-one impossible.
      CREATE TABLE draft_versions (
        id       TEXT PRIMARY KEY,
        draft_id TEXT NOT NULL,
        at       TEXT NOT NULL,
        text     TEXT NOT NULL,
        -- What was asked for, in the owner's words or the route's. Never shown
        -- to a model: it is a label on a version, not an instruction.
        note     TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX idx_draft_versions ON draft_versions(draft_id, at DESC);
    `,
  },
  {
    version: 52,
    sql: `
      -- Which pages a run actually opened (D-100, ledger #259).
      --
      -- Written by fetch_page and browse_page as they run, on the host, where
      -- no page's text can reach. That provenance is the whole value: a report
      -- is prose written by a profile reading the open web, and this is a
      -- record made somewhere that prose cannot influence. Holding one against
      -- the other is arithmetic, and it catches the one failure a model cannot
      -- report about itself — a citation to a page it never opened.
      CREATE TABLE page_reads (
        id      TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        url     TEXT NOT NULL,
        title   TEXT NOT NULL DEFAULT '',
        at      TEXT NOT NULL
      );
      CREATE INDEX idx_page_reads ON page_reads(task_id, at);

      -- What a draft was built from, when it was built from anything (D-100).
      --
      -- NULL for a draft somebody typed. A non-null value means the text is
      -- derived from untrusted pages, and D-02 then decides which profile may
      -- be handed it: a revision of a sourced draft runs where the reading ran,
      -- never anywhere that can act on this machine.
      ALTER TABLE drafts ADD COLUMN sources TEXT;
    `,
  },
  {
    version: 53,
    sql: `
      -- Kinds of record the owner invented (D-103, ledger #266).
      --
      -- D-78 fixed the set at seven and was right about the first move: a type
      -- nobody has filled in is a form. Ten types later the argument has been
      -- won and the ceiling is what is wrong -- "plant", "client", "bike part"
      -- each needed a code change and a release, so none of them happened.
      --
      -- The built-ins stay in code. These sit beside them and can never take a
      -- built-in's id, because a custom person type would shadow the one the
      -- keep-in-touch sweep reads and the sweep would simply go quiet.
      CREATE TABLE record_types (
        id         TEXT PRIMARY KEY,
        label      TEXT NOT NULL,
        plural     TEXT NOT NULL,
        about      TEXT NOT NULL DEFAULT '',
        -- The field list as JSON, empty string when unset. Validated before it
        -- lands, where an expiry flag on a non-date field is refused --
        -- that flag is read as a date by every sweep in the product.
        fields     TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 54,
    sql: `
      -- A question kept, so it can be asked again (D-104, ledger #268).
      --
      -- saved_queries is for *search* -- a phrase across fifteen kinds. This is
      -- a filter over records: kind, field, operator, value. The list you want
      -- on Monday is the list you want every Monday, and re-deriving it by hand
      -- is how a structured store degrades back into a filing cabinet.
      CREATE TABLE record_views (
        id      TEXT PRIMARY KEY,
        name    TEXT NOT NULL,
        type    TEXT,
        clauses TEXT NOT NULL DEFAULT '',
        at      TEXT NOT NULL,
        used_at TEXT
      );

      -- One record pointing at another (D-105, ledger #269).
      --
      -- Notes have linked since D-97; records did not. The appliance, its
      -- warranty document and the shop it came from were three rows with no
      -- edge between them, so the appliance could not show you its paperwork.
      --
      -- A table rather than a field, because the edge is read from both ends:
      -- the document wants to say which appliance it belongs to just as much.
      CREATE TABLE record_links (
        id      TEXT PRIMARY KEY,
        from_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        to_id   TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        -- What the edge means, in the owner's words: "warranty", "bought from".
        label   TEXT NOT NULL DEFAULT '',
        at      TEXT NOT NULL,
        UNIQUE (from_id, to_id)
      );
      CREATE INDEX idx_record_links_to ON record_links(to_id);
    `,
  },
  {
    version: 55,
    sql: `
      -- A copy of the page, kept (D-109, ledger #273).
      --
      -- Link rot has been *detected* since D-60: links.reachable and
      -- last_checked_at. Nothing was ever kept, so the one moment an archive
      -- pays for itself -- the page you saved is gone -- is the exact moment
      -- Cleo has nothing to show you.
      --
      -- THIS TABLE HOLDS UNTRUSTED PAGE TEXT. It is display-only: no MCP tool
      -- reads it, it is deliberately absent from search, and nothing composes
      -- it into a prompt. Concerns 2 permits text to exist on the host -- the
      -- rule is that it must never reach a profile that can act on this
      -- machine -- and the way that rule is kept here is that there is no path
      -- from a run to this table at all.
      CREATE TABLE link_snapshots (
        link_id TEXT PRIMARY KEY REFERENCES links(id) ON DELETE CASCADE,
        title   TEXT NOT NULL DEFAULT '',
        text    TEXT NOT NULL,
        words   INTEGER NOT NULL DEFAULT 0,
        at      TEXT NOT NULL
      );
    `,
  },
  {
    version: 56,
    sql: `
      -- The paperwork that belongs to a thing (D-113, ledger #278).
      --
      -- records.fields holds strings. The warranty PDF for the appliance, the
      -- photo of the serial plate, the receipt -- all of them live in the
      -- Library, unconnected to the record they are about, so the appliance's
      -- own page cannot show you its paperwork.
      --
      -- A path rather than a copy: the file stays where the Library put it, and
      -- one document can belong to two records without being duplicated.
      CREATE TABLE record_files (
        id        TEXT PRIMARY KEY,
        record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        source    TEXT NOT NULL,
        path      TEXT NOT NULL,
        at        TEXT NOT NULL,
        UNIQUE (record_id, source, path)
      );
    `,
  },
  {
    version: 57,
    sql: `
      -- When you meant to do it, as distinct from when it is due (D-124).
      --
      -- due_at was one date doing two jobs. A tax return due on the 31st that
      -- you intend to sit down with on the 12th is two different facts, and
      -- collapsing them is why every to-do list eventually shows a wall of
      -- things "due today" that are not.
      --
      -- NULL means the old behaviour, which is every to-do to date: no day
      -- chosen, so the due date stands in for one.
      ALTER TABLE todos ADD COLUMN do_on TEXT;
    `,
  },
  {
    version: 58,
    sql: `
      -- Not now (D-126, ledger #290).
      --
      -- Watches snooze and reminders snooze; nothing the digest raised could.
      -- "Your passport expires in 60 days" arrived every morning for sixty
      -- mornings, which is how a person learns to skim the one message that
      -- mattered. digest_feedback's "less of this" is a permanent judgement
      -- about a subject; "not this week" is a different thing entirely.
      --
      -- The until column is the last silent day, and it is NOT NULL on purpose:
      -- a suppression with no end is a deletion the owner did not know they
      -- were making, and the thing snoozed in March is the thing needed in June.
      CREATE TABLE digest_snoozes (
        topic TEXT PRIMARY KEY,
        until TEXT NOT NULL,
        at    TEXT NOT NULL
      );

      -- Being told she is wrong, after the fact (D-128, ledger #292).
      --
      -- Memory writes go through an approval gate (D-06), which controls what
      -- goes IN. There was no path for "that is wrong" afterwards and no record
      -- of corrections -- so the same wrong thing could be proposed again next
      -- week and approved again by a tired person.
      CREATE TABLE corrections (
        id      TEXT PRIMARY KEY,
        -- What was wrong, as the owner would recognise it.
        about   TEXT NOT NULL,
        -- Why. Never shown to a model as an instruction; it is a note to the
        -- owner and a key the proposal gate checks against.
        because TEXT NOT NULL DEFAULT '',
        at      TEXT NOT NULL
      );
      CREATE INDEX idx_corrections_about ON corrections(about);
    `,
  },
  {
    version: 59,
    sql: `
      -- Features taken out of the product, and the tables only they read:
      -- projects and repos (with the multi-agent workflows that ran in them),
      -- drafts, typed records, the memory facts and corrections, the search
      -- index, feed entries, the run journal and the document-text index.
      --
      -- \`projects\` itself stays: \`conversations.project_id\` and
      -- \`todos.project_id\` reference it and foreign keys are enforced, so
      -- dropping it would refuse every chat and every to-do. It is emptied
      -- instead, which nulls those columns through ON DELETE SET NULL.
      DROP TABLE IF EXISTS project_facts;
      DROP TABLE IF EXISTS project_repos;
      DROP TABLE IF EXISTS workflows;
      DROP TABLE IF EXISTS repos;
      DELETE FROM projects;
      DROP TABLE IF EXISTS draft_versions;
      DROP TABLE IF EXISTS drafts;
      DROP TABLE IF EXISTS record_files;
      DROP TABLE IF EXISTS record_links;
      DROP TABLE IF EXISTS record_views;
      DROP TABLE IF EXISTS record_types;
      DROP TABLE IF EXISTS records;
      DROP TABLE IF EXISTS facts;
      DROP TABLE IF EXISTS corrections;
      DROP TABLE IF EXISTS saved_queries;
      DROP TABLE IF EXISTS embeddings;
      DROP TABLE IF EXISTS feed_items;
      DROP TABLE IF EXISTS activity_journal;
      DROP TABLE IF EXISTS document_text;
      -- The OmniRoute engine is gone, and a stored endpoint for it would be a
      -- secret the store can no longer name (secret-store.ts refuses unknown
      -- names on delete).
      DELETE FROM secrets WHERE name IN ('omniroute.baseUrl', 'omniroute.token');
    `,
  },
  {
    version: 60,
    sql: `
      -- Workflows: bounded programs on the owner's machine (D-149, spec §4).
      CREATE TABLE workflows (
        name       TEXT PRIMARY KEY,
        spec       TEXT NOT NULL,
        version    INTEGER NOT NULL DEFAULT 1,
        source     TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE workflow_runs (
        id                    TEXT PRIMARY KEY,
        name                  TEXT NOT NULL,
        version               INTEGER NOT NULL,
        trigger               TEXT NOT NULL,
        args                  TEXT NOT NULL,
        status                TEXT NOT NULL,
        nodes                 TEXT NOT NULL,
        error                 TEXT,
        awaiting_node         TEXT,
        awaiting_approval_id  TEXT,
        paused_ms             INTEGER NOT NULL DEFAULT 0,
        started_at            TEXT NOT NULL,
        ended_at              TEXT
      );
      CREATE INDEX idx_workflow_runs_name ON workflow_runs(name, started_at);
      -- A standing tier-3 grant, keyed to a hash of the exact text (spec §2.2).
      CREATE TABLE workflow_grants (
        workflow    TEXT NOT NULL,
        node_id     TEXT NOT NULL,
        hash        TEXT NOT NULL,
        approval_id TEXT NOT NULL,
        status      TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        PRIMARY KEY (workflow, node_id)
      );
      -- A schedule that runs a workflow instead of a prompt (spec §8).
      ALTER TABLE custom_jobs ADD COLUMN workflow TEXT;
      ALTER TABLE custom_jobs ADD COLUMN workflow_args TEXT;
    `,
  },
  {
    /**
     * Workflow history and run plans (D-149, round 2).
     *
     * Every save is kept (the last thirty per workflow), so an edit that broke
     * something can be undone from the screen; the current rows seed it. A run
     * records its plan: up to a node, or again from one after a failure.
     */
    version: 61,
    sql: `
      CREATE TABLE workflow_versions (
        name      TEXT NOT NULL,
        version   INTEGER NOT NULL,
        spec      TEXT NOT NULL,
        source    TEXT NOT NULL,
        saved_at  TEXT NOT NULL,
        PRIMARY KEY (name, version)
      );
      INSERT INTO workflow_versions (name, version, spec, source, saved_at)
        SELECT name, version, spec, source, updated_at FROM workflows;
      ALTER TABLE workflow_runs ADD COLUMN plan TEXT;
    `,
  },
  {
    /** How often each link is opened, so the hub can sort by use (round 2). */
    version: 62,
    sql: `
      ALTER TABLE links ADD COLUMN opens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE links ADD COLUMN last_opened_at TEXT;
    `,
  },
  {
    /**
     * The ledger by time and by action (gateway audit B6). Settings counts a
     * thirty-day window on every visit, and the append-only ledger only grows.
     */
    version: 63,
    sql: `
      CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_ledger(at);
      CREATE INDEX IF NOT EXISTS idx_audit_action_at ON audit_ledger(action, at);
    `,
  },
  {
    /**
     * Overlays (D-150): panels over other apps, kept so a closed one opens
     * again where it was. Content and frame are JSON validated by the shared
     * schema on the way in and on the way out.
     */
    version: 64,
    sql: `
      CREATE TABLE IF NOT EXISTS overlays (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        frame TEXT NOT NULL,
        open INTEGER NOT NULL DEFAULT 1,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    /**
     * Workflow drafts (D-151, owner report round 3): the server's work, so
     * written down as it goes. Held in memory, a draft finished while the
     * screen was refreshed or closed was forgotten thirty minutes later and
     * nothing ever showed it.
     */
    version: 65,
    sql: `
      CREATE TABLE IF NOT EXISTS workflow_drafts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        workflow TEXT,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        steps TEXT NOT NULL DEFAULT '[]',
        result TEXT,
        error TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        taken INTEGER NOT NULL DEFAULT 0
      );
    `,
  },
];

const now = (): string => new Date().toISOString();

/** A tags column, however old or damaged, as a list of strings. */
function readTags(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/** JSON that came out of our own column. Corrupt is possible; throwing is not. */
function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toConversation(r: Record<string, unknown>): ConversationRow {
  return {
    id: String(r['id']), title: String(r['title']), surface: String(r['surface']),
    sessionKey: String(r['session_key']),
    messages: Number(r['messages'] ?? 0),
    forkedFrom: (r['forked_from'] as string | null) ?? null,
    createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

/**
 * A shortlist as it sits on disk (D-72).
 *
 * `options` is JSON that went in through `OptionsExtract`. It is re-read with
 * `safeParse`, not trusted: a row edited by hand must degrade to an empty
 * shortlist rather than take the dashboard down (D-36 — absence is a state).
 */
export interface OptionSetRow {
  id: string;
  question: string;
  options: { label: string; url: string | null; facts: { name: string; value: string }[] }[];
  chosen: number | null;
  declined: boolean;
  claudeSessionId: string | null;
  taskId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

function toOptionSet(r: Record<string, unknown>): OptionSetRow {
  const parsed = safeParse(String(r['options'] ?? '[]'));
  return {
    id: String(r['id']),
    question: String(r['question']),
    options: Array.isArray(parsed) ? parsed as OptionSetRow['options'] : [],
    chosen: r['chosen'] === null || r['chosen'] === undefined ? null : Number(r['chosen']),
    declined: Number(r['declined'] ?? 0) === 1,
    claudeSessionId: (r['claude_session_id'] as string | null) ?? null,
    taskId: (r['task_id'] as string | null) ?? null,
    createdAt: String(r['created_at']),
    decidedAt: (r['decided_at'] as string | null) ?? null,
  };
}

/** A plan waiting on the owner (ledger #123). */
export interface PlanRow {
  id: string;
  goal: string;
  /** JSON array of bounded strings. */
  steps: string;
  status: string;
  claudeSessionId: string | null;
  taskId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

function toPlan(r: Record<string, unknown>): PlanRow {
  return {
    id: String(r['id']),
    goal: String(r['goal']),
    steps: String(r['steps'] ?? '[]'),
    status: String(r['status'] ?? 'proposed'),
    claudeSessionId: (r['claude_session_id'] as string | null) ?? null,
    taskId: (r['task_id'] as string | null) ?? null,
    createdAt: String(r['created_at']),
    decidedAt: (r['decided_at'] as string | null) ?? null,
  };
}

/** One day of how the owner is doing (ledger #147-150). */
export interface CheckinRow {
  day: string;
  mood: number | null;
  energy: number | null;
  note: string;
  at: string;
}

function toCheckin(r: Record<string, unknown>): CheckinRow {
  const n = (v: unknown): number | null =>
    v === null || v === undefined ? null : Number(v);
  return {
    day: String(r['day']),
    mood: n(r['mood']),
    energy: n(r['energy']),
    note: String(r['note'] ?? ''),
    at: String(r['at']),
  };
}

/** A question a run asked, as it sits on disk (ledger #128). */
export interface QuestionRow {
  id: string;
  question: string;
  /** JSON array. Suggestions, never the only permitted answers. */
  suggestions: string;
  answer: string | null;
  declined: boolean;
  claudeSessionId: string | null;
  taskId: string | null;
  createdAt: string;
  answeredAt: string | null;
}

function toQuestion(r: Record<string, unknown>): QuestionRow {
  return {
    id: String(r['id']),
    question: String(r['question']),
    suggestions: String(r['suggestions'] ?? '[]'),
    answer: (r['answer'] as string | null) ?? null,
    declined: Number(r['declined'] ?? 0) === 1,
    claudeSessionId: (r['claude_session_id'] as string | null) ?? null,
    taskId: (r['task_id'] as string | null) ?? null,
    createdAt: String(r['created_at']),
    answeredAt: (r['answered_at'] as string | null) ?? null,
  };
}

/** A kept passage, as it sits on disk (ledger #116). */
export interface HighlightRow {
  id: string;
  sourceKind: string;
  sourceRef: string;
  text: string;
  note: string;
  box: number;
  retired: boolean;
  createdAt: string;
  lastShownAt: string | null;
}

function toHighlight(r: Record<string, unknown>): HighlightRow {
  return {
    id: String(r['id']),
    sourceKind: String(r['source_kind']),
    sourceRef: String(r['source_ref']),
    text: String(r['text']),
    note: String(r['note'] ?? ''),
    box: Number(r['box'] ?? 0),
    retired: Number(r['retired'] ?? 0) === 1,
    createdAt: String(r['created_at']),
    lastShownAt: (r['last_shown_at'] as string | null) ?? null,
  };
}

/** A thing the owner has to do, as it sits on disk (ledger #132). */
export interface TodoRow {
  id: string;
  title: string;
  notes: string;
  priority: string;
  dueAt: string | null;
  /** The day the owner meant to do it. Not when it is due (D-124). */
  doOn: string | null;
  estimateMinutes: number | null;
  status: string;
  createdAt: string;
  completedAt: string | null;
}

function toTodo(r: Record<string, unknown>): TodoRow {
  return {
    id: String(r['id']),
    title: String(r['title']),
    notes: String(r['notes'] ?? ''),
    priority: String(r['priority'] ?? 'should'),
    dueAt: (r['due_at'] as string | null) ?? null,
    doOn: (r['do_on'] as string | null) ?? null,
    estimateMinutes: r['estimate_minutes'] === null || r['estimate_minutes'] === undefined
      ? null : Number(r['estimate_minutes']),
    status: String(r['status'] ?? 'open'),
    createdAt: String(r['created_at']),
    completedAt: (r['completed_at'] as string | null) ?? null,
  };
}

function toActivity(r: Record<string, unknown>): ActivityRow {
  const steps = safeParse(String(r['steps'] ?? '[]'));
  const receipt = r['receipt'] ? safeParse(String(r['receipt'])) : null;
  return {
    receipt: (receipt as RunReceipt | null) ?? null,
    taskId: (r['task_id'] as string | null) ?? null,
    id: String(r['id']), kind: String(r['kind']), label: String(r['label']),
    state: String(r['state']) as ActivityRow['state'],
    detail: (r['detail'] as string | null) ?? null,
    ref: (r['ref'] as string | null) ?? null,
    steps: Array.isArray(steps) ? (steps as ActivityStep[]) : [],
    createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

export class Store {
  private readonly db: Database.Database;
  /** Every query on the workflow tables. The handle stays in this file (Concerns §9). */
  readonly workflows: WorkflowStore;
  /** Every query on the overlays table (D-150). */
  readonly overlays: OverlayStore;

  private constructor(db: Database.Database) {
    this.db = db;
    this.workflows = new WorkflowStore(db);
    this.overlays = new OverlayStore(db);
  }

  static open(path: string): Store {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    const db = new Database(path);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    const store = new Store(db);
    store.migrate();
    return store;
  }

  migrate(): void {
    const current = Number(this.pragma('user_version'));
    const pending = MIGRATIONS.filter((m) => m.version > current);
    if (pending.length === 0) return;

    // One transaction per migration: a partial schema is worse than no schema.
    for (const m of pending) {
      this.db.transaction(() => {
        this.db.exec(m.sql);
        this.db.pragma(`user_version = ${m.version}`);
      })();
    }
  }

  schemaVersion(): number {
    return Number(this.pragma('user_version'));
  }

  pragma(name: string): unknown {
    const rows = this.db.pragma(name) as unknown;
    if (Array.isArray(rows) && rows.length > 0) {
      const first = rows[0] as Record<string, unknown>;
      return Object.values(first)[0];
    }
    return rows;
  }

  /** Escape hatch for tests asserting the triggers actually fire. */
  rawExec(sql: string): void {
    this.db.exec(sql);
  }

  /**
   * A complete, consistent copy of the live database at `dest` (audit A4).
   *
   * SQLite's online backup API, page by page and asynchronous: it includes
   * what is still in the WAL, and a checkpoint mid-copy cannot tear it, which
   * is exactly what reading the file off disk could not promise.
   */
  async snapshotTo(dest: string): Promise<void> {
    await this.db.backup(dest);
  }

  close(): void {
    this.db.close();
  }

  // ---- tasks ----------------------------------------------------------------

  createTask(input: CreateTaskInput): TaskRow {
    // At-least-once delivery means handlers see the same message twice. Dedupe at
    // the point of creation so nothing downstream has to remember (Concerns §12).
    if (input.dedupeKey) {
      const existing = this.db
        .prepare('SELECT * FROM tasks WHERE dedupe_key = ?')
        .get(input.dedupeKey) as Record<string, unknown> | undefined;
      if (existing) return this.hydrate(existing);
    }

    const row = {
      id: randomUUID(),
      state: 'queued' as TaskState,
      source: input.source,
      payload: JSON.stringify(input.payload ?? null),
      dedupe_key: input.dedupeKey ?? null,
      attempts: 0,
      created_at: now(),
      updated_at: now(),
    };
    this.db
      .prepare(
        `INSERT INTO tasks (id, state, source, payload, dedupe_key, attempts, created_at, updated_at)
         VALUES (@id, @state, @source, @payload, @dedupe_key, @attempts, @created_at, @updated_at)`,
      )
      .run(row);
    return this.hydrate(row);
  }

  getTask(id: string): TaskRow | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.hydrate(row) : null;
  }

  transition(id: string, to: TaskState, meta: { reason?: string } = {}): TaskRow {
    const task = this.getTask(id);
    if (!task) throw new Error(`No such task: ${id}`);

    // Throws InvalidTransition. Deliberately before the write.
    assertTransition(task.state, to);

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE tasks SET state = ?, updated_at = ? WHERE id = ?')
        .run(to, now(), id);
      this.db
        .prepare(
          `INSERT INTO task_transitions (task_id, from_state, to_state, reason, at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, task.state, to, meta.reason ?? null, now());
    })();

    return this.getTask(id) as TaskRow;
  }

  listTasks(filter: { state?: TaskState; limit?: number }): TaskRow[] {
    const limit = filter.limit ?? 200;
    const rows = filter.state
      ? (this.db
          .prepare('SELECT * FROM tasks WHERE state = ? ORDER BY created_at DESC LIMIT ?')
          .all(filter.state, limit) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Record<string, unknown>[]);
    return rows.map((r) => this.hydrate(r));
  }

  incrementAttempts(id: string): void {
    this.db.prepare('UPDATE tasks SET attempts = attempts + 1 WHERE id = ?').run(id);
  }

  // ---- audit ----------------------------------------------------------------

  appendAudit(entry: AuditEntry): void {
    this.db
      .prepare('INSERT INTO audit_ledger (task_id, action, detail, at) VALUES (?, ?, ?, ?)')
      .run(entry.taskId, entry.action, JSON.stringify(entry.detail ?? null), now());
  }

  /**
   * How many times one thing happened lately (D-102).
   *
   * From the ledger rather than a counter in memory, so it survives the restart
   * that this machine gets roughly weekly — a count of alerts that reached
   * nobody is worthless if it resets every time she comes back up.
   */
  countAudit(action: string, days: number): number {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const row = this.db.prepare(
      'SELECT COUNT(*) AS n FROM audit_ledger WHERE action = ? AND at >= ?',
    ).get(action, since) as { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  /** Every action ending in `suffix` (".nowhere" is every kind that reached nobody), within `days`. */
  countAuditEnding(suffix: string, days: number): number {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const pattern = `%${suffix.replace(/[!%_]/g, (c) => `!${c}`)}`;
    const row = this.db.prepare(
      "SELECT COUNT(*) AS n FROM audit_ledger WHERE at >= ? AND action LIKE ? ESCAPE '!'",
    ).get(since, pattern) as { n: number } | undefined;
    return Number(row?.n ?? 0);
  }

  readAudit(limit = 500): (AuditEntry & { at: string })[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_ledger ORDER BY id DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      taskId: (r['task_id'] as string | null) ?? null,
      action: String(r['action']),
      detail: JSON.parse(String(r['detail'])) as unknown,
      at: String(r['at']),
    }));
  }

  // ---- settings -------------------------------------------------------------

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  // ---- secrets --------------------------------------------------------------
  // Ciphertext in, ciphertext out. Wrapping and unwrapping is the SecretStore's
  // job; this layer must never see a plaintext credential.

  getSecretRow(name: string): { name: string; ciphertext: string; setAt: string } | null {
    const row = this.db.prepare('SELECT * FROM secrets WHERE name = ?').get(name) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      name: String(row['name']),
      ciphertext: String(row['ciphertext']),
      setAt: String(row['set_at']),
    };
  }

  putSecretRow(name: string, ciphertext: string): void {
    this.db
      .prepare(
        `INSERT INTO secrets (name, ciphertext, set_at) VALUES (?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET ciphertext = excluded.ciphertext, set_at = excluded.set_at`,
      )
      .run(name, ciphertext, now());
  }

  deleteSecretRow(name: string): void {
    this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name);
  }

  /** Names and timestamps. Callers that want values go through SecretStore. */
  listSecretRows(): { name: string; ciphertext: string; setAt: string }[] {
    const rows = this.db.prepare('SELECT * FROM secrets ORDER BY name').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      name: String(r['name']),
      ciphertext: String(r['ciphertext']),
      setAt: String(r['set_at']),
    }));
  }

  // ---- sessions & episodic ---------------------------------------------------

  /** Most recent session for a key, whatever its age. Expiry is the caller's call. */
  latestSession(key: string): Record<string, unknown> | null {
    return (this.db
      .prepare('SELECT * FROM sessions WHERE key = ? ORDER BY last_used_at DESC LIMIT 1')
      .get(key) as Record<string, unknown> | undefined) ?? null;
  }

  /**
   * `at` is supplied by the caller rather than read here, so a caller with an
   * injected clock (tests, replay) compares like against like. Mixing the store's
   * real clock with a caller's mocked one silently expires every session.
   */
  createSession(id: string, key: string, at: string = now()): void {
    this.db
      .prepare('INSERT INTO sessions (id, key, claude_session_id, tokens_used, created_at, last_used_at) VALUES (?, ?, NULL, 0, ?, ?)')
      .run(id, key, at, at);
  }

  /**
   * Sessions not used since `cutoff`, except the newest of each key (gateway
   * audit B2). An automation run opens one under a key of its own and never
   * comes back to it; a chat channel keeps its latest however long it is idle,
   * so the conversation continues where it left off.
   */
  pruneSessions(cutoff: string): number {
    // Keys made for one run are never used again: automation:<name>:<time>,
    // dry-run:..., task:<id>, workflow:<run>:<node>. Those go once stale;
    // any other key keeps its newest session.
    return this.db.prepare(`
      DELETE FROM sessions
       WHERE last_used_at < ?
         AND (key LIKE 'automation:%' OR key LIKE 'dry-run:%' OR key LIKE 'task:%' OR key LIKE 'workflow:%'
              OR id <> (SELECT s2.id FROM sessions s2 WHERE s2.key = sessions.key ORDER BY s2.last_used_at DESC LIMIT 1))
    `).run(cutoff).changes;
  }

  touchSession(id: string, claudeSessionId: string | null, addTokens: number, at: string = now()): void {
    this.db
      .prepare(
        `UPDATE sessions
            SET last_used_at = ?,
                tokens_used = tokens_used + ?,
                claude_session_id = COALESCE(?, claude_session_id)
          WHERE id = ?`,
      )
      .run(at, addTokens, claudeSessionId, id);
  }

  addEpisode(entry: { title: string; body: string; kind: string; taskId: string | null }): void {
    this.db
      .prepare('INSERT INTO episodic (title, body, kind, at, task_id) VALUES (?, ?, ?, ?, ?)')
      .run(entry.title, entry.body, entry.kind, now(), entry.taskId);
  }

  searchEpisodes(query: string, limit = 20): { title: string; body: string; kind: string; at: string }[] {
    // FTS5 throws on malformed queries (a bare quote is enough), and a search box
    // is exactly where malformed queries come from. Degrade to no results.
    try {
      return this.db
        .prepare('SELECT title, body, kind, at FROM episodic WHERE episodic MATCH ? ORDER BY rank LIMIT ?')
        .all(query, limit) as { title: string; body: string; kind: string; at: string }[];
    } catch {
      return [];
    }
  }

  // ---- repos and workflows --------------------------------------------------

  // ---- conversations --------------------------------------------------------

  createConversation(c: {
    id: string; title: string; surface: string; sessionKey: string;
  }): ConversationRow {
    const at = now();
    this.db.prepare(`
      INSERT INTO conversations (id, title, surface, session_key, created_at, updated_at)
      VALUES (@id, @title, @surface, @sessionKey, @at, @at)
    `).run({ ...c, at });
    return { ...c, messages: 0, forkedFrom: null, createdAt: at, updatedAt: at };
  }

  getConversation(id: string): ConversationRow | null {
    const row = this.db.prepare(`
      SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages
      FROM conversations c WHERE c.id = ?
    `).get(id) as Record<string, unknown> | undefined;
    return row ? toConversation(row) : null;
  }

  listConversations(filter: { limit?: number } = {}): ConversationRow[] {
    const limit = Math.min(filter.limit ?? 50, 200);
    const rows = this.db.prepare(`
      SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages
      FROM conversations c ORDER BY c.updated_at DESC LIMIT ?
    `).all(limit) as Record<string, unknown>[];
    return rows.map(toConversation);
  }

  /**
   * Splits a conversation in two at a message (D-72).
   *
   * One transaction: a fork whose row exists and whose messages did not copy is
   * an empty conversation claiming to continue something, and `pruneEmpty`
   * would then delete it out from under the owner.
   *
   * `through` is inclusive and defaults to the whole thing. Everything up to it
   * is copied — the fork owns its transcript rather than sharing rows with the
   * original, so deleting either one cannot take half of the other with it.
   */
  forkConversation(c: {
    id: string; sourceId: string; title: string; sessionKey: string; through?: string | null;
  }): ConversationRow | null {
    const source = this.getConversation(c.sourceId);
    if (!source) return null;

    // All of it: a fork copies up to a message, wherever it is.
    const all = this.listMessages(c.sourceId, -1);
    const cut = c.through ? all.findIndex((m) => m.id === c.through) : all.length - 1;
    // An unknown message id must not silently mean "all of it": the owner
    // pointed at a place, and copying somewhere else is worse than refusing.
    if (c.through && cut === -1) return null;
    const carried = all.slice(0, cut + 1);

    const at = now();
    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO conversations
          (id, title, surface, session_key, forked_from, created_at, updated_at)
        VALUES (@id, @title, @surface, @sessionKey, @sourceId, @at, @at)
      `).run({
        id: c.id, title: c.title, surface: source.surface,
        sessionKey: c.sessionKey, sourceId: c.sourceId, at,
      });

      const insert = this.db.prepare(`
        INSERT INTO messages (id, conversation_id, role, text, meta, at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const m of carried) {
        insert.run(
          randomUUID(), c.id, m.role, m.text,
          m.meta === null ? null : JSON.stringify(m.meta), m.at,
        );
      }
    })();

    return {
      id: c.id, title: c.title, surface: source.surface,
      sessionKey: c.sessionKey, messages: carried.length, forkedFrom: c.sourceId,
      createdAt: at, updatedAt: at,
    };
  }

  // ---- plans (ledger #123) --------------------------------------------------

  putPlan(p: PlanRow): void {
    this.db.prepare(`
      INSERT INTO plans (id, goal, steps, status, claude_session_id, task_id,
                         created_at, decided_at)
      VALUES (@id, @goal, @steps, @status, @claudeSessionId, @taskId,
              @createdAt, @decidedAt)
      ON CONFLICT(id) DO UPDATE SET
        steps = excluded.steps, status = excluded.status,
        decided_at = excluded.decided_at
    `).run(p);
  }

  getPlan(id: string): PlanRow | null {
    const row = this.db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return row ? toPlan(row) : null;
  }

  listPlans(limit = 20): PlanRow[] {
    const rows = this.db.prepare('SELECT * FROM plans ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(toPlan);
  }

  // ---- the feed inbox (ledger #120) -----------------------------------------

  // ---- extracted document text (ledger #121) --------------------------------

  // ---- facts (ledger #110, #111) --------------------------------------------

  // ---- briefings (ledger #146) ----------------------------------------------

  putBriefing(b: {
    id: string; name: string; expression: string; sources: string;
    channel: string | null; enabled: boolean; createdAt: string; lastSentAt: string | null;
  }): void {
    this.db.prepare(`
      INSERT INTO briefings (id, name, expression, sources, channel, enabled,
                             created_at, last_sent_at)
      VALUES (@id, @name, @expression, @sources, @channel, @enabled,
              @createdAt, @lastSentAt)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, expression = excluded.expression,
        sources = excluded.sources, channel = excluded.channel,
        enabled = excluded.enabled, last_sent_at = excluded.last_sent_at
    `).run({ ...b, enabled: b.enabled ? 1 : 0 });
  }

  listBriefings(): {
    id: string; name: string; expression: string; sources: string;
    channel: string | null; enabled: boolean; createdAt: string; lastSentAt: string | null;
  }[] {
    const rows = this.db.prepare('SELECT * FROM briefings ORDER BY created_at')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']),
      name: String(r['name']),
      expression: String(r['expression']),
      sources: String(r['sources'] ?? ''),
      channel: (r['channel'] as string | null) ?? null,
      enabled: Number(r['enabled'] ?? 1) === 1,
      createdAt: String(r['created_at']),
      lastSentAt: (r['last_sent_at'] as string | null) ?? null,
    }));
  }

  deleteBriefing(id: string): boolean {
    return this.db.prepare('DELETE FROM briefings WHERE id = ?').run(id).changes > 0;
  }

  // ---- how the owner is doing (ledger #147-150) -----------------------------

  putCheckin(c: CheckinRow): void {
    this.db.prepare(`
      INSERT INTO checkins (day, mood, energy, note, at)
      VALUES (@day, @mood, @energy, @note, @at)
      ON CONFLICT(day) DO UPDATE SET
        mood = excluded.mood, energy = excluded.energy,
        note = excluded.note, at = excluded.at
    `).run(c);
  }

  getCheckin(day: string): CheckinRow | null {
    const row = this.db.prepare('SELECT * FROM checkins WHERE day = ?').get(day) as
      Record<string, unknown> | undefined;
    return row ? toCheckin(row) : null;
  }

  listCheckins(limit = 60): CheckinRow[] {
    const rows = this.db.prepare('SELECT * FROM checkins ORDER BY day DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(toCheckin);
  }

  // ---- questions a run asked (ledger #128) ----------------------------------

  putQuestion(q: QuestionRow): void {
    this.db.prepare(`
      INSERT INTO questions (id, question, suggestions, answer, declined,
                             claude_session_id, task_id, created_at, answered_at)
      VALUES (@id, @question, @suggestions, @answer, @declined,
              @claudeSessionId, @taskId, @createdAt, @answeredAt)
      ON CONFLICT(id) DO UPDATE SET
        answer = excluded.answer, declined = excluded.declined,
        answered_at = excluded.answered_at
    `).run({ ...q, declined: q.declined ? 1 : 0 });
  }

  getQuestion(id: string): QuestionRow | null {
    const row = this.db.prepare('SELECT * FROM questions WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return row ? toQuestion(row) : null;
  }

  listQuestions(limit = 30): QuestionRow[] {
    const rows = this.db
      .prepare('SELECT * FROM questions ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(toQuestion);
  }

  // ---- saved searches (ledger #114) -----------------------------------------

  // ---- highlights (ledger #116, #117) ---------------------------------------

  putHighlight(h: HighlightRow): void {
    this.db.prepare(`
      INSERT INTO highlights (id, source_kind, source_ref, text, note, box, retired,
                              created_at, last_shown_at)
      VALUES (@id, @sourceKind, @sourceRef, @text, @note, @box, @retired,
              @createdAt, @lastShownAt)
      ON CONFLICT(id) DO UPDATE SET
        text = excluded.text, note = excluded.note, box = excluded.box,
        retired = excluded.retired, last_shown_at = excluded.last_shown_at
    `).run({ ...h, retired: h.retired ? 1 : 0 });
  }

  getHighlight(id: string): HighlightRow | null {
    const row = this.db.prepare('SELECT * FROM highlights WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return row ? toHighlight(row) : null;
  }

  listHighlights(limit = 1000): HighlightRow[] {
    const rows = this.db
      .prepare('SELECT * FROM highlights ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(toHighlight);
  }

  deleteHighlight(id: string): boolean {
    return this.db.prepare('DELETE FROM highlights WHERE id = ?').run(id).changes > 0;
  }

  // ---- meaning (ledger #109) ------------------------------------------------

  // ---- habits (ledger #134) -------------------------------------------------

  putHabit(h: {
    id: string; title: string; minutes: number; preferredAt: number | null;
    days: string; active: boolean; createdAt: string;
  }): void {
    this.db.prepare(`
      INSERT INTO habits (id, title, minutes, preferred_at, days, active, created_at)
      VALUES (@id, @title, @minutes, @preferredAt, @days, @active, @createdAt)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title, minutes = excluded.minutes,
        preferred_at = excluded.preferred_at, days = excluded.days,
        active = excluded.active
    `).run({ ...h, active: h.active ? 1 : 0 });
  }

  listHabits(): {
    id: string; title: string; minutes: number; preferredAt: number | null;
    days: string; active: boolean; createdAt: string;
  }[] {
    const rows = this.db.prepare('SELECT * FROM habits ORDER BY preferred_at, created_at')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']),
      title: String(r['title']),
      minutes: Number(r['minutes']),
      preferredAt: r['preferred_at'] === null ? null : Number(r['preferred_at']),
      days: String(r['days'] ?? '1111111'),
      active: Number(r['active'] ?? 1) === 1,
      createdAt: String(r['created_at']),
    }));
  }

  deleteHabit(id: string): boolean {
    return this.db.prepare('DELETE FROM habits WHERE id = ?').run(id).changes > 0;
  }

  // ---- the owner's own list (ledger #132) -----------------------------------

  putTodo(t: TodoRow): void {
    this.db.prepare(`
      INSERT INTO todos (id, title, notes, priority, due_at, do_on, estimate_minutes,
                         status, created_at, completed_at)
      VALUES (@id, @title, @notes, @priority, @dueAt, @doOn, @estimateMinutes,
              @status, @createdAt, @completedAt)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title, notes = excluded.notes, priority = excluded.priority,
        due_at = excluded.due_at, do_on = excluded.do_on,
        estimate_minutes = excluded.estimate_minutes,
        status = excluded.status,
        completed_at = excluded.completed_at
    `).run(t);
  }

  getTodo(id: string): TodoRow | null {
    const row = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return row ? toTodo(row) : null;
  }

  /** Bounded: a list nobody can read is a list nobody keeps. */
  listTodos(limit = 500): TodoRow[] {
    const rows = this.db
      .prepare('SELECT * FROM todos ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(toTodo);
  }

  deleteTodo(id: string): boolean {
    return this.db.prepare('DELETE FROM todos WHERE id = ?').run(id).changes > 0;
  }

  // ---- shortlists (D-72) ----------------------------------------------------

  putOptionSet(s: {
    id: string; question: string; options: unknown; chosen: number | null;
    declined: boolean; claudeSessionId: string | null; taskId: string | null;
    createdAt: string; decidedAt: string | null;
  }): void {
    this.db.prepare(`
      INSERT INTO option_sets (id, question, options, chosen, declined,
                               claude_session_id, task_id, created_at, decided_at)
      VALUES (@id, @question, @options, @chosen, @declined,
              @claudeSessionId, @taskId, @createdAt, @decidedAt)
      ON CONFLICT(id) DO UPDATE SET
        chosen = excluded.chosen,
        declined = excluded.declined,
        decided_at = excluded.decided_at
    `).run({
      ...s,
      options: JSON.stringify(s.options),
      declined: s.declined ? 1 : 0,
    });
  }

  getOptionSet(id: string): OptionSetRow | null {
    const row = this.db.prepare('SELECT * FROM option_sets WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return row ? toOptionSet(row) : null;
  }

  /**
   * Forgets shortlists that were answered long ago (ledger #106).
   *
   * `decided_at IS NOT NULL` is the whole guard, and it is the same shape as
   * `pruneActivities` protecting a running row. An *unanswered* shortlist is a
   * question waiting on the owner, and a timer that deletes questions is worse
   * than a table that grows — they would watch work they asked for vanish
   * without ever being told what it found. The ceiling on those is
   * `MAX_OUTSTANDING`, which refuses the next offer instead.
   *
   * Cut on `decided_at`, not `created_at`: offered a year ago and answered
   * yesterday is a fresh decision.
   */
  pruneOptionSets(cutoff: string): number {
    return this.db.prepare(
      'DELETE FROM option_sets WHERE decided_at IS NOT NULL AND decided_at < ?',
    ).run(cutoff).changes;
  }

  /** How many are still waiting on the owner, for the offer ceiling. */
  countOutstandingOptionSets(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM option_sets WHERE decided_at IS NULL')
      .get() as { n: number };
    return Number(row.n);
  }

  listOptionSets(limit = 50): OptionSetRow[] {
    const rows = this.db
      .prepare('SELECT * FROM option_sets ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map(toOptionSet);
  }

  /** The fork has now been told what came before, so it must not be told twice. */
  clearFork(id: string): void {
    this.db.prepare('UPDATE conversations SET forked_from = NULL WHERE id = ?').run(id);
  }

  renameConversation(id: string, title: string): boolean {
    return this.db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, id).changes > 0;
  }

  deleteConversation(id: string): boolean {
    return this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes > 0;
  }

  /**
   * Appends a message and bumps the conversation.
   *
   * One transaction, because a message whose conversation still claims it was
   * last touched yesterday sorts to the bottom of the list and looks lost.
   */
  appendMessage(m: {
    conversationId: string; role: string; text: string; meta?: unknown;
  }): MessageRow {
    const row: MessageRow = {
      id: randomUUID(), conversationId: m.conversationId, role: m.role,
      text: m.text, meta: m.meta ?? null, at: now(),
    };
    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO messages (id, conversation_id, role, text, meta, at)
        VALUES (@id, @conversationId, @role, @text, @meta, @at)
      `).run({ ...row, meta: row.meta === null ? null : JSON.stringify(row.meta) });
      this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(row.at, m.conversationId);
    })();
    return row;
  }

  /**
   * The newest `limit`, oldest first (performance audit, round 3): it read
   * the first 500 in time order, so past 500 a chat showed its oldest and
   * never the message just written. Insertion order breaks a tie within a
   * millisecond. `-1` is all of them.
   */
  listMessages(conversationId: string, limit = 500): MessageRow[] {
    const rows = this.db.prepare(
      'SELECT * FROM (SELECT rowid AS seq, * FROM messages WHERE conversation_id = ? ORDER BY at DESC, rowid DESC LIMIT ?) ORDER BY at, seq',
    ).all(conversationId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']), conversationId: String(r['conversation_id']),
      role: String(r['role']), text: String(r['text']),
      meta: r['meta'] === null ? null : safeParse(String(r['meta'])),
      at: String(r['at']),
    }));
  }

  // ---- approvals ------------------------------------------------------------

  putApproval(a: {
    id: string; taskId: string; claudeSessionId: string | null; tool: string;
    payload: unknown; rationale: string; status: string; wakingElapsedMs: number;
    decidedReason: string | null; createdAt: string;
  }): void {
    this.db.prepare(`
      INSERT INTO approvals (id, task_id, claude_session_id, tool, payload, rationale,
                             status, waking_elapsed_ms, decided_reason, created_at, updated_at)
      VALUES (@id, @taskId, @claudeSessionId, @tool, @payload, @rationale,
              @status, @wakingElapsedMs, @decidedReason, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status, waking_elapsed_ms = excluded.waking_elapsed_ms,
        decided_reason = excluded.decided_reason, updated_at = excluded.updated_at
    `).run({ ...a, payload: JSON.stringify(a.payload), updatedAt: now() });
  }

  listApprovals(): {
    id: string; taskId: string; claudeSessionId: string | null; tool: string;
    payload: unknown; rationale: string; status: string; wakingElapsedMs: number;
    decidedReason: string | null; createdAt: string;
  }[] {
    const rows = this.db.prepare('SELECT * FROM approvals ORDER BY created_at').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']),
      taskId: String(r['task_id']),
      claudeSessionId: (r['claude_session_id'] as string | null) ?? null,
      tool: String(r['tool']),
      payload: safeParse(String(r['payload'])),
      rationale: String(r['rationale']),
      status: String(r['status']),
      wakingElapsedMs: Number(r['waking_elapsed_ms'] ?? 0),
      decidedReason: (r['decided_reason'] as string | null) ?? null,
      createdAt: String(r['created_at']),
    }));
  }

  // ---- activities -----------------------------------------------------------

  putActivity(a: ActivityRow): void {
    this.db.prepare(`
      INSERT INTO activities (
        id, kind, label, state, detail, ref, steps, receipt, task_id,
        created_at, updated_at
      )
      VALUES (
        @id, @kind, @label, @state, @detail, @ref, @steps, @receipt, @taskId,
        @createdAt, @updatedAt
      )
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label, state = excluded.state, detail = excluded.detail,
        ref = excluded.ref, steps = excluded.steps, receipt = excluded.receipt,
        task_id = excluded.task_id, updated_at = excluded.updated_at
    `).run({
      ...a,
      steps: JSON.stringify(a.steps),
      receipt: a.receipt ? JSON.stringify(a.receipt) : null,
      /**
       * Defaulted rather than assumed present.
       *
       * better-sqlite3 throws `Missing named parameter` rather than binding
       * NULL, so every column added here becomes a required argument for every
       * caller — including the JavaScript ones TypeScript never checked. The
       * preview seeder broke exactly this way, and a writer of stored rows
       * should not make a caller learn about a column it has nothing to say
       * about.
       */
      taskId: a.taskId ?? null,
    });
  }

  getActivity(id: string): ActivityRow | null {
    const row = this.db.prepare('SELECT * FROM activities WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? toActivity(row) : null;
  }

  /** The newest activity for a task, by its index (performance audit, round 3). */
  activityForTask(taskId: string): ActivityRow | null {
    const row = this.db.prepare('SELECT * FROM activities WHERE task_id = ? ORDER BY updated_at DESC LIMIT 1').get(taskId) as Record<string, unknown> | undefined;
    return row ? toActivity(row) : null;
  }

  listActivities(limit = 50): ActivityRow[] {
    const rows = this.db.prepare(
      'SELECT * FROM activities ORDER BY updated_at DESC LIMIT ?',
    ).all(Math.min(limit, 200)) as Record<string, unknown>[];
    return rows.map(toActivity);
  }

  /**
   * How much happened on each of the last `days` days, oldest first.
   *
   * For the sparkline on Home. Counted in the database rather than by pulling
   * rows into the process, because "everything, then group it in JavaScript"
   * stops being free at exactly the point the number is worth plotting.
   */
  /**
   * What the last `days` actually cost, and on what (D-65).
   *
   * `costUsd` has been on every receipt since D-49 and nothing ever added two
   * of them together, so "what did this week cost" had no answer short of
   * reading the ledger by hand.
   *
   * **Display only, never a gate (D-08).** And local runs are excluded rather
   * than counted as zero: the CLI reports a notional price for them that is
   * pure fiction, and a total that quietly included it would be wrong in the
   * direction that matters.
   */
  spendByDay(days = 7): { day: string; costUsd: number; runs: number }[] {
    const rows = this.db.prepare(`
      SELECT substr(created_at, 1, 10) AS day, receipt
      FROM activities
      WHERE created_at >= ? AND receipt IS NOT NULL
    `).all(new Date(Date.now() - days * 86_400_000).toISOString()) as Record<string, unknown>[];

    const totals = new Map<string, { costUsd: number; runs: number }>();
    for (const row of rows) {
      const receipt = safeParse(String(row['receipt'])) as { costUsd?: unknown } | null;
      const cost = typeof receipt?.costUsd === 'number' ? receipt.costUsd : null;
      if (cost === null) continue;   // a local run: no cost, not zero cost

      const day = String(row['day']);
      const seen = totals.get(day) ?? { costUsd: 0, runs: 0 };
      totals.set(day, { costUsd: seen.costUsd + cost, runs: seen.runs + 1 });
    }

    // Every day present, including the free ones — a week with a gap should
    // read as a week with a gap, not as a shorter week.
    return Array.from({ length: days }, (_, i) => {
      const at = new Date(Date.now() - (days - 1 - i) * 86_400_000);
      const day = at.toISOString().slice(0, 10);
      return { day, ...(totals.get(day) ?? { costUsd: 0, runs: 0 }) };
    });
  }

  /**
   * Every finished run in the window, with what it cost and what it was.
   *
   * `spendByDay` answers "when" and has since D-65. This answers **"what"** —
   * which is the question an owner actually has, because a week's total tells
   * you nothing you can act on and "the hourly watch is most of it" tells you
   * everything.
   *
   * Unpriced runs are returned rather than dropped, with `costUsd: null`
   * intact. `spendByDay` filters them out, which is right for a daily line —
   * but a breakdown that silently omitted them would under-count the *runs* of
   * anything driven by the local model and make it look idle rather than free.
   * The grouping in `quota/spend.ts` is what knows the difference.
   */
  /**
   * What the record says about each of the last N days (D-78).
   *
   * The join `patterns` needs: how much ran, how much of it failed, whether
   * anything was still going late that night, and whether the owner actually
   * closed anything.
   *
   * ## Bucketed in the owner's timezone, not UTC
   *
   * Every timestamp in this file is UTC, and a day is a *local* thing. Group by
   * `substr(created_at, 1, 10)` and someone in Kyiv gets their evening filed
   * under tomorrow — which does not merely blur the late-finish signal, it
   * inverts it, because "still running at 23:00" becomes "started at 00:00" and
   * lands on the wrong side of the comparison. The check-in route already
   * derives `today` through the preference; this uses the same route to the
   * same answer.
   */
  /* ── personas (D-90) ───────────────────────────────────────────────── */

  listPersonas(): { id: string; label: string; instructions: string; narrowing: string | null }[] {
    const rows = this.db.prepare(
      'SELECT id, label, instructions, narrowing FROM personas ORDER BY label COLLATE NOCASE',
    ).all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']),
      label: String(r['label']),
      instructions: String(r['instructions'] ?? ''),
      narrowing: (r['narrowing'] as string | null) ?? null,
    }));
  }

  putPersona(p: {
    id: string; label: string; instructions: string; narrowing: string | null;
  }): void {
    const at = now();
    this.db.prepare(`
      INSERT INTO personas (id, label, instructions, narrowing, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label, instructions = excluded.instructions,
        narrowing = excluded.narrowing, updated_at = excluded.updated_at
    `).run(p.id, p.label, p.instructions, p.narrowing, at, at);
  }

  deletePersona(id: string): boolean {
    return this.db.prepare('DELETE FROM personas WHERE id = ?').run(id).changes > 0;
  }

  /**
   * What was going on a year ago today, and two years ago (D-80, ledger #220).
   *
   * The record has been complete for as long as the machine has been running
   * and is only ever read forwards — every screen is reverse-chronological, so
   * anything older than a scroll is functionally gone. This is the one query
   * that reads it *sideways*, and it costs nothing because everything it needs
   * is already stored with a date on it.
   *
   * ## Matched on month and day, not on a window
   *
   * `substr(created_at, 6, 5)` is `MM-DD`. A ±3 day window would return more
   * and mean less: the appeal of this is the coincidence, and "roughly around
   * this time in 2024" is not one. It also makes the query an index-free scan
   * of a few thousand rows, which on one person's store is nothing.
   *
   * Deliberately excludes the current year — "you did this today" is not a
   * memory, it is the activity feed.
   */
  onThisDay(monthDay: string, thisYear: string, limit = 8): {
    kind: string; at: string; what: string; ref: string | null;
  }[] {
    const found: { kind: string; at: string; what: string; ref: string | null }[] = [];

    const scan = (
      kind: string, table: string, dateCol: string, whatCol: string, refCol: string | null,
      extra = '',
    ): void => {
      const rows = this.db.prepare(
        `SELECT ${dateCol} AS at, ${whatCol} AS what${refCol ? `, ${refCol} AS ref` : ''}`
        + ` FROM ${table}`
        + ` WHERE substr(${dateCol}, 6, 5) = ? AND substr(${dateCol}, 1, 4) != ?${extra}`
        + ` ORDER BY ${dateCol} DESC LIMIT ?`,
      ).all(monthDay, thisYear, limit) as Record<string, unknown>[];

      for (const row of rows) {
        const what = String(row['what'] ?? '').trim();
        if (!what) continue;
        found.push({
          kind,
          at: String(row['at']),
          what,
          ref: refCol && row['ref'] !== null && row['ref'] !== undefined ? String(row['ref']) : null,
        });
      }
    };

    // Things the owner wrote or chose to keep. Deliberately *not* activities:
    // "a scheduled job ran a year ago" is not a memory, it is noise with a
    // date on it, and it would drown the four things that are.
    // Each table's own date column — they genuinely differ, and guessing
    // one produces a query that returns nothing and looks like a quiet day.
    scan('link', 'links', 'added_at', 'title', 'id');
    scan('note', 'conversations', 'created_at', 'title', 'id');
    scan('checkin', 'checkins', 'at', 'note', 'day');
    scan('todo', 'todos', 'completed_at', 'title', 'id', " AND completed_at IS NOT NULL");

    return found.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }

  dayFacts(days: number, timeZone: string): {
    day: string; runs: number; failed: number; lateFinish: boolean; todosClosed: number;
  }[] {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    // Built once, not per row (performance audit, round 3): a locale call with
    // a time zone builds a formatter each time, 112 µs against 2.3 µs, and
    // two a row made Home's every visit stall the gateway for 0.26 s.
    const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone });
    const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false });
    const local = (iso: string): { day: string; hour: number } => {
      const at = new Date(iso);
      return { day: dayOf.format(at), hour: Number(hourOf.format(at)) };
    };

    const acc = new Map<string, { runs: number; failed: number; lateFinish: boolean; todosClosed: number }>();
    const at = (day: string): { runs: number; failed: number; lateFinish: boolean; todosClosed: number } => {
      const seen = acc.get(day) ?? { runs: 0, failed: 0, lateFinish: false, todosClosed: 0 };
      acc.set(day, seen);
      return seen;
    };

    const runs = this.db.prepare(
      'SELECT state, created_at, updated_at FROM activities WHERE created_at >= ?',
    ).all(since) as Record<string, unknown>[];

    for (const row of runs) {
      const { day } = local(String(row['created_at']));
      const here = at(day);
      here.runs += 1;
      if (String(row['state']) === 'failed') here.failed += 1;
      // Late is about when the machine stopped, so it reads `updated_at`. A run
      // begun at 21:00 and finished at 02:00 was a late night; one begun at
      // 23:00 and finished in a second was not much of one.
      const ended = local(String(row['updated_at'] ?? row['created_at']));
      if (ended.hour >= 22 || ended.hour < 4) at(ended.day).lateFinish = true;
    }

    const closed = this.db.prepare(
      "SELECT completed_at FROM todos WHERE status != 'open' AND completed_at >= ?",
    ).all(since) as Record<string, unknown>[];

    for (const row of closed) {
      at(local(String(row['completed_at'])).day).todosClosed += 1;
    }

    return [...acc.entries()]
      .map(([day, facts]) => ({ day, ...facts }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  /**
   * Anything still `running` when the process died is not running now.
   *
   * Called once at boot. Without it a crash mid-generation leaves a spinner on
   * the dashboard forever, which is a worse lie than saying it failed.
   */
  failStaleActivities(reason: string): number {
    return this.db.prepare(
      "UPDATE activities SET state = 'failed', detail = ?, updated_at = ? WHERE state = 'running'",
    ).run(reason, now()).changes;
  }

  // ---- the journal ----------------------------------------------------------

  /**
   * Forgets activities older than `cutoff`, and says how many (D-70).
   *
   * The narration got a retention window in D-50 and automation answers in
   * D-64; the rows they hang off never did. The watch sweep alone writes 96 a
   * day, so the table that every screen reads grows without limit while its
   * own children are swept — one table got the sweep and its neighbour did not,
   * which is the shape D-64 was written about.
   *
   * Running ones are never touched, however old the row looks: a long job is
   * not a stale one, and deleting a row mid-flight would strand a card the UI
   * is still updating.
   */
  pruneActivities(cutoff: string): number {
    return this.db.prepare(
      "DELETE FROM activities WHERE created_at < ? AND state != 'running'",
    ).run(cutoff).changes;
  }

  // ---- generated tools ------------------------------------------------------

  putGeneratedTool(tool: {
    id: string; name: string; description: string; language: string;
    inputs: unknown[]; code: string; produces: string; createdAt: string;
  }): void {
    this.db.prepare(`
      INSERT INTO generated_tools (id, name, description, language, inputs, code, produces, created_at)
      VALUES (@id, @name, @description, @language, @inputs, @code, @produces, @createdAt)
      ON CONFLICT(name) DO UPDATE SET
        description = excluded.description, language = excluded.language,
        inputs = excluded.inputs, code = excluded.code, produces = excluded.produces
    `).run({ ...tool, inputs: JSON.stringify(tool.inputs) });
  }

  listGeneratedTools(): {
    id: string; name: string; description: string; language: 'python' | 'node';
    inputs: never[]; code: string; produces: 'file' | 'text'; createdAt: string;
  }[] {
    const rows = this.db
      .prepare('SELECT * FROM generated_tools ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      name: String(r['name']),
      description: String(r['description']),
      language: String(r['language']) as 'python' | 'node',
      inputs: JSON.parse(String(r['inputs'])) as never[],
      code: String(r['code']),
      produces: String(r['produces']) as 'file' | 'text',
      createdAt: String(r['created_at']),
    }));
  }

  deleteGeneratedTool(name: string): boolean {
    return this.db.prepare('DELETE FROM generated_tools WHERE name = ?').run(name).changes > 0;
  }

  // ---- quick links ----------------------------------------------------------

  upsertLink(row: {
    id: string; url: string; label: string | null; title: string;
    category: string; service: string; icon: string; classified: boolean;
    /** Owner-authored. Never written from anything a page said. */
    tags?: string[];
  }): void {
    // Re-pasting a link updates it rather than making a second copy — the url is
    // the identity, and a duplicate list is a list nobody trusts.
    this.db.prepare(`
      INSERT INTO links (id, url, label, title, category, service, icon, classified, tags, added_at)
      VALUES (@id, @url, @label, @title, @category, @service, @icon, @classified, @tags, @addedAt)
      ON CONFLICT(url) DO UPDATE SET
        label = excluded.label, title = excluded.title, category = excluded.category,
        service = excluded.service, icon = excluded.icon, classified = excluded.classified,
        tags = excluded.tags
    `).run({
      ...row,
      classified: row.classified ? 1 : 0,
      tags: JSON.stringify(row.tags ?? []),
      addedAt: now(),
    });
  }

  /**
   * Points a kept link at a new address (D-65).
   *
   * Clears the reachability verdict with it: the old answer was about the old
   * address, and carrying it forward would mark a working link dead until the
   * weekly sweep disagreed.
   */
  retargetLink(id: string, url: string): void {
    this.db.prepare(
      'UPDATE links SET url = ?, reachable = NULL, last_checked_at = NULL WHERE id = ?',
    ).run(url, id);
  }

  /**
   * Records whether a kept link still goes anywhere (D-60).
   *
   * Only the verdict is stored. The fetch happens in the sandbox and its
   * content is discarded — a boolean is the narrowest typed extract there is,
   * so this cannot become a way for a page's text to reach the host.
   */
  recordLinkCheck(id: string, reachable: boolean): void {
    this.db.prepare(
      'UPDATE links SET reachable = ?, last_checked_at = ? WHERE id = ?',
    ).run(reachable ? 1 : 0, now(), id);
  }

  listLinks(): {
    id: string; url: string; label: string | null; title: string;
    category: string; service: string; icon: string; classified: boolean;
    tags: string[]; addedAt: string;
    /** Null until it has been checked; false means the last check failed (D-60). */
    reachable: boolean | null; lastCheckedAt: string | null;
    /** Times opened from the hub, and when last (round 2). */
    opens: number; lastOpenedAt: string | null;
  }[] {
    const rows = this.db.prepare('SELECT * FROM links ORDER BY category, added_at DESC')
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      url: String(r['url']),
      label: (r['label'] as string | null) ?? null,
      title: String(r['title']),
      category: String(r['category']),
      service: String(r['service']),
      icon: String(r['icon']),
      classified: Number(r['classified']) === 1,
      // Null is "never checked", which is every link older than D-60 and is
      // not a fault. Only `false` means the last look failed.
      reachable: r['reachable'] === null || r['reachable'] === undefined
        ? null : Number(r['reachable']) === 1,
      lastCheckedAt: (r['last_checked_at'] as string | null) ?? null,
        // Always a list. Every consumer maps over it, and a row written before the
      // column existed must read as untagged rather than as undefined.
      tags: readTags(r['tags']),
      addedAt: String(r['added_at']),
      opens: Number(r['opens'] ?? 0),
      lastOpenedAt: (r['last_opened_at'] as string | null) ?? null,
    }));
  }

  /** One more open of a kept link (round 2). */
  recordLinkOpen(id: string): boolean {
    return this.db.prepare('UPDATE links SET opens = opens + 1, last_opened_at = ? WHERE id = ?').run(now(), id).changes > 0;
  }

  /** The owner's correction of the category the model guessed (round 2). */
  setLinkCategory(id: string, category: string): boolean {
    return this.db.prepare('UPDATE links SET category = ? WHERE id = ?').run(category, id).changes > 0;
  }

  /** Replaces a link's tags without touching anything the classifier decided. */
  setLinkTags(id: string, tags: string[]): boolean {
    return this.db
      .prepare('UPDATE links SET tags = ? WHERE id = ?')
      .run(JSON.stringify(tags), id).changes > 0;
  }

  // ---- automations the owner writes (D-49) ----------------------------------

  putCustomJob(j: {
    name: string; expression: string; prompt: string; enabled: boolean;
    createdAt: string; lastRunAt: string | null; lastResult: string | null;
    deliver?: string; runAt?: string | null; channel?: string | null;
    /** What to do when it fails, and what to run after it (ledger #152, #153). */
    onFailure?: string; thenRun?: string | null; failCount?: number;
    /** JSON: an effort ceiling and a tool narrowing, both narrowing-only (D-81). */
    guardrails?: string | null;
    /** JSON: conditional next steps, at most six (D-92). */
    branches?: string | null;
    /** A workflow to run instead of the prompt, and its input values as JSON (D-149). */
    workflow?: string | null;
    workflowArgs?: string | null;
  }): void {
    this.db.prepare(`
      INSERT INTO custom_jobs (
        name, expression, prompt, enabled, created_at, last_run_at, last_result, deliver, run_at,
        channel, on_failure, then_run, fail_count, guardrails, branches, workflow, workflow_args
      )
      VALUES (
        @name, @expression, @prompt, @enabled, @createdAt, @lastRunAt, @lastResult, @deliver,
        @runAt, @channel, @onFailure, @thenRun, @failCount, @guardrails, @branches, @workflow, @workflowArgs
      )
      ON CONFLICT(name) DO UPDATE SET
        expression = excluded.expression, prompt = excluded.prompt,
        enabled = excluded.enabled, last_run_at = excluded.last_run_at,
        last_result = excluded.last_result, deliver = excluded.deliver,
        run_at = excluded.run_at, channel = excluded.channel,
        on_failure = excluded.on_failure, then_run = excluded.then_run,
        fail_count = excluded.fail_count, guardrails = excluded.guardrails,
        branches = excluded.branches, workflow = excluded.workflow,
        workflow_args = excluded.workflow_args
    `).run({
      ...j, enabled: j.enabled ? 1 : 0, deliver: j.deliver ?? 'notify',
      // Defaulted: a column added here must not become required of every
      // caller (the lesson from `putActivity`).
      runAt: j.runAt ?? null,
      channel: j.channel ?? null,
      onFailure: j.onFailure ?? 'notify',
      thenRun: j.thenRun ?? null,
      failCount: j.failCount ?? 0,
      guardrails: j.guardrails ?? null,
      branches: j.branches ?? null,
      workflow: j.workflow ?? null,
      workflowArgs: j.workflowArgs ?? null,
    });
  }

  /**
   * One run of an automation, kept (D-64).
   *
   * `last_result` is a single slot overwritten every time, so a weekly summary
   * could be compared with nothing at all.
   */
  appendAutomationRun(name: string, result: string): void {
    this.db.prepare(
      'INSERT INTO automation_runs (id, name, at, result) VALUES (?, ?, ?, ?)',
    ).run(randomUUID(), name, now(), result.slice(0, 4_000));
  }

  /** What an automation has said, newest first. */
  listAutomationRuns(name: string, limit = 20): { at: string; result: string }[] {
    return (this.db.prepare(
      'SELECT at, result FROM automation_runs WHERE name = ? ORDER BY at DESC LIMIT ?',
    ).all(name, Math.min(limit, 100)) as Record<string, unknown>[])
      .map((r) => ({ at: String(r['at']), result: String(r['result']) }));
  }

  /** Forgets runs older than `cutoff`, on the journal's own sweep. */
  pruneAutomationRuns(cutoff: string): number {
    return this.db.prepare('DELETE FROM automation_runs WHERE at < ?').run(cutoff).changes;
  }

  listCustomJobs(): {
    name: string; expression: string; prompt: string; enabled: boolean;
    createdAt: string; lastRunAt: string | null; lastResult: string | null;
    deliver: string;
    /** ISO when this runs once and then stops. Null means recurring (D-60). */
    runAt: string | null;
    /** Which channel its answer goes to. Null means all of them (D-62). */
    channel: string | null;
    /** What to do when it fails, and what to run after it (ledger #152, #153). */
    onFailure: string;
    thenRun: string | null;
    failCount: number;
    /** JSON, or null for every job written before guardrails existed (D-81). */
    guardrails: string | null;
    /** JSON, or null for every job written before branching existed (D-92). */
    branches: string | null;
    /** A workflow to run instead of the prompt, and its args as JSON (D-149). */
    workflow: string | null;
    workflowArgs: string | null;
  }[] {
    const rows = this.db
      .prepare('SELECT * FROM custom_jobs ORDER BY created_at')
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      name: String(r['name']),
      expression: String(r['expression']),
      prompt: String(r['prompt']),
      enabled: Number(r['enabled']) === 1,
      createdAt: String(r['created_at']),
      lastRunAt: (r['last_run_at'] as string | null) ?? null,
      lastResult: (r['last_result'] as string | null) ?? null,
      // 'notify' for every job written before delivery was a choice.
      deliver: String(r['deliver'] ?? 'notify'),
      runAt: (r['run_at'] as string | null) ?? null,
      channel: (r['channel'] as string | null) ?? null,
      // 'notify' for every job written before failure had a policy — the old
      // behaviour, which is what an absent column has to mean.
      onFailure: String(r['on_failure'] ?? 'notify'),
      thenRun: (r['then_run'] as string | null) ?? null,
      failCount: Number(r['fail_count'] ?? 0),
      guardrails: (r['guardrails'] as string | null) ?? null,
      branches: (r['branches'] as string | null) ?? null,
      workflow: (r['workflow'] as string | null) ?? null,
      workflowArgs: (r['workflow_args'] as string | null) ?? null,
    }));
  }

  /**
   * Keep what a job says now, before it is changed (D-82).
   *
   * Called *before* the write, so the row records the state being replaced —
   * which means the newest version row is always the previous configuration
   * and the live one is in `custom_jobs`. Ordering it the other way round
   * makes every restore an off-by-one waiting to happen.
   */
  keepJobVersion(v: {
    name: string; expression: string; prompt: string;
    guardrails: string | null; note?: string;
  }): void {
    this.db.prepare(`
      INSERT INTO custom_job_versions (id, name, at, expression, prompt, guardrails, note)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), v.name, now(), v.expression, v.prompt, v.guardrails, v.note ?? '');
  }

  /**
   * What it used to say, newest first.
   *
   * Bounded: a job edited every day for a year is 365 rows, and nobody reads
   * past the last handful. The cap is generous rather than tight because the
   * rows are tiny and the one you want is occasionally the old one.
   */
  jobVersions(name: string, limit = 20): {
    id: string; at: string; expression: string; prompt: string;
    guardrails: string | null; note: string;
  }[] {
    const rows = this.db.prepare(
      'SELECT id, at, expression, prompt, guardrails, note FROM custom_job_versions'
      + ' WHERE name = ? ORDER BY at DESC LIMIT ?',
    ).all(name, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      at: String(r['at']),
      expression: String(r['expression']),
      prompt: String(r['prompt']),
      guardrails: (r['guardrails'] as string | null) ?? null,
      note: String(r['note'] ?? ''),
    }));
  }

  /** Forgets a job's history along with the job — otherwise it outlives it. */
  deleteJobVersions(name: string): void {
    this.db.prepare('DELETE FROM custom_job_versions WHERE name = ?').run(name);
  }

  deleteCustomJob(name: string): boolean {
    return this.db.prepare('DELETE FROM custom_jobs WHERE name = ?').run(name).changes > 0;
  }

  // ---- trackers: reminders, follow-ups, watches (D-47) ----------------------

  putTracker(t: TrackerRow): void {
    this.db.prepare(`
      INSERT INTO trackers (
        id, kind, what, due_at, satisfied, last_value, created_at, fired_at,
        spec, last_checked_at, consecutive_failures, last_error, paused, outcome,
        settled_at, steps
      )
      VALUES (
        @id, @kind, @what, @dueAt, @satisfied, @lastValue, @createdAt, @firedAt,
        @spec, @lastCheckedAt, @consecutiveFailures, @lastError, @paused, @outcome,
        @settledAt, @steps
      )
      ON CONFLICT(id) DO UPDATE SET
        kind = excluded.kind, what = excluded.what, due_at = excluded.due_at,
        satisfied = excluded.satisfied, last_value = excluded.last_value,
        fired_at = excluded.fired_at, spec = excluded.spec,
        last_checked_at = excluded.last_checked_at,
        consecutive_failures = excluded.consecutive_failures,
        last_error = excluded.last_error,
        paused = excluded.paused, outcome = excluded.outcome,
        settled_at = excluded.settled_at,
        steps = excluded.steps
    `).run({
      ...t,
      satisfied: t.satisfied ? 1 : 0,
      // Defaulted rather than assumed present: better-sqlite3 throws on a
      // missing named parameter, so every column added here would otherwise
      // become required of every caller (the lesson from `putActivity`).
      paused: t.paused ? 1 : 0,
      outcome: t.outcome ?? null,
      settledAt: t.settledAt ?? null,
      steps: t.steps ?? null,
    });
  }

  listTrackers(): TrackerRow[] {
    const rows = this.db
      .prepare('SELECT * FROM trackers ORDER BY created_at')
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      kind: String(r['kind']),
      what: String(r['what']),
      dueAt: (r['due_at'] as string | null) ?? null,
      satisfied: Number(r['satisfied']) === 1,
      paused: Number(r['paused'] ?? 0) === 1,
      outcome: (r['outcome'] as string | null) ?? null,
      settledAt: (r['settled_at'] as string | null) ?? null,
      lastValue: (r['last_value'] as string | null) ?? null,
      createdAt: String(r['created_at']),
      firedAt: (r['fired_at'] as string | null) ?? null,
      spec: (r['spec'] as string | null) ?? null,
      steps: (r['steps'] as string | null) ?? null,
      lastCheckedAt: (r['last_checked_at'] as string | null) ?? null,
      consecutiveFailures: Number(r['consecutive_failures'] ?? 0),
      lastError: (r['last_error'] as string | null) ?? null,
    }));
  }

  // ---- the digest archive ---------------------------------------------------

  /**
   * Every morning, including the quiet ones.
   *
   * A quiet digest is deliberately not *sent* — a daily message that is usually
   * empty trains the owner to stop reading it. It is still recorded, because
   * "nothing happened on eleven of the last fourteen mornings" is the evidence
   * that the silence is working rather than broken.
   */
  putDigest(d: {
    items: { priority: number; text: string }[];
    footer: string; quiet: boolean; delivered: boolean;
  }): string {
    const id = randomUUID();
    this.db.prepare(`
      INSERT INTO digests (id, at, items, footer, quiet, delivered)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, now(), JSON.stringify(d.items), d.footer, d.quiet ? 1 : 0, d.delivered ? 1 : 0);
    return id;
  }

  /** Records "more of this" or "less of this" about one morning topic (D-72). */
  addDigestFeedback(topic: string, signal: 1 | -1): void {
    this.db.prepare(
      'INSERT INTO digest_feedback (id, topic, signal, at) VALUES (?, ?, ?, ?)',
    ).run(randomUUID(), topic, signal, now());
  }

  /**
   * The signals the weighting reads, newest first.
   *
   * Bounded: `weighTopics` already floors anything older than thirty days at
   * a fifth of its weight, so a year of them changes nothing and costs a scan.
   */
  listDigestFeedback(limit = 500): { topic: string; signal: 1 | -1; at: string }[] {
    return (this.db.prepare(
      'SELECT topic, signal, at FROM digest_feedback ORDER BY at DESC LIMIT ?',
    ).all(Math.min(limit, 2_000)) as Record<string, unknown>[])
      .map((r) => ({
        topic: String(r['topic']),
        signal: Number(r['signal']) as 1 | -1,
        at: String(r['at']),
      }));
  }

  listDigests(limit = 30): {
    id: string; at: string;
    items: { priority: number; text: string; topic?: string; sure?: 'guess' }[];
    footer: string; quiet: boolean; delivered: boolean;
  }[] {
    const rows = this.db
      .prepare('SELECT * FROM digests ORDER BY at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => {
      const items = safeParse(String(r['items'] ?? '[]'));
      return {
        id: String(r['id']),
        at: String(r['at']),
        items: Array.isArray(items)
          ? items as { priority: number; text: string; topic?: string }[]
          : [],
        footer: String(r['footer'] ?? ''),
        quiet: Number(r['quiet']) === 1,
        delivered: Number(r['delivered']) === 1,
      };
    });
  }

  // ---- held notifications ---------------------------------------------------

  holdNotification(n: { kind: string; text: string; reason: string }): string {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO held_notifications (id, kind, text, reason, held_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, n.kind, n.text, n.reason, now());
    return id;
  }

  listHeldNotifications(): {
    id: string; kind: string; text: string; reason: string; heldAt: string;
  }[] {
    const rows = this.db
      .prepare('SELECT * FROM held_notifications ORDER BY held_at')
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      kind: String(r['kind']),
      text: String(r['text']),
      reason: String(r['reason']),
      heldAt: String(r['held_at']),
    }));
  }

  releaseHeldNotification(id: string): boolean {
    return this.db.prepare('DELETE FROM held_notifications WHERE id = ?').run(id).changes > 0;
  }

  // ---- registered endpoints -------------------------------------------------

  putEndpoint(e: {
    name: string; url: string; method: string; description: string; createdAt: string;
  }): void {
    this.db.prepare(`
      INSERT INTO endpoints (name, url, method, description, created_at)
      VALUES (@name, @url, @method, @description, @createdAt)
      ON CONFLICT(name) DO UPDATE SET
        url = excluded.url, method = excluded.method, description = excluded.description
    `).run(e);
  }

  /** Records whether a registered endpoint still answers (D-62). */
  /**
   * What she keeps that no longer answers (D-64).
   *
   * One reader for both surfaces — the morning digest and Home's attention
   * band — because two counts of the same thing drift, and the second one to
   * be written is always the one nobody notices is wrong.
   *
   * `reachable IS 0` and not `IS NOT 1`: null means never checked, which is
   * every row older than the sweep and is not a fault.
   */
  unreachableKept(): { links: number; endpoints: number } {
    const one = (table: string): number => Number(
      (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE reachable IS 0`)
        .get() as { n: number }).n,
    );
    return { links: one('links'), endpoints: one('endpoints') };
  }

  recordEndpointCheck(name: string, reachable: boolean): void {
    this.db.prepare(
      'UPDATE endpoints SET reachable = ?, last_checked_at = ? WHERE name = ?',
    ).run(reachable ? 1 : 0, now(), name);
  }

  listEndpoints(): {
    name: string; url: string; method: string; description: string; createdAt: string;
    /** Null until checked; false means the last look failed (D-62). */
    reachable: boolean | null; lastCheckedAt: string | null;
  }[] {
    const rows = this.db
      .prepare('SELECT * FROM endpoints ORDER BY name')
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      name: String(r['name']),
      url: String(r['url']),
      method: String(r['method']),
      description: String(r['description'] ?? ''),
      createdAt: String(r['created_at']),
      // Null is "never checked", which is every endpoint older than D-62.
      reachable: r['reachable'] === null || r['reachable'] === undefined
        ? null : Number(r['reachable']) === 1,
      lastCheckedAt: (r['last_checked_at'] as string | null) ?? null,
    }));
  }

  deleteEndpoint(name: string): boolean {
    return this.db.prepare('DELETE FROM endpoints WHERE name = ?').run(name).changes > 0;
  }

  deleteTracker(id: string): boolean {
    return this.db.prepare('DELETE FROM trackers WHERE id = ?').run(id).changes > 0;
  }

  // ---- watch history --------------------------------------------------------

  /**
   * One line per check, including the boring ones.
   *
   * The unchanged checks are the point: they turn "it has said nothing" into
   * "it looked forty times and nothing happened", which is the difference
   * between a watch the owner trusts and one they wonder about.
   */
  recordWatchCheck(c: {
    trackerId: string; outcome: 'unchanged' | 'fired' | 'failed';
    detail?: string | null; state?: string | null;
  }): void {
    this.db.prepare(`
      INSERT INTO watch_checks (id, tracker_id, at, outcome, detail, state)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), c.trackerId, now(), c.outcome, c.detail ?? null, c.state ?? null);
  }

  /**
   * Everything that actually changed since a moment, across every watch (D-72).
   *
   * `listWatchChecks` answers "how has this one been getting on", which is the
   * right question on a watch's own row and the wrong one for the brief the
   * owner gets on coming back — that needs one list, and asking per tracker
   * means a query per watch and a merge in JavaScript.
   *
   * Only `fired` rows: `unchanged` is the normal case and silence is a feature
   * (Blueprint §3), and `failed` is the health sweep's subject, not this one's.
   */
  watchChangesSince(since: string, limit = 20): {
    what: string; at: string; detail: string | null;
  }[] {
    const rows = this.db.prepare(`
      SELECT t.what AS what, c.at AS at, c.detail AS detail
      FROM watch_checks c
      JOIN trackers t ON t.id = c.tracker_id
      WHERE c.outcome = 'fired' AND c.at > ?
      ORDER BY c.at DESC LIMIT ?
    `).all(since, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      what: String(r['what']),
      at: String(r['at']),
      detail: (r['detail'] as string | null) ?? null,
    }));
  }

  /** How a watch has been getting on, without listing every row. */
  watchCheckSummary(trackerId: string): { checks: number; fired: number; failed: number } {
    const row = this.db.prepare(`
      SELECT
        COUNT(*) AS checks,
        SUM(CASE WHEN outcome = 'fired'  THEN 1 ELSE 0 END) AS fired,
        SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) AS failed
      FROM watch_checks WHERE tracker_id = ?
    `).get(trackerId) as Record<string, unknown>;

    return {
      checks: Number(row['checks'] ?? 0),
      fired: Number(row['fired'] ?? 0),
      failed: Number(row['failed'] ?? 0),
    };
  }

  /**
   * Keeps the most recent checks per watch and drops the rest.
   *
   * A watch polled every fifteen minutes writes ~35,000 rows a year, and the
   * value of a check decays fast — the last couple of hundred answer every
   * question the owner actually asks of the history.
   */
  pruneWatchChecks(keep = 200): number {
    return this.db.prepare(`
      DELETE FROM watch_checks WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY tracker_id ORDER BY at DESC) AS position
          FROM watch_checks
        ) WHERE position > ?
      )
    `).run(keep).changes;
  }

  deleteLink(id: string): boolean {
    return this.db.prepare('DELETE FROM links WHERE id = ?').run(id).changes > 0;
  }

  // ---- dashboard sessions ---------------------------------------------------

  putSessionHash(tokenHash: string, expiresAt: string): void {
    this.db
      .prepare('INSERT OR REPLACE INTO ui_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)')
      .run(tokenHash, expiresAt, now());
  }

  /** Expiry as stored, or null when the hash is unknown. */
  getSessionExpiry(tokenHash: string): string | null {
    const row = this.db
      .prepare('SELECT expires_at FROM ui_sessions WHERE token_hash = ?')
      .get(tokenHash) as { expires_at?: string } | undefined;
    return row?.expires_at ?? null;
  }

  deleteSessionHash(tokenHash: string): void {
    this.db.prepare('DELETE FROM ui_sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteAllSessions(): void {
    this.db.prepare('DELETE FROM ui_sessions').run();
  }

  /** Sweeps what has aged out. Cheap, and keeps the table from growing forever. */
  deleteExpiredSessions(at: string = now()): number {
    return this.db.prepare('DELETE FROM ui_sessions WHERE expires_at <= ?').run(at).changes;
  }

  /** Hashes only — there is nothing else in there to list (asserted by a test). */
  listSessionTokens(): string[] {
    return (this.db.prepare('SELECT token_hash FROM ui_sessions').all() as { token_hash: string }[])
      .map((r) => r.token_hash);
  }

  recordRejectedSender(channel: string, sender: string): void {
    this.db
      .prepare('INSERT INTO rejected_senders (channel, sender, at) VALUES (?, ?, ?)')
      .run(channel, sender, now());
  }

  // --- Record types the owner invented (D-103) --------------------------------

  // --- Not now, and being told she is wrong (D-126, D-128) -------------------

  snoozeTopic(topic: string, until: string): void {
    this.db.prepare(
      'INSERT INTO digest_snoozes (topic, until, at) VALUES (?, ?, ?)'
      + ' ON CONFLICT(topic) DO UPDATE SET until = excluded.until, at = excluded.at',
    ).run(topic, until, now());
  }

  /** Only the ones still in force. A past snooze is not a setting to keep. */
  snoozedTopics(today: string): { topic: string; until: string }[] {
    const rows = this.db.prepare(
      'SELECT topic, until FROM digest_snoozes WHERE until > ? ORDER BY until',
    ).all(today) as Record<string, unknown>[];
    return rows.map((r) => ({ topic: String(r['topic']), until: String(r['until']) }));
  }

  wakeTopic(topic: string): boolean {
    return this.db.prepare('DELETE FROM digest_snoozes WHERE topic = ?').run(topic).changes > 0;
  }

  // --- Paperwork attached to a record (D-113) --------------------------------

  // --- A kept copy of a saved page (D-109) ------------------------------------

  /**
   * Untrusted page text, kept for the owner to read.
   *
   * See the migration: display-only, no tool reads it, absent from search. The
   * text is capped because a copy of a page is a convenience and an archive of
   * every page in full is a different product with different problems.
   */
  keepSnapshot(linkId: string, title: string, text: string): void {
    const kept = text.slice(0, 200_000);
    this.db.prepare(
      'INSERT INTO link_snapshots (link_id, title, text, words, at) VALUES (?, ?, ?, ?, ?)'
      + ' ON CONFLICT(link_id) DO UPDATE SET title = excluded.title,'
      + ' text = excluded.text, words = excluded.words, at = excluded.at',
    ).run(linkId, title, kept, kept.split(/\s+/).filter(Boolean).length, now());
  }

  snapshot(linkId: string): { title: string; text: string; words: number; at: string } | null {
    const row = this.db.prepare('SELECT * FROM link_snapshots WHERE link_id = ?')
      .get(linkId) as Record<string, unknown> | undefined;
    return row
      ? {
        title: String(row['title'] ?? ''),
        text: String(row['text'] ?? ''),
        words: Number(row['words'] ?? 0),
        at: String(row['at']),
      }
      : null;
  }

  /** Which links have a copy, and how old it is. For the list, without the text. */
  snapshotAges(): Map<string, { at: string; words: number }> {
    const rows = this.db.prepare('SELECT link_id, at, words FROM link_snapshots')
      .all() as Record<string, unknown>[];
    return new Map(rows.map((r) => [
      String(r['link_id']),
      { at: String(r['at']), words: Number(r['words'] ?? 0) },
    ]));
  }

  // --- Saved record views (D-104) and links between records (D-105) ----------

  // --- Drafts (D-99) ---------------------------------------------------------

  /**
   * A page a run opened, recorded where the page's text cannot reach (D-100).
   *
   * Best-effort by design: the record exists to *check* a report, so failing to
   * write one must never fail the fetch that the owner is waiting on.
   */
  recordPageRead(taskId: string, url: string, title: string): void {
    try {
      this.db.prepare(
        'INSERT INTO page_reads (id, task_id, url, title, at) VALUES (?, ?, ?, ?, ?)',
      ).run(randomUUID(), taskId, url, title, now());
    } catch {
      // See above.
    }
  }

  /** Every page one run opened, oldest first, de-duplicated by address. */
  pagesRead(taskId: string): { url: string; title: string }[] {
    const rows = this.db.prepare(
      'SELECT DISTINCT url, title FROM page_reads WHERE task_id = ? ORDER BY at',
    ).all(taskId) as Record<string, unknown>[];
    return rows.map((r) => ({ url: String(r['url']), title: String(r['title'] ?? '') }));
  }

  // ---------------------------------------------------------------------------

  private hydrate(row: Record<string, unknown>): TaskRow {
    return {
      id: String(row['id']),
      state: row['state'] as TaskState,
      source: String(row['source']),
      payload: JSON.parse(String(row['payload'])) as unknown,
      dedupeKey: (row['dedupe_key'] as string | null) ?? null,
      attempts: Number(row['attempts']),
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at']),
    };
  }
}
