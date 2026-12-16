export class TemplatesRepository {
  constructor(db) {
    this.q = {
      all: db.prepare('SELECT * FROM templates ORDER BY name COLLATE NOCASE'),
      one: db.prepare('SELECT * FROM templates WHERE id = ?'),
      insert: db.prepare('INSERT INTO templates (name, body) VALUES (?, ?)'),
      update: db.prepare(`UPDATE templates SET name=?, body=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`),
      del: db.prepare('DELETE FROM templates WHERE id = ?'),
    };
  }

  static #map(r) {
    return r && { id: r.id, name: r.name, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at };
  }

  list() { return this.q.all.all().map(TemplatesRepository.#map); }
  get(id) { return TemplatesRepository.#map(this.q.one.get(id)); }
  create({ name, body }) { return this.get(this.q.insert.run(name, body).lastInsertRowid); }
  update(id, { name, body }) { return this.q.update.run(name, body, id).changes ? this.get(id) : null; }
  delete(id) { return this.q.del.run(id).changes > 0; }
}
