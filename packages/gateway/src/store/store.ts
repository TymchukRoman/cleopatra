import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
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

interface Migration {
  version: number;
  sql: string;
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
];

const now = (): string => new Date().toISOString();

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

  // ---- projects and workflows -----------------------------------------------

  putProject(project: { id: string; name: string; root: string; addedAt: string }): void {
    this.db.prepare(`
      INSERT INTO projects (id, name, root, added_at) VALUES (@id, @name, @root, @addedAt)
      ON CONFLICT(root) DO UPDATE SET name = excluded.name
    `).run(project);
  }

  listProjects(): { id: string; name: string; root: string; addedAt: string }[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY added_at').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r['id']), name: String(r['name']),
      root: String(r['root']), addedAt: String(r['added_at']),
    }));
  }

  deleteProject(id: string): boolean {
    return this.db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
  }

  putWorkflow(w: {
    id: string; projectId: string; task: string; state: string;
    steps: unknown; stoppedBy: string | null; createdAt: string;
  }): void {
    this.db.prepare(`
      INSERT INTO workflows (id, project_id, task, state, steps, stopped_by, created_at, updated_at)
      VALUES (@id, @projectId, @task, @state, @steps, @stoppedBy, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        state = excluded.state, steps = excluded.steps,
        stopped_by = excluded.stopped_by, updated_at = excluded.updated_at
    `).run({ ...w, steps: JSON.stringify(w.steps), updatedAt: now() });
  }

  listWorkflows(projectId?: string): {
    id: string; projectId: string; task: string; state: string;
    steps: unknown; stoppedBy: string | null; createdAt: string; updatedAt: string;
  }[] {
    const rows = (projectId
      ? this.db.prepare('SELECT * FROM workflows WHERE project_id = ? ORDER BY created_at DESC').all(projectId)
      : this.db.prepare('SELECT * FROM workflows ORDER BY created_at DESC').all()) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r['id']),
      projectId: String(r['project_id']),
      task: String(r['task']),
      state: String(r['state']),
      steps: JSON.parse(String(r['steps'])) as unknown,
      stoppedBy: (r['stopped_by'] as string | null) ?? null,
      createdAt: String(r['created_at']),
      updatedAt: String(r['updated_at']),
    }));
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
  }): void {
    // Re-pasting a link updates it rather than making a second copy — the url is
    // the identity, and a duplicate list is a list nobody trusts.
    this.db.prepare(`
      INSERT INTO links (id, url, label, title, category, service, icon, classified, added_at)
      VALUES (@id, @url, @label, @title, @category, @service, @icon, @classified, @addedAt)
      ON CONFLICT(url) DO UPDATE SET
        label = excluded.label, title = excluded.title, category = excluded.category,
        service = excluded.service, icon = excluded.icon, classified = excluded.classified
    `).run({ ...row, classified: row.classified ? 1 : 0, addedAt: now() });
  }

  listLinks(): {
    id: string; url: string; label: string | null; title: string;
    category: string; service: string; icon: string; classified: boolean; addedAt: string;
  }[] {
    const rows = this.db
      .prepare('SELECT * FROM links ORDER BY category, added_at DESC')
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
      addedAt: String(r['added_at']),
    }));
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
