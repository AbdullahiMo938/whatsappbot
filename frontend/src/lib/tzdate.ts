// Calendar-day helpers in a given IANA timezone. A "day key" is YYYY-MM-DD.

const pad = (n: number) => String(n).padStart(2, '0');
const dayFmt = new Map<string, Intl.DateTimeFormat>();
const timeFmt = new Map<string, Intl.DateTimeFormat>();

/** YYYY-MM-DD of an instant, as seen in `tz`. */
export function dayKey(date: Date | string, tz?: string): string {
  const k = tz ?? '';
  if (!dayFmt.has(k)) dayFmt.set(k, new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
  return dayFmt.get(k)!.format(new Date(date));
}

/** HH:MM (24h) of an instant in `tz`. */
export function timeOfDay(date: Date | string, tz?: string): string {
  const k = tz ?? '';
  if (!timeFmt.has(k)) timeFmt.set(k, new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return timeFmt.get(k)!.format(new Date(date));
}

export function parseKey(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return { y, m, d };
}

export function addDays(key: string, n: number): string {
  const { y, m, d } = parseKey(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(key: string): number {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function monthKey(key: string): string {
  return key.slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

/** Six weeks of day keys (Monday first) covering `month` (YYYY-MM). */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const start = addDays(first, -((weekday(first) + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/**
 * Instants safely covering whole days [firstKey, lastKey] in any timezone
 * (padded by 14 hours each side); filter results with dayKey afterwards.
 */
export function paddedRange(firstKey: string, lastKey: string) {
  const a = parseKey(firstKey);
  const b = parseKey(addDays(lastKey, 1));
  return {
    from: new Date(Date.UTC(a.y, a.m - 1, a.d) - 14 * 3600000).toISOString(),
    to: new Date(Date.UTC(b.y, b.m - 1, b.d) + 14 * 3600000).toISOString(),
  };
}

/** "Saturday 19 December" style label for a day key (no timezone shift). */
export function formatDay(key: string, opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) {
  const { y, m, d } = parseKey(key);
  return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}
