import { Router } from 'express';
import { wallParts } from '../scheduling/time.js';

const STATUSES = ['sent', 'failed', 'skipped'];
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (date, tz) => {
  const w = wallParts(date, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
};

export function historyRoutes({ store, scheduler, config }) {
  const router = Router();

  // GET /api/history?status=failed&scheduleId=&groupId=&limit=&offset=
  router.get('/', (req, res) => {
    const { status, scheduleId, groupId, limit, offset } = req.query;
    if (status && !STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
    const rows = store.history.list({ status, scheduleId, groupId, limit, offset });
    const names = new Map();
    const groupName = (id) => {
      if (!names.has(id)) names.set(id, store.groups.get(id)?.name ?? null);
      return names.get(id);
    };
    res.json({
      entries: rows.map((r) => ({
        ...r,
        groupName: r.groupId ? groupName(r.groupId) : null,
        scheduleName: r.scheduleId ? store.schedules.get(r.scheduleId)?.name ?? null : null,
      })),
    });
  });

  // GET /api/history/daily?days=7 → per-day counts in the configured timezone, oldest first.
  router.get('/daily', (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
    const tz = config.timezone || scheduler?.timezone;
    const buckets = new Map();
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      buckets.set(dayKey(new Date(now.getTime() - i * 86400000), tz), { sent: 0, failed: 0, skipped: 0 });
    }
    const since = new Date(now.getTime() - (days + 1) * 86400000).toISOString();
    for (const r of store.history.statusesSince(since)) {
      const b = buckets.get(dayKey(new Date(r.createdAt), tz));
      if (b) b[r.status]++;
    }
    res.json({ timezone: tz || null, days: [...buckets].map(([date, counts]) => ({ date, ...counts })) });
  });

  return router;
}
