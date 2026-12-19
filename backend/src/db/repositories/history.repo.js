export class HistoryRepository {
  constructor(db) {
    this.q = {
      insert: db.prepare(`INSERT INTO message_history (schedule_id, group_id, body, status, error)
                          VALUES (@scheduleId, @groupId, @body, @status, @error)`),
      counts: db.prepare(`SELECT status, COUNT(*) AS n FROM message_history
                          WHERE created_at >= ? GROUP BY status`),
      since: db.prepare('SELECT created_at, status FROM message_history WHERE created_at >= ? ORDER BY id'),
    };
    this.db = db;
  }

  record({ scheduleId = null, groupId = null, body = null, status, error = null }) {
    return this.q.insert.run({ scheduleId, groupId, body, status, error }).lastInsertRowid;
  }

  /** Newest first. Filters: scheduleId, groupId, status. */
  list({ scheduleId, groupId, status, limit = 50, offset = 0 } = {}) {
    const where = [];
    const params = {};
    if (scheduleId) { where.push('schedule_id = @scheduleId'); params.scheduleId = scheduleId; }
    if (groupId) { where.push('group_id = @groupId'); params.groupId = groupId; }
    if (status) { where.push('status = @status'); params.status = status; }
    params.limit = Math.min(Math.max(Number(limit) || 50, 1), 500);
    params.offset = Math.max(Number(offset) || 0, 0);
    const sql = `SELECT * FROM message_history ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY id DESC LIMIT @limit OFFSET @offset`;
    return this.db.prepare(sql).all(params).map((r) => ({
      id: r.id, scheduleId: r.schedule_id, groupId: r.group_id, body: r.body,
      status: r.status, error: r.error, createdAt: r.created_at,
    }));
  }

  /** [{ createdAt, status }] since an ISO timestamp, for charts. */
  statusesSince(since) {
    return this.q.since.all(since).map((r) => ({ createdAt: r.created_at, status: r.status }));
  }

  /** { sent, failed, skipped } since an ISO timestamp (default: all time). */
  counts(since = '1970-01-01') {
    const out = { sent: 0, failed: 0, skipped: 0 };
    for (const { status, n } of this.q.counts.all(since)) out[status] = n;
    return out;
  }
}
