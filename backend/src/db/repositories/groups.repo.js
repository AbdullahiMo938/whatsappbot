const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export class GroupsRepository {
  constructor(db) {
    this.db = db;
    this.q = {
      upsert: db.prepare(`INSERT INTO groups (id, name, last_seen_at, active, participant_count, admins_only, can_send)
        VALUES (@id, @name, @seen, 1, @participantCount, @adminsOnly, @canSend)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, last_seen_at=excluded.last_seen_at, active=1,
          participant_count=COALESCE(excluded.participant_count, groups.participant_count),
          admins_only=excluded.admins_only, can_send=excluded.can_send, updated_at=${NOW}`),
      deactivateUnseen: db.prepare(`UPDATE groups SET active=0, updated_at=${NOW}
        WHERE active=1 AND (last_seen_at IS NULL OR last_seen_at <> ?)`),
      all: db.prepare('SELECT * FROM groups ORDER BY is_favourite DESC, active DESC, name COLLATE NOCASE, id'),
      one: db.prepare('SELECT * FROM groups WHERE id = ?'),
      fav: db.prepare(`UPDATE groups SET is_favourite=?, updated_at=${NOW} WHERE id=?`),
      ids: db.prepare('SELECT id FROM groups').pluck(),
    };
  }

  static #map(r) {
    return r && {
      id: r.id,
      name: r.name,
      isFavourite: !!r.is_favourite,
      active: !!r.active,
      participantCount: r.participant_count,
      adminsOnly: !!r.admins_only,
      canSend: !!r.can_send,
      lastSeenAt: r.last_seen_at,
    };
  }

  /**
   * Store the groups WhatsApp reported. With `full: true` the list is treated
   * as complete, and groups missing from it are marked inactive (left/removed).
   * Favourites are always kept. Returns { added, updated, deactivated }.
   */
  sync(groups, { full = false, seenAt = new Date().toISOString() } = {}) {
    return this.db.transaction(() => {
      const known = new Set(this.q.ids.all());
      let added = 0;
      for (const g of groups) {
        if (!known.has(g.id)) added++;
        this.q.upsert.run({
          id: g.id,
          name: g.name ?? '',
          seen: seenAt,
          participantCount: Number.isInteger(g.participantCount) ? g.participantCount : null,
          adminsOnly: g.adminsOnly ? 1 : 0,
          canSend: g.canSend === false ? 0 : 1,
        });
      }
      // An empty "full" list is far more likely a WhatsApp glitch than leaving
      // every group, so it never deactivates anything.
      const deactivated = full && groups.length > 0 ? this.q.deactivateUnseen.run(seenAt).changes : 0;
      return { added, updated: groups.length - added, deactivated };
    })();
  }

  /** All stored groups: favourites first, then active, then by name. */
  list({ includeInactive = true, favouritesOnly = false } = {}) {
    return this.q.all
      .all()
      .map(GroupsRepository.#map)
      .filter((g) => (includeInactive || g.active) && (!favouritesOnly || g.isFavourite));
  }

  get(id) {
    return GroupsRepository.#map(this.q.one.get(id));
  }

  /** Look up several ids at once, preserving request order. */
  getMany(ids) {
    return ids.map((id) => this.get(id));
  }

  setFavourite(id, fav) {
    return this.q.fav.run(fav ? 1 : 0, id).changes > 0;
  }

  setFavourites(ids, fav) {
    return this.db.transaction(() => ids.reduce((n, id) => n + (this.setFavourite(id, fav) ? 1 : 0), 0))();
  }
}
