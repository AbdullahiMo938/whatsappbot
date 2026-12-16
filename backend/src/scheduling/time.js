// Timezone helpers built on Intl (no extra dependencies).
// "Wall time" means a local clock reading such as "2026-12-20T09:00" in a zone.

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const formatters = new Map();

function formatter(tz) {
  const key = tz || '__local__';
  if (!formatters.has(key)) {
    formatters.set(
      key,
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, hourCycle: 'h23', weekday: 'short',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      }),
    );
  }
  return formatters.get(key);
}

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts of an instant in a timezone (undefined = server local). */
export function wallParts(date, tz) {
  const p = Object.fromEntries(formatter(tz).formatToParts(date).map((x) => [x.type, x.value]));
  return {
    year: +p.year, month: +p.month, day: +p.day,
    hour: +p.hour, minute: +p.minute, second: +p.second,
    weekday: WEEKDAY_INDEX[p.weekday],
  };
}

export function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function parseWall(str) {
  const m = WALL_RE.exec(String(str ?? '').trim());
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = m;
  const parts = { year: +y, month: +mo, day: +d, hour: +h, minute: +mi, second: +s, hasTime: m[4] !== undefined };
  // Reject impossible dates like 2026-02-30 or 25:00.
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
  if (check.getUTCMonth() !== parts.month - 1 || check.getUTCDate() !== parts.day || parts.hour > 23 || parts.minute > 59 || parts.second > 59)
    return null;
  return parts;
}

function offsetMs(instant, tz) {
  const w = wallParts(new Date(instant), tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(instant / 1000) * 1000;
}

/**
 * Convert a wall time in `tz` to a Date. Accepts full ISO strings with Z or an
 * offset too (those are absolute already). Returns null if unparseable.
 * Times that don't exist (DST spring-forward gap) move forward by the gap.
 */
export function wallToDate(str, tz) {
  if (str instanceof Date) return str;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(str)) && /T/.test(String(str))) {
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const p = parseWall(str);
  if (!p) return null;
  if (!tz) return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const guess = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  let t = guess - offsetMs(guess, tz);
  const o2 = offsetMs(t, tz);
  if (guess - o2 !== t) t = guess - o2;
  return new Date(t);
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLastDayOfMonth(date, tz) {
  const w = wallParts(date, tz);
  return w.day === daysInMonth(w.year, w.month);
}

const pad = (n) => String(n).padStart(2, '0');

/** Format a Date as "YYYY-MM-DDTHH:mm" wall time in tz. */
export function toWall(date, tz) {
  const w = wallParts(date, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`;
}
