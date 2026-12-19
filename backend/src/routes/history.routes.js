import { Router } from 'express';
import { wallParts, wallToDate } from '../scheduling/time.js';
import { DELIVERY_STATES } from '../db/repositories/history.repo.js';

const STATUSES = ['sent', 'failed', 'skipped'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (date, tz) => {
  const w = wallParts(date, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
};
/** YYYY-MM-DD + n days, as a calendar date (no timezone involved). */
const addDays = (date, n) => {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};
const flag = (v) => (v === undefined || v === '' ? undefined : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));

class BadRequest extends Error {
  constructor(message) { super(message); this.status = 400; this.expose = true; }
}

/**
 * A date filter: an ISO timestamp, or a calendar day (YYYY-MM-DD) in the
 * bot's timezone. A day used as the end of a range includes the whole day.
 */
function bound(value, tz, { end = false, name }) {
  if (value === undefined || value === '') return undefined;
  const s = String(value);
  if (DATE.test(s)) {
    const d = wallToDate(`${end ? addDays(s, 1) : s}T00:00`, tz);
    if (d) return d.toISOString();
  } else {
    const d = new Date(s);
    if (/T/.test(s) && !Number.isNaN(d.getTime())) return d.toISOString();
  }
  throw new BadRequest(`"${name}" must be a date like 2026-12-20 or a timestamp like 2026-12-20T09:00:00Z.`);
}

function filtersFrom(query, tz) {
  const { status, scheduleId, groupId, search, delivery } = query;
  if (status && !STATUSES.includes(status)) throw new BadRequest(`status must be one of ${STATUSES.join(', ')}`);
  if (delivery && !DELIVERY_STATES.includes(delivery)) throw new BadRequest(`delivery must be one of ${DELIVERY_STATES.join(', ')}`);
  const from = bound(query.from, tz, { name: 'from' });
  const to = bound(query.to, tz, { end: true, name: 'to' });
  if (from && to && from >= to) throw new BadRequest('"from" must be before "to".');
  return {
    status: status || undefined,
    scheduleId: scheduleId || undefined,
    groupId: groupId || undefined,
    search: search ? String(search).slice(0, 200) : undefined,
    delivery: delivery || undefined,
    manual: flag(query.manual),
    from,
    to,
  };
}

/** One CSV cell. Quotes as needed and defuses spreadsheet formulas (=, +, -, @). */
function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const wrap = (fn) => (req, res, next) => {
  try {
    fn(req, res);
  } catch (err) {
    next(err);
  }
};

export function historyRoutes({ store, scheduler, config }) {
  const router = Router();
  const tz = () => config.timezone || scheduler?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

  // GET /api/history?status=&delivery=&scheduleId=&groupId=&search=&from=&to=&manual=&limit=&offset=
  router.get('/', wrap((req, res) => {
    const filters = filtersFrom(req.query, tz());
    const { total, entries } = store.history.search({ ...filters, limit: req.query.limit, offset: req.query.offset });
    res.json({ total, entries });
  }));

  // GET /api/history/export.csv (same filters, up to 10,000 rows)
  router.get('/export.csv', wrap((req, res) => {
    const zone = tz();
    const filters = filtersFrom(req.query, zone);
    const { entries } = store.history.search({ ...filters, limit: 10000, maxLimit: 10000 });
    const header = ['Time', `Time (${zone})`, 'Status', 'Delivery', 'Schedule', 'Group', 'Group ID', 'Message', 'Error', 'Sent manually'];
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' });
    const lines = [header, ...entries.map((e) => [
      e.createdAt, local.format(new Date(e.createdAt)), e.status, e.delivery ?? '', e.scheduleName ?? '', e.groupName ?? '',
      e.groupId ?? '', e.body ?? '', e.error ?? '', e.manual ? 'yes' : 'no',
    ])].map((row) => row.map(csvCell).join(','));
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="message-history-${stamp}.csv"`);
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`); // BOM so Excel reads emoji correctly
  }));

  // GET /api/history/daily?days=7  or  ?from=YYYY-MM-DD&to=YYYY-MM-DD (max 366 days)
  // Per-day counts in the bot's timezone, oldest first.
  router.get('/daily', wrap((req, res) => {
    const zone = tz();
    let first;
    let last;
    if (req.query.from || req.query.to) {
      if (!DATE.test(String(req.query.from ?? '')) || !DATE.test(String(req.query.to ?? ''))) {
        throw new BadRequest('Use both "from" and "to" as dates like 2026-12-01.');
      }
      first = String(req.query.from);
      last = String(req.query.to);
      if (first > last) throw new BadRequest('"from" must not be after "to".');
      if (addDays(first, 366) <= last) throw new BadRequest('The range can be at most 366 days.');
    } else {
      const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
      last = dayKey(new Date(), zone);
      first = addDays(last, -(days - 1));
    }
    const buckets = new Map();
    for (let d = first; d <= last; d = addDays(d, 1)) buckets.set(d, { sent: 0, failed: 0, skipped: 0 });
    const since = wallToDate(`${first}T00:00`, zone).toISOString();
    const until = wallToDate(`${addDays(last, 1)}T00:00`, zone).toISOString();
    for (const r of store.history.statusesBetween(since, until)) {
      const b = buckets.get(dayKey(new Date(r.createdAt), zone));
      if (b) b[r.status]++;
    }
    res.json({ timezone: zone, days: [...buckets].map(([date, counts]) => ({ date, ...counts })) });
  }));

  return router;
}
