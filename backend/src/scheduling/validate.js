// Validation + normalisation of schedule input from the API or the import file.
import { validateRecurrence, normaliseRecurrence, fromCron, nextRuns, minimumGapMs, windowOf } from './recurrence.js';
import { isValidTimezone, parseWall, wallToDate } from './time.js';
import { unknownPlaceholders } from '../messages/placeholders.js';

export const LIMITS = Object.freeze({ name: 100, groups: 50, messages: 10, messageLength: 4096 });
const GROUP_ID = /^[\w.-]+@g\.us$/;

/**
 * @param {object} input   raw schedule (API body or file entry)
 * @param {object} ctx
 * @param {string} [ctx.tz]                default timezone
 * @param {number} [ctx.minIntervalMs]     smallest allowed gap between runs
 * @param {Date}   [ctx.now]
 * @param {boolean}[ctx.requireFuture]     one-time schedules must be in the future
 * @returns {{ value?: object, errors: string[] }}
 */
export function validateScheduleInput(input, { tz, minIntervalMs = 0, now = new Date(), requireFuture = true } = {}) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { errors: ['Schedule details are missing.'] };

  // Legacy shape: top-level "cron" string.
  let recurrence = input.recurrence ?? (input.cron ? fromCron(input.cron) : undefined);
  const recErrors = validateRecurrence(recurrence);
  errors.push(...recErrors);
  if (!recErrors.length) recurrence = normaliseRecurrence(recurrence);

  const name = input.name === undefined || input.name === null ? '' : String(input.name).trim();
  if (name.length > LIMITS.name) errors.push(`Name must be at most ${LIMITS.name} characters.`);

  const timezone = input.timezone ? String(input.timezone) : null;
  if (timezone && !isValidTimezone(timezone)) errors.push(`"${timezone}" is not a valid timezone (e.g. Europe/London).`);

  const groupIds = Array.isArray(input.groupIds) ? [...new Set(input.groupIds)] : [];
  if (!groupIds.length) errors.push('Select at least one group.');
  else if (groupIds.length > LIMITS.groups) errors.push(`A schedule can target at most ${LIMITS.groups} groups.`);
  const badIds = groupIds.filter((g) => typeof g !== 'string' || !GROUP_ID.test(g));
  if (badIds.length) errors.push(`Not valid group IDs: ${badIds.slice(0, 5).join(', ')}`);

  // Each message is inline text or { templateId } linking to a saved template.
  const rawMessages = Array.isArray(input.messages) ? input.messages : [];
  const isLink = (m) => m && typeof m === 'object' && !Array.isArray(m);
  const messages = rawMessages.map((m) => (isLink(m) ? { templateId: Number(m.templateId) } : typeof m === 'string' ? m : ''));
  const texts = messages.filter((m) => typeof m === 'string');
  if (!messages.length) errors.push('Add at least one message.');
  else if (messages.length > LIMITS.messages) errors.push(`A schedule can send at most ${LIMITS.messages} messages per run.`);
  if (texts.some((m) => !m.trim())) errors.push('Messages cannot be empty.');
  if (texts.some((m) => m.length > LIMITS.messageLength)) errors.push(`Each message must be at most ${LIMITS.messageLength} characters.`);
  if (messages.some((m) => typeof m !== 'string' && !(Number.isInteger(m.templateId) && m.templateId > 0)))
    errors.push('Template links must look like {"templateId": 3}.');
  const unknown = [...new Set(texts.flatMap(unknownPlaceholders))];
  if (unknown.length) errors.push(`Unknown placeholder(s): ${unknown.join(', ')}. Write {{ and }} for literal braces.`);

  for (const key of ['startsAt', 'endsAt']) {
    if (input[key] && !parseWall(input[key])) errors.push(`${key === 'startsAt' ? 'Start' : 'End'} date must look like 2026-12-20 or 2026-12-20T09:30.`);
  }

  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') errors.push('"enabled" must be true or false.');

  if (errors.length) return { errors };

  const value = {
    name,
    recurrence,
    timezone,
    groupIds,
    messages: messages.map((m) => (typeof m === 'string' ? m.replace(/\r\n/g, '\n') : m)),
    enabled: input.enabled !== false,
    startsAt: input.startsAt || null,
    endsAt: input.endsAt || null,
  };

  // Cross-field checks that need the effective timezone.
  const zone = timezone || tz;
  const { start, end } = windowOf(value, zone);
  if (start && end && end <= start) errors.push('End date must be after the start date.');
  if (requireFuture && end && end <= now) errors.push('End date is in the past.');
  if (recurrence.type === 'once') {
    const at = wallToDate(recurrence.at, zone);
    if (requireFuture && at <= now) errors.push('The date and time must be in the future.');
  } else if (!errors.length) {
    if (requireFuture && !nextRuns(value, { tz: zone, from: now }).length)
      errors.push('This schedule would never run. Check the dates and frequency.');
    // The frequency limit always applies, even to paused schedules, so pausing
    // and resuming can't be used to get around it.
    if (minIntervalMs > 0 && minimumGapMs(value, { tz: zone, from: now }) < minIntervalMs) {
      errors.push(`Schedules may run at most once every ${Math.round(minIntervalMs / 60000)} minute(s), to protect your number from being flagged for spam.`);
    }
  }
  return errors.length ? { errors } : { value, errors: [] };
}
