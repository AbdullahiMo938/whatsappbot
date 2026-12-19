const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export class TemplatesRepository {
  constructor(db) {
    this.q = {
      all: db.prepare(`SELECT t.*, (SELECT COUNT(DISTINCT schedule_id) FROM schedule_messages m WHERE m.template_id = t.id) AS used_by
                       FROM templates t ORDER BY t.name COLLATE NOCASE, t.id`),
      one: db.prepare(`SELECT t.*, (SELECT COUNT(DISTINCT schedule_id) FROM schedule_messages m WHERE m.template_id = t.id) AS used_by
                       FROM templates t WHERE t.id = ?`),
      byName: db.prepare('SELECT id FROM templates WHERE name = ? COLLATE NOCASE').pluck(),
      insert: db.prepare('INSERT INTO templates (name, body) VALUES (?, ?)'),
      update: db.prepare(`UPDATE templates SET name=?, body=?, updated_at=${NOW} WHERE id=?`),
      del: db.prepare('DELETE FROM templates WHERE id = ?'),
    };
  }

  static #map(r) {
    return r && { id: r.id, name: r.name, body: r.body, usedBy: r.used_by ?? 0, createdAt: r.created_at, updatedAt: r.updated_at };
  }

  list() { return this.q.all.all().map(TemplatesRepository.#map); }
  get(id) { return TemplatesRepository.#map(this.q.one.get(id)); }
  /** Id of the template with this name (case-insensitive), or undefined. */
  idByName(name) { return this.q.byName.get(name); }
  create({ name, body }) { return this.get(this.q.insert.run(name, body).lastInsertRowid); }
  update(id, { name, body }) { return this.q.update.run(name, body, id).changes ? this.get(id) : null; }
  delete(id) { return this.q.del.run(id).changes > 0; }
}
