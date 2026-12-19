// Schedules are stored across three tables; this repository presents them as
// plain objects:
//   { id, name, recurrence, timezone, enabled, groupIds[], messages[],
//     startsAt, endsAt, lastRunAt, completedAt, createdAt, updatedAt }
import { toCron, fromCron } from '../../scheduling/recurrence.js';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export class SchedulesRepository {
  constructor(db) {
    this.db = db;
    this.q = {
      all: db.prepare('SELECT * FROM schedules ORDER BY created_at, id'),
      one: db.prepare('SELECT * FROM schedules WHERE id = ?'),
      groups: db.prepare('SELECT group_id FROM schedule_groups WHERE schedule_id = ? ORDER BY position').pluck(),
      messages: db.prepare('SELECT body, template_id FROM schedule_messages WHERE schedule_id = ? ORDER BY position'),
      insert: db.prepare(`INSERT INTO schedules (id, name, cron, recurrence, timezone, enabled, starts_at, ends_at)
                          VALUES (@id, @name, @cron, @recurrence, @timezone, @enabled, @startsAt, @endsAt)`),
      update: db.prepare(`UPDATE schedules SET name=@name, cron=@cron, recurrence=@recurrence, timezone=@timezone,
                          enabled=@enabled, starts_at=@startsAt, ends_at=@endsAt, completed_at=NULL, updated_at=${NOW}
                          WHERE id=@id`),
      setEnabled: db.prepare(`UPDATE schedules SET enabled=?, completed_at=CASE WHEN ? THEN NULL ELSE completed_at END,
                              updated_at=${NOW} WHERE id=?`),
      markRun: db.prepare('UPDATE schedules SET last_run_at=? WHERE id=?'),
      markCompleted: db.prepare('UPDATE schedules SET enabled=0, completed_at=? WHERE id=?'),
      del: db.prepare('DELETE FROM schedules WHERE id = ?'),
      clearGroups: db.prepare('DELETE FROM schedule_groups WHERE schedule_id = ?'),
      clearMessages: db.prepare('DELETE FROM schedule_messages WHERE schedule_id = ?'),
      addGroup: db.prepare('INSERT INTO schedule_groups (schedule_id, group_id, position) VALUES (?, ?, ?)'),
      addMessage: db.prepare('INSERT INTO schedule_messages (schedule_id, position, body, template_id) VALUES (?, ?, ?, ?)'),
      usingTemplate: db.prepare(`SELECT DISTINCT s.id, s.name FROM schedule_messages m JOIN schedules s ON s.id = m.schedule_id
                                 WHERE m.template_id = ? ORDER BY s.name`),
      inlineTemplate: db.prepare('UPDATE schedule_messages SET body = ?, template_id = NULL WHERE template_id = ?'),
      count: db.prepare('SELECT COUNT(*) FROM schedules').pluck(),
    };
  }

  #hydrate(row) {
    if (!row) return null;
    let recurrence;
    try {
      recurrence = row.recurrence ? JSON.parse(row.recurrence) : fromCron(row.cron);
    } catch {
      recurrence = fromCron(row.cron);
    }
    // Plain crons that match a simple pattern read back as the friendly type
    // (exactly equivalent), e.g. "35 10 * * *" → daily at 10:35.
    if (recurrence?.type === 'cron') recurrence = fromCron(recurrence.cron);
    return {
      id: row.id,
      name: row.name,
      recurrence,
      timezone: row.timezone,
      enabled: !!row.enabled,
      groupIds: this.q.groups.all(row.id),
      // Each message is either inline text or a link to a saved template.
      messages: this.q.messages.all(row.id).map((m) => (m.template_id ? { templateId: m.template_id } : m.body)),
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      lastRunAt: row.last_run_at,
      completedAt: row.completed_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  #writeChildren(s) {
    this.q.clearGroups.run(s.id);
    this.q.clearMessages.run(s.id);
    [...new Set(s.groupIds)].forEach((g, i) => this.q.addGroup.run(s.id, g, i));
    s.messages.forEach((m, i) =>
      typeof m === 'string' ? this.q.addMessage.run(s.id, i, m, null) : this.q.addMessage.run(s.id, i, '', m.templateId));
  }

  #params(s) {
    const recurrence = s.recurrence ?? fromCron(s.cron);
    return {
      id: s.id,
      name: s.name ?? '',
      cron: toCron(recurrence) ?? '',
      recurrence: JSON.stringify(recurrence),
      timezone: s.timezone ?? null,
      enabled: s.enabled === false ? 0 : 1,
      startsAt: s.startsAt ?? null,
      endsAt: s.endsAt ?? null,
    };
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

  /** Full replace of the editable fields; clears "completed". */
  update(s) {
    const changed = this.db.transaction(() => {
      const { changes } = this.q.update.run(this.#params(s));
      if (changes) this.#writeChildren(s);
      return changes;
    })();
    return changed ? this.get(s.id) : null;
  }

  setEnabled(id, enabled) {
    return this.q.setEnabled.run(enabled ? 1 : 0, enabled ? 1 : 0, id).changes > 0;
  }

  markRun(id, at = new Date().toISOString()) {
    this.q.markRun.run(at, id);
  }

  markCompleted(id, at = new Date().toISOString()) {
    this.q.markCompleted.run(at, id);
  }

  delete(id) {
    return this.q.del.run(id).changes > 0;
  }

  /** Schedules whose messages link to a template: [{ id, name }]. */
  usingTemplate(templateId) {
    return this.q.usingTemplate.all(templateId);
  }

  /** Replace links to a template with a copy of its text (before deleting it). */
  inlineTemplate(templateId, body) {
    return this.q.inlineTemplate.run(body, templateId).changes;
  }
}
