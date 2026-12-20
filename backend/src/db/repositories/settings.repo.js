// Key/value settings with JSON values, e.g. settings.get('timezone', 'Europe/London').
export class SettingsRepository {
  constructor(db) {
    this.q = {
      get: db.prepare('SELECT value FROM settings WHERE key = ?').pluck(),
      all: db.prepare('SELECT key, value FROM settings ORDER BY key'),
      set: db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
      del: db.prepare('DELETE FROM settings WHERE key = ?'),
    };
  }

  get(key, fallback = undefined) {
    const raw = this.q.get.get(key);
    return raw === undefined ? fallback : JSON.parse(raw);
  }

  set(key, value) {
    this.q.set.run(key, JSON.stringify(value));
  }

  delete(key) {
    return this.q.del.run(key).changes > 0;
  }

  all() {
    return Object.fromEntries(this.q.all.all().map((r) => [r.key, JSON.parse(r.value)]));
  }
}
