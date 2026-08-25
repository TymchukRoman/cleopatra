import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { RunReceipt } from '../activity/receipt.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertTransition, type TaskState } from '@cleo/shared';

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

export interface ProjectRow {
  id: string;
  name: string;
  summary: string;
  state: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFactRow {
  id: string;
  projectId: string;
  kind: string;
  title: string;
  body: string;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationRow {
  id: string;
  title: string;
  surface: string;
  projectId: string | null;
  sessionKey: string;
  /** How many messages it holds — the list needs it and a second query would not. */
  messages: number;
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
  projectId: string | null;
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
  lastValue: string | null;
  createdAt: string;
  firedAt: string | null;
  /** JSON `WatchSpec`. NULL is the original whole-page hash. */
  spec: string | null;
  lastCheckedAt: string | null;
  consecutiveFailures: number;
  lastError: string | null;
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

function toProject(r: Record<string, unknown>): ProjectRow {
  return {
    id: String(r['id']), name: String(r['name']), summary: String(r['summary']),
    state: String(r['state']), createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

function toConversation(r: Record<string, unknown>): ConversationRow {
  return {
    id: String(r['id']), title: String(r['title']), surface: String(r['surface']),
    projectId: (r['project_id'] as string | null) ?? null,
    sessionKey: String(r['session_key']),
    messages: Number(r['messages'] ?? 0),
    createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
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
    projectId: (r['project_id'] as string | null) ?? null,
    steps: Array.isArray(steps) ? (steps as ActivityStep[]) : [],
    createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

export class Store {
  private readonly db: Database.Database;

  private constructor(db: Database.Database) {
    this.db = db;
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

  taskHistory(id: string): TransitionRow[] {
    const rows = this.db
      .prepare('SELECT * FROM task_transitions WHERE task_id = ? ORDER BY id')
      .all(id) as Record<string, unknown>[];
    return rows.map((r) => ({
      taskId: String(r['task_id']),
      fromState: r['from_state'] as TaskState,
      toState: r['to_state'] as TaskState,
      reason: (r['reason'] as string | null) ?? null,
      at: String(r['at']),
    }));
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

  putRepo(repo: { id: string; name: string; root: string; addedAt: string }): void {
    this.db.prepare(`
      INSERT INTO repos (id, name, root, added_at) VALUES (@id, @name, @root, @addedAt)
      ON CONFLICT(root) DO UPDATE SET name = excluded.name
    `).run(repo);
  }

  listRepos(): { id: string; name: string; root: string; addedAt: string }[] {
    const rows = this.db.prepare('SELECT * FROM repos ORDER BY added_at').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']), name: String(r['name']),
      root: String(r['root']), addedAt: String(r['added_at']),
    }));
  }

  deleteRepo(id: string): boolean {
    return this.db.prepare('DELETE FROM repos WHERE id = ?').run(id).changes > 0;
  }

  putWorkflow(w: {
    id: string; repoId: string; task: string; state: string;
    steps: unknown; stoppedBy: string | null; createdAt: string;
    /** Who was hired and why (issue 2). Stored inside the steps JSON — see below. */
    crew?: string[]; reason?: string;
  }): void {
    /**
     * `crew` and `reason` ride inside the steps column.
     *
     * Deliberately not new columns: this table already stores its interesting
     * half as JSON, and a migration for two fields that are only ever read back
     * together with the steps buys nothing. The read below tolerates rows
     * written before either field existed.
     */
    this.db.prepare(`
      INSERT INTO workflows (id, repo_id, task, state, steps, stopped_by, created_at, updated_at)
      VALUES (@id, @repoId, @task, @state, @steps, @stoppedBy, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        state = excluded.state, steps = excluded.steps,
        stopped_by = excluded.stopped_by, updated_at = excluded.updated_at
    `).run({
      ...w,
      steps: JSON.stringify({ steps: w.steps, crew: w.crew ?? [], reason: w.reason ?? '' }),
      updatedAt: now(),
    });
  }

  listWorkflows(repoId?: string): {
    id: string; repoId: string; task: string; state: string;
    steps: unknown; stoppedBy: string | null; createdAt: string; updatedAt: string;
    crew: string[]; reason: string;
  }[] {
    const rows = (repoId
      ? this.db.prepare('SELECT * FROM workflows WHERE repo_id = ? ORDER BY created_at DESC').all(repoId)
      : this.db.prepare('SELECT * FROM workflows ORDER BY created_at DESC').all()) as Record<string, unknown>[];

    return rows.map((r) => {
      /**
       * Rows written before the crew existed hold a bare array.
       *
       * Read rather than migrated: a workflow row is a record of something that
       * already happened, and rewriting history to add a field nobody knew at
       * the time would be inventing it.
       */
      const stored = JSON.parse(String(r['steps'])) as unknown;
      const wrapped = Array.isArray(stored)
        ? { steps: stored, crew: [] as string[], reason: '' }
        : stored as { steps: unknown; crew?: string[]; reason?: string };

      return {
        id: String(r['id']),
        repoId: String(r['repo_id']),
        task: String(r['task']),
        state: String(r['state']),
        steps: wrapped.steps,
        crew: wrapped.crew ?? [],
        reason: wrapped.reason ?? '',
        stoppedBy: (r['stopped_by'] as string | null) ?? null,
        createdAt: String(r['created_at']),
        updatedAt: String(r['updated_at']),
      };
    });
  }

  // ---- projects: the workspace ----------------------------------------------

  putProject(p: { id: string; name: string; summary: string; state: string; createdAt: string }): void {
    this.db.prepare(`
      INSERT INTO projects (id, name, summary, state, created_at, updated_at)
      VALUES (@id, @name, @summary, @state, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, summary = excluded.summary,
        state = excluded.state, updated_at = excluded.updated_at
    `).run({ ...p, updatedAt: now() });
  }

  listProjects(): ProjectRow[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Record<string, unknown>[];
    return rows.map(toProject);
  }

  getProject(id: string): ProjectRow | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? toProject(row) : null;
  }

  deleteProject(id: string): boolean {
    return this.db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
  }

  linkRepoToProject(projectId: string, repoId: string): void {
    this.db.prepare(
      'INSERT OR IGNORE INTO project_repos (project_id, repo_id) VALUES (?, ?)',
    ).run(projectId, repoId);
  }

  unlinkRepoFromProject(projectId: string, repoId: string): boolean {
    return this.db.prepare(
      'DELETE FROM project_repos WHERE project_id = ? AND repo_id = ?',
    ).run(projectId, repoId).changes > 0;
  }

  projectRepoIds(projectId: string): string[] {
    const rows = this.db.prepare(
      'SELECT repo_id FROM project_repos WHERE project_id = ?',
    ).all(projectId) as Record<string, unknown>[];
    return rows.map((r) => String(r['repo_id']));
  }

  putProjectFact(f: {
    id: string; projectId: string; kind: string; title: string;
    body: string; source: string; createdAt: string;
  }): void {
    this.db.prepare(`
      INSERT INTO project_facts (id, project_id, kind, title, body, source, created_at, updated_at)
      VALUES (@id, @projectId, @kind, @title, @body, @source, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        kind = excluded.kind, title = excluded.title,
        body = excluded.body, updated_at = excluded.updated_at
    `).run({ ...f, updatedAt: now() });
  }

  listProjectFacts(projectId: string): ProjectFactRow[] {
    const rows = this.db.prepare(
      'SELECT * FROM project_facts WHERE project_id = ? ORDER BY updated_at DESC',
    ).all(projectId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']), projectId: String(r['project_id']),
      kind: String(r['kind']), title: String(r['title']), body: String(r['body']),
      source: String(r['source']), createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
    }));
  }

  deleteProjectFact(id: string): boolean {
    return this.db.prepare('DELETE FROM project_facts WHERE id = ?').run(id).changes > 0;
  }

  // ---- conversations --------------------------------------------------------

  createConversation(c: {
    id: string; title: string; surface: string; projectId: string | null; sessionKey: string;
  }): ConversationRow {
    const at = now();
    this.db.prepare(`
      INSERT INTO conversations (id, title, surface, project_id, session_key, created_at, updated_at)
      VALUES (@id, @title, @surface, @projectId, @sessionKey, @at, @at)
    `).run({ ...c, at });
    return { ...c, messages: 0, createdAt: at, updatedAt: at };
  }

  getConversation(id: string): ConversationRow | null {
    const row = this.db.prepare(`
      SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages
      FROM conversations c WHERE c.id = ?
    `).get(id) as Record<string, unknown> | undefined;
    return row ? toConversation(row) : null;
  }

  listConversations(filter: { projectId?: string | null; limit?: number } = {}): ConversationRow[] {
    const limit = Math.min(filter.limit ?? 50, 200);
    const rows = (filter.projectId === undefined
      ? this.db.prepare(`
          SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages
          FROM conversations c ORDER BY c.updated_at DESC LIMIT ?
        `).all(limit)
      : this.db.prepare(`
          SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages
          FROM conversations c WHERE c.project_id IS ? ORDER BY c.updated_at DESC LIMIT ?
        `).all(filter.projectId, limit)) as Record<string, unknown>[];
    return rows.map(toConversation);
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

  listMessages(conversationId: string, limit = 500): MessageRow[] {
    const rows = this.db.prepare(
      'SELECT * FROM messages WHERE conversation_id = ? ORDER BY at LIMIT ?',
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
        id, kind, label, state, detail, ref, project_id, steps, receipt, task_id,
        created_at, updated_at
      )
      VALUES (
        @id, @kind, @label, @state, @detail, @ref, @projectId, @steps, @receipt, @taskId,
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
  activityCountsByDay(days = 7): { day: string; count: number }[] {
    const rows = this.db.prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
      FROM activities WHERE created_at >= ?
      GROUP BY day
    `).all(new Date(Date.now() - days * 86_400_000).toISOString()) as Record<string, unknown>[];

    const counted = new Map(rows.map((r) => [String(r['day']), Number(r['count'])]));
    // Every day present, including the empty ones. A sparkline that silently
    // omits quiet days draws a straight line through a week that had a gap.
    return Array.from({ length: days }, (_, i) => {
      const at = new Date(Date.now() - (days - 1 - i) * 86_400_000);
      const day = at.toISOString().slice(0, 10);
      return { day, count: counted.get(day) ?? 0 };
    });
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
    projectId?: string | null;
    /** Owner-authored. Never written from anything a page said. */
    tags?: string[];
  }): void {
    // Re-pasting a link updates it rather than making a second copy — the url is
    // the identity, and a duplicate list is a list nobody trusts.
    this.db.prepare(`
      INSERT INTO links (id, url, label, title, category, service, icon, classified, project_id, tags, added_at)
      VALUES (@id, @url, @label, @title, @category, @service, @icon, @classified, @projectId, @tags, @addedAt)
      ON CONFLICT(url) DO UPDATE SET
        label = excluded.label, title = excluded.title, category = excluded.category,
        service = excluded.service, icon = excluded.icon, classified = excluded.classified,
        project_id = excluded.project_id, tags = excluded.tags
    `).run({
      ...row,
      classified: row.classified ? 1 : 0,
      projectId: row.projectId ?? null,
      tags: JSON.stringify(row.tags ?? []),
      addedAt: now(),
    });
  }

  listLinks(filter: { projectId?: string | null } = {}): {
    id: string; url: string; label: string | null; title: string;
    category: string; service: string; icon: string; classified: boolean;
    projectId: string | null; tags: string[]; addedAt: string;
  }[] {
    const rows = (filter.projectId === undefined
      ? this.db.prepare('SELECT * FROM links ORDER BY category, added_at DESC').all()
      : this.db.prepare(
        'SELECT * FROM links WHERE project_id IS ? ORDER BY category, added_at DESC',
      ).all(filter.projectId)) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      url: String(r['url']),
      label: (r['label'] as string | null) ?? null,
      title: String(r['title']),
      category: String(r['category']),
      service: String(r['service']),
      icon: String(r['icon']),
      classified: Number(r['classified']) === 1,
      projectId: (r['project_id'] as string | null) ?? null,
      // Always a list. Every consumer maps over it, and a row written before the
      // column existed must read as untagged rather than as undefined.
      tags: readTags(r['tags']),
      addedAt: String(r['added_at']),
    }));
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
    deliver?: string;
  }): void {
    this.db.prepare(`
      INSERT INTO custom_jobs (
        name, expression, prompt, enabled, created_at, last_run_at, last_result, deliver
      )
      VALUES (
        @name, @expression, @prompt, @enabled, @createdAt, @lastRunAt, @lastResult, @deliver
      )
      ON CONFLICT(name) DO UPDATE SET
        expression = excluded.expression, prompt = excluded.prompt,
        enabled = excluded.enabled, last_run_at = excluded.last_run_at,
        last_result = excluded.last_result, deliver = excluded.deliver
    `).run({ ...j, enabled: j.enabled ? 1 : 0, deliver: j.deliver ?? 'notify' });
  }

  listCustomJobs(): {
    name: string; expression: string; prompt: string; enabled: boolean;
    createdAt: string; lastRunAt: string | null; lastResult: string | null;
    deliver: string;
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
    }));
  }

  deleteCustomJob(name: string): boolean {
    return this.db.prepare('DELETE FROM custom_jobs WHERE name = ?').run(name).changes > 0;
  }

  // ---- trackers: reminders, follow-ups, watches (D-47) ----------------------

  putTracker(t: TrackerRow): void {
    this.db.prepare(`
      INSERT INTO trackers (
        id, kind, what, due_at, satisfied, last_value, created_at, fired_at,
        spec, last_checked_at, consecutive_failures, last_error
      )
      VALUES (
        @id, @kind, @what, @dueAt, @satisfied, @lastValue, @createdAt, @firedAt,
        @spec, @lastCheckedAt, @consecutiveFailures, @lastError
      )
      ON CONFLICT(id) DO UPDATE SET
        kind = excluded.kind, what = excluded.what, due_at = excluded.due_at,
        satisfied = excluded.satisfied, last_value = excluded.last_value,
        fired_at = excluded.fired_at, spec = excluded.spec,
        last_checked_at = excluded.last_checked_at,
        consecutive_failures = excluded.consecutive_failures,
        last_error = excluded.last_error
    `).run({ ...t, satisfied: t.satisfied ? 1 : 0 });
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
      lastValue: (r['last_value'] as string | null) ?? null,
      createdAt: String(r['created_at']),
      firedAt: (r['fired_at'] as string | null) ?? null,
      spec: (r['spec'] as string | null) ?? null,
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

  listDigests(limit = 30): {
    id: string; at: string; items: { priority: number; text: string }[];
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
        items: Array.isArray(items) ? items as { priority: number; text: string }[] : [],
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

  listEndpoints(): {
    name: string; url: string; method: string; description: string; createdAt: string;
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
    trackerId: string; outcome: 'unchanged' | 'fired' | 'failed'; detail?: string | null;
  }): void {
    this.db.prepare(`
      INSERT INTO watch_checks (id, tracker_id, at, outcome, detail)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), c.trackerId, now(), c.outcome, c.detail ?? null);
  }

  listWatchChecks(trackerId: string, limit = 50): {
    at: string; outcome: string; detail: string | null;
  }[] {
    const rows = this.db
      .prepare('SELECT at, outcome, detail FROM watch_checks WHERE tracker_id = ? ORDER BY at DESC LIMIT ?')
      .all(trackerId, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      at: String(r['at']),
      outcome: String(r['outcome']),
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
