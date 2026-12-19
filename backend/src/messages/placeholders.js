// Placeholders such as {date} or {group_name}, filled in at send time.
// Write {{ and }} for literal braces.
import { expandShortcodes } from './emoji.js';

const fmt = (date, tz, locale, opts) => new Intl.DateTimeFormat(locale, { timeZone: tz, ...opts }).format(date);

/** name → { description, value(ctx) } */
export const PLACEHOLDERS = Object.freeze({
  date: { description: 'Date, e.g. 19 Dec 2026', value: (c) => fmt(c.at, c.tz, c.locale, { day: 'numeric', month: 'short', year: 'numeric' }) },
  date_short: { description: 'Short date, e.g. 19/12/2026', value: (c) => fmt(c.at, c.tz, c.locale, { day: '2-digit', month: '2-digit', year: 'numeric' }) },
  time: { description: 'Time, e.g. 09:00', value: (c) => fmt(c.at, c.tz, c.locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) },
  weekday: { description: 'Day of the week, e.g. Saturday', value: (c) => fmt(c.at, c.tz, c.locale, { weekday: 'long' }) },
  day: { description: 'Day of the month, e.g. 19', value: (c) => fmt(c.at, c.tz, c.locale, { day: 'numeric' }) },
  month: { description: 'Month name, e.g. December', value: (c) => fmt(c.at, c.tz, c.locale, { month: 'long' }) },
  year: { description: 'Year, e.g. 2026', value: (c) => fmt(c.at, c.tz, c.locale, { year: 'numeric' }) },
  tomorrow: {
    description: 'Tomorrow, e.g. Sunday 20 Dec',
    value: (c) => fmt(new Date(c.at.getTime() + 86400000), c.tz, c.locale, { weekday: 'long', day: 'numeric', month: 'short' }),
  },
  group_name: { description: 'Name of the group receiving the message', value: (c) => c.groupName || 'the group' },
  schedule_name: { description: 'Name of the schedule sending it', value: (c) => c.scheduleName || '' },
});

const TOKEN_RE = /\{\{|\}\}|\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

/** Placeholder names used in a text that are not known. */
export function unknownPlaceholders(text) {
  const out = new Set();
  for (const m of String(text).matchAll(TOKEN_RE)) {
    if (m[1] && !PLACEHOLDERS[m[1].toLowerCase()]) out.add(`{${m[1]}}`);
  }
  return [...out];
}

export function usedPlaceholders(text) {
  const out = new Set();
  for (const m of String(text).matchAll(TOKEN_RE)) if (m[1] && PLACEHOLDERS[m[1].toLowerCase()]) out.add(m[1].toLowerCase());
  return [...out];
}

/**
 * Render a message: expand emoji shortcodes, then fill placeholders.
 * @param {string} text
 * @param {object} ctx { at: Date, tz, locale, groupName, scheduleName }
 */
export function renderMessage(text, ctx = {}) {
  const c = { at: new Date(), locale: 'en-GB', ...ctx };
  if (!c.tz) c.tz = undefined;
  return expandShortcodes(text).replace(TOKEN_RE, (whole, name) => {
    if (whole === '{{') return '{';
    if (whole === '}}') return '}';
    const p = PLACEHOLDERS[name.toLowerCase()];
    return p ? p.value(c) : whole;
  });
}

export function listPlaceholders(ctx = {}) {
  const c = { at: new Date(), locale: 'en-GB', groupName: 'Family Chat', scheduleName: 'Morning reminder', ...ctx };
  return Object.entries(PLACEHOLDERS).map(([name, p]) => ({ placeholder: `{${name}}`, description: p.description, example: p.value(c) }));
}
