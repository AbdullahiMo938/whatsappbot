const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

/**
 * WhatsApp delivery acknowledgement → a word for the dashboard.
 * Only meaningful for messages that were sent.
 */
export function deliveryOf(status, ack) {
  if (status !== 'sent') return null;
  if (ack == null) return 'sent';
  if (ack < 0) return 'error';
  if (ack === 0) return 'pending';
  if (ack === 1) return 'sent';
  if (ack === 2) return 'delivered';
  return 'read';
}

const DELIVERY_SQL = {
  pending: "h.status = 'sent' AND h.ack = 0",
  sent: "h.status = 'sent' AND (h.ack IS NULL OR h.ack = 1)",
  delivered: "h.status = 'sent' AND h.ack = 2",
  read: "h.status = 'sent' AND h.ack >= 3",
  error: "h.status = 'sent' AND h.ack < 0",
};
export const DELIVERY_STATES = Object.keys(DELIVERY_SQL);

export class HistoryRepository {
  constructor(db) {
    this.q = {
      // Names are snapshotted from the current schedule/group unless given.
      insert: db.prepare(`INSERT INTO message_history
          (schedule_id, group_id, body, status, error, wa_message_id, ack, manual, schedule_name, group_name)
        VALUES (@scheduleId, @groupId, @body, @status, @error, @waMessageId, @ack, @manual,
          COALESCE(@scheduleName, (SELECT name FROM schedules WHERE id = @scheduleId)),
          COALESCE(@groupName, (SELECT NULLIF(name, '') FROM groups WHERE id = @groupId)))`),
      counts: db.prepare(`SELECT status, COUNT(*) AS n FROM message_history
                          WHERE created_at >= ? GROUP BY status`),
      between: db.prepare('SELECT created_at, status FROM message_history WHERE created_at >= ? AND created_at < ? ORDER BY id'),
      // Acks only move forward; an error never overrides "delivered" or "read".
      ack: db.prepare(`UPDATE message_history SET ack = @ack, ack_at = ${NOW}
        WHERE wa_message_id = @id AND (ack IS NULL OR @ack > ack OR (@ack < 0 AND ack < 2))`),
    };
    this.db = db;
  }

  record({ scheduleId = null, groupId = null, body = null, status, error = null, waMessageId = null, ack = null, manual = false, scheduleName = null, groupName = null }) {
    return this.q.insert.run({
      scheduleId, groupId, body, status, error, waMessageId, ack: Number.isInteger(ack) ? ack : null, manual: manual ? 1 : 0, scheduleName, groupName,
    }).lastInsertRowid;
  }

  /** Apply a WhatsApp delivery acknowledgement. Returns true if a row changed. */
  updateAck(waMessageId, ack) {
    if (!waMessageId || !Number.isInteger(ack)) return false;
    return this.q.ack.run({ id: waMessageId, ack }).changes > 0;
  }

  #where({ scheduleId, groupId, status, search, from, to, manual, delivery } = {}) {
    const where = [];
    const params = {};
    if (scheduleId) { where.push('h.schedule_id = @scheduleId'); params.scheduleId = scheduleId; }
    if (groupId) { where.push('h.group_id = @groupId'); params.groupId = groupId; }
    if (status) { where.push('h.status = @status'); params.status = status; }
    if (from) { where.push('h.created_at >= @from'); params.from = from; }
    if (to) { where.push('h.created_at < @to'); params.to = to; }
    if (manual !== undefined && manual !== null) { where.push('h.manual = @manual'); params.manual = manual ? 1 : 0; }
    if (delivery && DELIVERY_SQL[delivery]) where.push(`(${DELIVERY_SQL[delivery]})`);
    const q = String(search ?? '').trim().toLowerCase();
    if (q) {
      // instr() avoids LIKE wildcard escaping; every word must match somewhere.
      q.split(/\s+/).slice(0, 8).forEach((w, i) => {
        params[`w${i}`] = w;
        where.push(`instr(lower(coalesce(h.body,'') || ' ' || coalesce(h.error,'') || ' ' || coalesce(s.name, h.schedule_name, '')
          || ' ' || coalesce(g.name, h.group_name, '') || ' ' || coalesce(h.group_id, '')), @w${i}) > 0`);
      });
    }
    return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
  }

  static #map(r) {
    return {
      id: r.id,
      scheduleId: r.schedule_id,
      scheduleName: r.current_schedule_name ?? r.schedule_name ?? null,
      groupId: r.group_id,
      groupName: r.current_group_name || r.group_name || null,
      body: r.body,
      status: r.status,
      error: r.error,
      manual: !!r.manual,
      delivery: deliveryOf(r.status, r.ack),
      deliveryUpdatedAt: r.ack_at ?? null,
      createdAt: r.created_at,
    };
  }

  /**
   * Newest first, with total for paging. Filters: scheduleId, groupId,
   * status, search (words in text, error, schedule or group name), from/to
   * (ISO, to exclusive), manual, delivery.
   */
  search(filters = {}) {
    const { sql, params } = this.#where(filters);
    const from = `FROM message_history h LEFT JOIN schedules s ON s.id = h.schedule_id LEFT JOIN groups g ON g.id = h.group_id ${sql}`;
    const total = this.db.prepare(`SELECT COUNT(*) ${from}`).pluck().get(params);
    const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), filters.maxLimit ?? 500);
    const offset = Math.max(Number(filters.offset) || 0, 0);
    const rows = this.db.prepare(`SELECT h.*, s.name AS current_schedule_name, NULLIF(g.name, '') AS current_group_name ${from}
      ORDER BY h.created_at DESC, h.id DESC LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset });
    return { total, entries: rows.map(HistoryRepository.#map) };
  }

  /** Newest first (entries only). Same filters as search(). */
  list(filters = {}) {
    return this.search(filters).entries;
  }

  /** [{ createdAt, status }] in [since, until), for charts and the calendar. */
  statusesBetween(since, until = '9999') {
    return this.q.between.all(since, until).map((r) => ({ createdAt: r.created_at, status: r.status }));
  }

  /** [{ createdAt, status }] since an ISO timestamp. */
  statusesSince(since) {
    return this.statusesBetween(since);
  }

  /** { sent, failed, skipped } since an ISO timestamp (default: all time). */
  counts(since = '1970-01-01') {
    const out = { sent: 0, failed: 0, skipped: 0 };
    for (const { status, n } of this.q.counts.all(since)) out[status] = n;
    return out;
  }
}
