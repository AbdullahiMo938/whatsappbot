// Recurrence rules: the friendly schedule types users pick, their validation,
// conversion to cron, human-readable descriptions and run-time calculation.
//
//   { type: 'once',    at: '2026-12-20T09:00' }
//   { type: 'daily',   time: '09:00' }
//   { type: 'weekly',  time: '09:00', days: ['mon', 'wed'] }
//   { type: 'monthly', time: '09:00', day: 15 }        // or day: 'last'
//   { type: 'cron',    cron: '*/30 9-17 * * 1-5' }      // custom
//
// Wall times are interpreted in the schedule's timezone (or the global one).
import { CronExpressionParser } from 'cron-parser';
import { wallToDate, parseWall, isLastDayOfMonth, toWall } from './time.js';

export const TYPES = ['once', 'daily', 'weekly', 'monthly', 'cron'];
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_LABEL = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

const parseTime = (t) => {
  const m = TIME_RE.exec(String(t ?? '').trim());
  return m ? { h: +m[1], m: +m[2] } : null;
};
const hhmm = ({ h, m }) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

/** Returns a list of friendly problems (empty when valid). */
export function validateRecurrence(r) {
  if (!r || typeof r !== 'object') return ['Choose how often the schedule should run.'];
  if (!TYPES.includes(r.type)) return [`Unknown frequency "${r.type}". Use one of: ${TYPES.join(', ')}.`];
  const errors = [];
  if (['daily', 'weekly', 'monthly'].includes(r.type) && !parseTime(r.time))
    errors.push('Time must be in 24-hour HH:MM format, e.g. 09:30.');
  if (r.type === 'once' && !parseWall(r.at)?.hasTime && !(wallToDate(r.at) && /T/.test(String(r.at))))
    errors.push('Date and time must look like 2026-12-20T09:30.');
  if (r.type === 'weekly') {
    if (!Array.isArray(r.days) || r.days.length === 0) errors.push('Pick at least one day of the week.');
    else if (r.days.some((d) => !DAYS.includes(String(d).toLowerCase())))
      errors.push(`Days must be from: ${DAYS.join(', ')}.`);
  }
  if (r.type === 'monthly' && !(r.day === 'last' || (Number.isInteger(r.day) && r.day >= 1 && r.day <= 31)))
    errors.push('Day of month must be 1–31 or "last".');
  if (r.type === 'cron') {
    const expr = String(r.cron ?? '').trim();
    if (expr.split(/\s+/).length !== 5) errors.push('Custom schedules need a 5-part cron expression: minute hour day month weekday.');
    else {
      try {
        CronExpressionParser.parse(expr);
      } catch (err) {
        errors.push(`Custom schedule is not valid: ${err.message}.`);
      }
    }
  }
  return errors;
}

/** Normalise a valid recurrence into its canonical stored form. */
export function normaliseRecurrence(r) {
  switch (r.type) {
    case 'once': return { type: 'once', at: String(r.at).trim() };
    case 'daily': return { type: 'daily', time: hhmm(parseTime(r.time)) };
    case 'weekly': {
      const days = [...new Set(r.days.map((d) => String(d).toLowerCase()))].sort((a, b) => DAYS.indexOf(a) - DAYS.indexOf(b));
      return { type: 'weekly', time: hhmm(parseTime(r.time)), days };
    }
    case 'monthly': return { type: 'monthly', time: hhmm(parseTime(r.time)), day: r.day };
    default: return { type: 'cron', cron: String(r.cron).trim().replace(/\s+/g, ' ') };
  }
}

/** Cron expression for recurring types, null for one-time. */
export function toCron(r) {
  const t = parseTime(r.time);
  switch (r.type) {
    case 'daily': return `${t.m} ${t.h} * * *`;
    case 'weekly': return `${t.m} ${t.h} * * ${r.days.map((d) => DAYS.indexOf(d)).join(',')}`;
    // "last" fires on 28–31 and is filtered to the real last day at run time.
    case 'monthly': return `${t.m} ${t.h} ${r.day === 'last' ? '28-31' : r.day} * *`;
    case 'cron': return r.cron;
    default: return null;
  }
}

const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][(n % 100 >> 3) ^ 1 && n % 10] || 'th'}`;

export function describe(r) {
  switch (r.type) {
    case 'once': return `Once on ${String(r.at).replace('T', ' at ')}`;
    case 'daily': return `Every day at ${r.time}`;
    case 'weekly':
      return r.days.length === 7 ? `Every day at ${r.time}`
        : `Every ${r.days.map((d) => DAY_LABEL[d]).join(', ')} at ${r.time}`;
    case 'monthly':
      return `Monthly on the ${r.day === 'last' ? 'last day' : ordinal(r.day)} at ${r.time}`
        + (Number.isInteger(r.day) && r.day > 28 ? ' (skipped in shorter months)' : '');
    default: return `Custom (${r.cron})`;
  }
}

/** Start/end of the active window as Dates (end-of-day for date-only ends). */
export function windowOf(s, tz) {
  const start = s.startsAt ? wallToDate(s.startsAt, tz) : null;
  let end = null;
  if (s.endsAt) {
    const p = parseWall(s.endsAt);
    end = p && !p.hasTime ? new Date(wallToDate(s.endsAt, tz).getTime() + 86400000 - 1) : wallToDate(s.endsAt, tz);
  }
  return { start, end };
}

/**
 * Upcoming run times for a schedule (strictly after `from`), honouring its
 * active window and the "last day of month" rule.
 */
export function nextRuns(s, { from = new Date(), count = 1, until = null, tz } = {}) {
  const zone = s.timezone || tz || undefined;
  const r = s.recurrence;
  const { start, end } = windowOf(s, zone);
  const limit = until && end ? new Date(Math.min(until, end)) : until || end;

  if (r.type === 'once') {
    const at = wallToDate(r.at, zone);
    const ok = at && at > from && (!start || at >= start) && (!limit || at <= limit);
    return ok ? [at] : [];
  }

  const cursor = start && start > from ? new Date(start.getTime() - 1) : from;
  const it = CronExpressionParser.parse(toCron(r), { currentDate: cursor, ...(zone && { tz: zone }) });
  const out = [];
  for (let i = 0; out.length < count && i < count * 8 + 50; i++) {
    let d;
    try {
      d = it.next().toDate();
    } catch {
      break; // no further occurrences
    }
    if (limit && d > limit) break;
    if (r.type === 'monthly' && r.day === 'last' && !isLastDayOfMonth(d, zone)) continue;
    out.push(d);
  }
  return out;
}

/** The most recent scheduled time at or before `before` (for catch-up), or null. */
export function previousRun(s, { before = new Date(), tz } = {}) {
  const zone = s.timezone || tz || undefined;
  const r = s.recurrence;
  const { start, end } = windowOf(s, zone);
  let d;
  if (r.type === 'once') {
    d = wallToDate(r.at, zone);
    if (!d || d > before) return null;
  } else {
    const it = CronExpressionParser.parse(toCron(r), { currentDate: new Date(before.getTime() + 1), ...(zone && { tz: zone }) });
    for (let i = 0; i < 10; i++) {
      d = it.prev().toDate();
      if (!(r.type === 'monthly' && r.day === 'last') || isLastDayOfMonth(d, zone)) break;
    }
  }
  if ((start && d < start) || (end && d > end)) return null;
  return d;
}

/** Smallest gap (ms) between consecutive runs over the next `sample` runs. */
export function minimumGapMs(s, { tz, sample = 50, from = new Date() } = {}) {
  const runs = nextRuns(s, { tz, count: sample, from });
  let gap = Infinity;
  for (let i = 1; i < runs.length; i++) gap = Math.min(gap, runs[i] - runs[i - 1]);
  return gap;
}

/**
 * Best-effort conversion of a legacy cron expression into a friendly type,
 * so imported schedules show up as "daily at 10:35" rather than raw cron.
 */
export function fromCron(expr) {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length === 5) {
    const [mi, h, dom, mon, dow] = parts;
    const num = (v, max) => /^\d+$/.test(v) && +v <= max;
    if (num(mi, 59) && num(h, 23) && mon === '*') {
      const time = hhmm({ h: +h, m: +mi });
      if (dom === '*' && dow === '*') return { type: 'daily', time };
      if (dom === '*' && /^[0-6](,[0-6])*$/.test(dow))
        return normaliseRecurrence({ type: 'weekly', time, days: dow.split(',').map((d) => DAYS[+d]) });
      if (num(dom, 31) && +dom >= 1 && dow === '*') return { type: 'monthly', time, day: +dom };
    }
  }
  return { type: 'cron', cron: String(expr).trim() };
}

export { toWall };
