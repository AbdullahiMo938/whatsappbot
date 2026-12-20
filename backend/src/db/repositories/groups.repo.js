export class GroupsRepository {
  constructor(db) {
    this.db = db;
    this.q = {
      upsert: db.prepare(`INSERT INTO groups (id, name, last_seen_at) VALUES (@id, @name, @seen)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, last_seen_at=excluded.last_seen_at,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
      all: db.prepare('SELECT * FROM groups ORDER BY is_favourite DESC, name COLLATE NOCASE'),
      one: db.prepare('SELECT * FROM groups WHERE id = ?'),
      fav: db.prepare(`UPDATE groups SET is_favourite=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`),
    };
  }

  static #map(r) {
    return r && { id: r.id, name: r.name, isFavourite: !!r.is_favourite, lastSeenAt: r.last_seen_at };
  }

  /** Store the groups WhatsApp reported. Favourites and unseen groups are kept. */
  sync(groups, seenAt = new Date().toISOString()) {
    this.db.transaction(() => {
      for (const g of groups) this.q.upsert.run({ id: g.id, name: g.name ?? '', seen: seenAt });
    })();
    return groups.length;
  }

  list() {
    return this.q.all.all().map(GroupsRepository.#map);
  }

  get(id) {
    return GroupsRepository.#map(this.q.one.get(id));
  }

  setFavourite(id, fav) {
    return this.q.fav.run(fav ? 1 : 0, id).changes > 0;
  }
}
