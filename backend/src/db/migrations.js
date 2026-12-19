// Ordered, append-only schema migrations. Never edit a shipped migration:
// add a new one with the next version number instead.
export const migrations = [
  {
    version: 1,
    name: 'initial schema',
    up: `
      CREATE TABLE groups (
        id            TEXT PRIMARY KEY,            -- WhatsApp id, e.g. 1203…@g.us
        name          TEXT NOT NULL DEFAULT '',
        is_favourite  INTEGER NOT NULL DEFAULT 0,
        last_seen_at  TEXT,                        -- last time WhatsApp reported it
        created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE templates (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        body        TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE schedules (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL DEFAULT '',
        cron        TEXT NOT NULL,
        timezone    TEXT,                          -- NULL = use the global setting
        enabled     INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      -- Group ids are stored as text (not a foreign key to groups) so a schedule
      -- can target a group before the group list has been synced.
      CREATE TABLE schedule_groups (
        schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        group_id    TEXT NOT NULL,
        position    INTEGER NOT NULL,
        PRIMARY KEY (schedule_id, group_id)
      );

      CREATE TABLE schedule_messages (
        schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        position    INTEGER NOT NULL,
        body        TEXT NOT NULL,
        PRIMARY KEY (schedule_id, position)
      );

      CREATE TABLE settings (
        key         TEXT PRIMARY KEY,
        value       TEXT NOT NULL,                 -- JSON encoded
        updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      CREATE TABLE message_history (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        schedule_id  TEXT REFERENCES schedules(id) ON DELETE SET NULL,
        group_id     TEXT,
        body         TEXT,
        status       TEXT NOT NULL CHECK (status IN ('sent','failed','skipped')),
        error        TEXT,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_history_created ON message_history(created_at DESC);
      CREATE INDEX idx_history_schedule ON message_history(schedule_id, created_at DESC);
      CREATE INDEX idx_history_status ON message_history(status, created_at DESC);
    `,
  },
  {
    version: 2,
    name: 'group details and active flag',
    up: `
      ALTER TABLE groups ADD COLUMN active            INTEGER NOT NULL DEFAULT 1; -- 0 = no longer a member
      ALTER TABLE groups ADD COLUMN participant_count INTEGER;
      ALTER TABLE groups ADD COLUMN admins_only       INTEGER NOT NULL DEFAULT 0; -- only admins may post
      ALTER TABLE groups ADD COLUMN can_send          INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    version: 3,
    name: 'flexible recurrence, active window and run tracking',
    up: `
      ALTER TABLE schedules ADD COLUMN recurrence   TEXT;   -- JSON, see scheduling/recurrence.js
      ALTER TABLE schedules ADD COLUMN starts_at    TEXT;   -- wall time in the schedule timezone
      ALTER TABLE schedules ADD COLUMN ends_at      TEXT;
      ALTER TABLE schedules ADD COLUMN last_run_at  TEXT;   -- UTC ISO
      ALTER TABLE schedules ADD COLUMN completed_at TEXT;   -- set when a schedule has finished for good
      UPDATE schedules SET recurrence = json_object('type', 'cron', 'cron', cron) WHERE recurrence IS NULL;
    `,
  },
  {
    version: 4,
    name: 'schedule messages can link to templates',
    up: `
      -- NULL = the message text is stored inline in body.
      ALTER TABLE schedule_messages ADD COLUMN template_id INTEGER REFERENCES templates(id);
      CREATE INDEX idx_schedule_messages_template ON schedule_messages(template_id);
    `,
  },
];
