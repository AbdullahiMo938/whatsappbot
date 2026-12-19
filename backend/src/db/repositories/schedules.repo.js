// Schedules are stored across three tables; this repository presents them as
// plain objects: { id, name, cron, timezone, enabled, groupIds[], messages[] }.
export class SchedulesRepository {
  constructor(db) {
    this.db = db;
    this.q = {
      all: db.prepare('SELECT * FROM schedules ORDER BY created_at, id'),
      one: db.prepare('SELECT * FROM schedules WHERE id = ?'),
      groups: db.prepare('SELECT group_id FROM schedule_groups WHERE schedule_id = ? ORDER BY position'),
      messages: db.prepare('SELECT body FROM schedule_messages WHERE schedule_id = ? ORDER BY position'),
      insert: db.prepare(`INSERT INTO schedules (id, name, cron, timezone, enabled)
                          VALUES (@id, @name, @cron, @timezone, @enabled)`),
      update: db.prepare(`UPDATE schedules SET name=@name, cron=@cron, timezone=@timezone, enabled=@enabled,
                          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=@id`),
      setEnabled: db.prepare(`UPDATE schedules SET enabled=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`),
      del: db.prepare('DELETE FROM schedules WHERE id = ?'),
      clearGroups: db.prepare('DELETE FROM schedule_groups WHERE schedule_id = ?'),
      clearMessages: db.prepare('DELETE FROM schedule_messages WHERE schedule_id = ?'),
      addGroup: db.prepare('INSERT INTO schedule_groups (schedule_id, group_id, position) VALUES (?, ?, ?)'),
      addMessage: db.prepare('INSERT INTO schedule_messages (schedule_id, position, body) VALUES (?, ?, ?)'),
      count: db.prepare('SELECT COUNT(*) FROM schedules').pluck(),
    };
  }

  #hydrate(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      cron: row.cron,
      timezone: row.timezone,
      enabled: !!row.enabled,
      groupIds: this.q.groups.pluck().all(row.id),
      messages: this.q.messages.pluck().all(row.id),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  #writeChildren(s) {
    this.q.clearGroups.run(s.id);
    this.q.clearMessages.run(s.id);
    [...new Set(s.groupIds)].forEach((g, i) => this.q.addGroup.run(s.id, g, i));
    s.messages.forEach((m, i) => this.q.addMessage.run(s.id, i, m));
  }

  #params(s) {
    return { id: s.id, name: s.name ?? '', cron: s.cron, timezone: s.timezone ?? null, enabled: s.enabled === false ? 0 : 1 };
  }

  list() {
    return this.q.all.all().map((r) => this.#hydrate(r));
  }

  get(id) {
    return this.#hydrate(this.q.one.get(id));
  }

  count() {
    return this.q.count.get();
  }

  create(s) {
    this.db.transaction(() => {
      this.q.insert.run(this.#params(s));
      this.#writeChildren(s);
    })();
    return this.get(s.id);
  }

  update(s) {
    const changed = this.db.transaction(() => {
      const { changes } = this.q.update.run(this.#params(s));
      if (changes) this.#writeChildren(s);
      return changes;
    })();
    return changed ? this.get(s.id) : null;
  }

  setEnabled(id, enabled) {
    return this.q.setEnabled.run(enabled ? 1 : 0, id).changes > 0;
  }

  delete(id) {
    return this.q.del.run(id).changes > 0;
  }
}
