import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRecurrence, normaliseRecurrence, toCron, describe, nextRuns, previousRun, fromCron, minimumGapMs } from '../src/scheduling/recurrence.js';
import { wallToDate, isLastDayOfMonth } from '../src/scheduling/time.js';
import { validateScheduleInput } from '../src/scheduling/validate.js';

const iso = (ds) => ds.map((d) => d.toISOString());
const from = new Date('2026-01-30T12:00:00Z');
const sch = (recurrence, extra = {}) => ({ recurrence, ...extra });

test('wall times convert correctly across DST in a timezone', () => {
  assert.equal(wallToDate('2026-07-01T10:35', 'Europe/London').toISOString(), '2026-07-01T09:35:00.000Z');
  assert.equal(wallToDate('2026-01-01T10:35', 'Europe/London').toISOString(), '2026-01-01T10:35:00.000Z');
  assert.equal(wallToDate('2026-01-01T10:35', 'America/New_York').toISOString(), '2026-01-01T15:35:00.000Z');
  assert.equal(wallToDate('2026-01-01T10:35:00Z', 'Asia/Tokyo').toISOString(), '2026-01-01T10:35:00.000Z');
  assert.equal(wallToDate('2026-02-30T10:00', 'UTC'), null);
  assert.equal(isLastDayOfMonth(new Date('2028-02-29T12:00:00Z'), 'UTC'), true);
});

test('validation gives friendly messages per type', () => {
  assert.deepEqual(validateRecurrence({ type: 'daily', time: '9:30' }), []);
  assert.match(validateRecurrence({ type: 'daily', time: '25:00' })[0], /HH:MM/);
  assert.match(validateRecurrence({ type: 'weekly', time: '09:00', days: [] })[0], /at least one day/);
  assert.match(validateRecurrence({ type: 'weekly', time: '09:00', days: ['funday'] })[0], /Days must be/);
  assert.match(validateRecurrence({ type: 'monthly', time: '09:00', day: 32 })[0], /1–31/);
  assert.match(validateRecurrence({ type: 'cron', cron: '* * * *' })[0], /5-part/);
  assert.match(validateRecurrence({ type: 'cron', cron: '99 * * * *' })[0], /not valid/);
  assert.match(validateRecurrence({ type: 'once', at: 'tomorrow' })[0], /2026-12-20T09:30/);
  assert.match(validateRecurrence({ type: 'hourly' })[0], /Unknown frequency/);
  assert.match(validateRecurrence(null)[0], /how often/);
});

test('normalise, cron conversion and descriptions', () => {
  const w = normaliseRecurrence({ type: 'weekly', time: '9:05', days: ['FRI', 'mon', 'mon'] });
  assert.deepEqual(w, { type: 'weekly', time: '09:05', days: ['mon', 'fri'] });
  assert.equal(toCron(w), '5 9 * * 1,5');
  assert.equal(describe(w), 'Every Mon, Fri at 09:05');
  assert.equal(toCron({ type: 'daily', time: '10:35' }), '35 10 * * *');
  assert.equal(toCron({ type: 'monthly', time: '08:00', day: 'last' }), '0 8 28-31 * *');
  assert.equal(describe({ type: 'monthly', time: '08:00', day: 1 }), 'Monthly on the 1st at 08:00');
  assert.equal(describe({ type: 'monthly', time: '08:00', day: 22 }), 'Monthly on the 22nd at 08:00');
  assert.match(describe({ type: 'monthly', time: '08:00', day: 31 }), /shorter months/);
  assert.equal(describe({ type: 'once', at: '2026-12-20T09:00' }), 'Once on 2026-12-20 at 09:00');
  assert.equal(toCron({ type: 'once', at: '2026-12-20T09:00' }), null);
});

test('legacy cron strings become friendly types where possible', () => {
  assert.deepEqual(fromCron('35 10 * * *'), { type: 'daily', time: '10:35' });
  assert.deepEqual(fromCron('0 9 * * 1'), { type: 'weekly', time: '09:00', days: ['mon'] });
  assert.deepEqual(fromCron('0 18 1 * *'), { type: 'monthly', time: '18:00', day: 1 });
  assert.deepEqual(fromCron('*/15 * * * *'), { type: 'cron', cron: '*/15 * * * *' });
});

test('next runs: daily, weekly, monthly, last day, custom', () => {
  const tz = 'UTC';
  assert.deepEqual(iso(nextRuns(sch({ type: 'daily', time: '09:00' }), { tz, from, count: 2 })), ['2026-01-31T09:00:00.000Z', '2026-02-01T09:00:00.000Z']);
  assert.deepEqual(iso(nextRuns(sch({ type: 'weekly', time: '09:00', days: ['mon', 'fri'] }), { tz, from, count: 3 })),
    ['2026-02-02T09:00:00.000Z', '2026-02-06T09:00:00.000Z', '2026-02-09T09:00:00.000Z']);
  assert.deepEqual(iso(nextRuns(sch({ type: 'monthly', time: '09:00', day: 31 }), { tz, from, count: 2 })), ['2026-01-31T09:00:00.000Z', '2026-03-31T09:00:00.000Z']);
  assert.deepEqual(iso(nextRuns(sch({ type: 'monthly', time: '09:00', day: 'last' }), { tz, from, count: 3 })),
    ['2026-01-31T09:00:00.000Z', '2026-02-28T09:00:00.000Z', '2026-03-31T09:00:00.000Z']);
  assert.deepEqual(iso(nextRuns(sch({ type: 'cron', cron: '0 */6 * * *' }), { tz, from, count: 2 })), ['2026-01-30T18:00:00.000Z', '2026-01-31T00:00:00.000Z']);
});

test('next runs follow local time through DST changes', () => {
  const runs = nextRuns(sch({ type: 'daily', time: '10:35' }), { tz: 'Europe/London', from: new Date('2026-03-28T12:00:00Z'), count: 2 });
  // 28 Mar 10:35 GMT has passed; clocks go forward on 29 Mar, so 10:35 is then 09:35 UTC.
  assert.deepEqual(iso(runs), ['2026-03-29T09:35:00.000Z', '2026-03-30T09:35:00.000Z']);
});

test('next runs respect the schedule timezone over the default', () => {
  const [r] = nextRuns(sch({ type: 'daily', time: '09:00' }, { timezone: 'Asia/Tokyo' }), { tz: 'UTC', from });
  assert.equal(r.toISOString(), '2026-01-31T00:00:00.000Z');
});

test('start and end dates bound the runs (end date inclusive)', () => {
  const s = sch({ type: 'daily', time: '09:00' }, { startsAt: '2026-02-10', endsAt: '2026-02-12' });
  assert.deepEqual(iso(nextRuns(s, { tz: 'UTC', from, count: 10 })), ['2026-02-10T09:00:00.000Z', '2026-02-11T09:00:00.000Z', '2026-02-12T09:00:00.000Z']);
  assert.equal(previousRun(s, { tz: 'UTC', before: new Date('2026-03-01T00:00:00Z') }), null);
});

test('one-time runs and previous runs', () => {
  const once = sch({ type: 'once', at: '2026-02-01T08:00' });
  assert.deepEqual(iso(nextRuns(once, { tz: 'UTC', from })), ['2026-02-01T08:00:00.000Z']);
  assert.deepEqual(nextRuns(once, { tz: 'UTC', from: new Date('2026-03-01') }), []);
  assert.equal(previousRun(sch({ type: 'daily', time: '09:00' }), { tz: 'UTC', before: from }).toISOString(), '2026-01-30T09:00:00.000Z');
  assert.equal(previousRun(sch({ type: 'monthly', time: '09:00', day: 'last' }), { tz: 'UTC', before: new Date('2026-03-15T00:00:00Z') }).toISOString(), '2026-02-28T09:00:00.000Z');
});

test('minimum gap detects over-frequent schedules', () => {
  assert.equal(minimumGapMs(sch({ type: 'cron', cron: '*/2 * * * *' }), { tz: 'UTC', from }), 120000);
  assert.equal(minimumGapMs(sch({ type: 'daily', time: '09:00' }), { tz: 'UTC', from }), 86400000);
});

const good = { recurrence: { type: 'daily', time: '09:00' }, groupIds: ['1@g.us'], messages: ['Hi'] };

test('schedule input validation collects every problem', () => {
  const { errors } = validateScheduleInput({ recurrence: { type: 'daily', time: 'x' }, groupIds: [], messages: [' '], timezone: 'Mars/Base' });
  assert.equal(errors.length, 4);
  assert.match(validateScheduleInput({ ...good, groupIds: ['nope'] }).errors[0], /Not valid group IDs/);
  assert.match(validateScheduleInput({ ...good, messages: Array(11).fill('x') }).errors[0], /at most 10/);
  assert.match(validateScheduleInput({ ...good, messages: ['x'.repeat(5000)] }).errors[0], /4096/);
  assert.match(validateScheduleInput({ ...good, startsAt: '2026-05-01', endsAt: '2026-04-01' }).errors[0], /after the start/);
});

test('schedule input: one-time must be in the future, rate limit applies', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  assert.match(validateScheduleInput({ ...good, recurrence: { type: 'once', at: '2026-06-01T11:00' } }, { tz: 'UTC', now }).errors[0], /future/);
  assert.deepEqual(validateScheduleInput({ ...good, recurrence: { type: 'once', at: '2026-06-01T13:00' } }, { tz: 'UTC', now }).errors, []);
  const tooOften = validateScheduleInput({ ...good, recurrence: { type: 'cron', cron: '* * * * *' } }, { tz: 'UTC', now, minIntervalMs: 5 * 60000 });
  assert.match(tooOften.errors[0], /once every 5 minute/);
  assert.match(validateScheduleInput({ ...good, endsAt: '2020-01-01' }, { tz: 'UTC', now }).errors.join(), /in the past/);
  assert.deepEqual(validateScheduleInput({ ...good, endsAt: '2020-01-01' }, { tz: 'UTC', now, requireFuture: false }).errors, []);
});

test('schedule input: accepts the legacy top-level cron and normalises', () => {
  const { value } = validateScheduleInput({ cron: '35 10 * * *', groupIds: ['1@g.us', '1@g.us'], messages: ['a\r\nb'] });
  assert.deepEqual(value.recurrence, { type: 'daily', time: '10:35' });
  assert.deepEqual(value.groupIds, ['1@g.us']);
  assert.deepEqual(value.messages, ['a\nb']);
  assert.equal(value.enabled, true);
});
