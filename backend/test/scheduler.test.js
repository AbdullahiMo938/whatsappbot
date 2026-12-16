// Scheduling engine: timers, catch-up, missed runs, completion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { loadSchedulesFile } from '../src/services/legacyImport.service.js';
import { PROJECT_ROOT } from '../src/config/index.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const daily = { type: 'daily', time: '09:00' };
const sample = { id: 's1', name: 'Sample', recurrence: daily, enabled: true, groupIds: ['g1@g.us', 'g2@g.us'], messages: ['hello', 'world'] };
const isoIn = (ms) => new Date(Date.now() + ms).toISOString();

function engine(opts = {}) {
  const calls = { run: [], finished: [] };
  const history = { rows: [], record(e) { this.rows.push(e); } };
  const s = new SchedulerService({
    whatsapp: opts.whatsapp || fakeWhatsApp(),
    logger: silentLogger,
    sendDelayMs: 0,
    timezone: 'UTC',
    history,
    hooks: { onRun: (id, at) => calls.run.push(id), onFinished: (id, reason) => calls.finished.push([id, reason]) },
    ...opts,
  });
  return { s, calls, history };
}

test('the shipped schedules file still describes the original 10:35 job', () => {
  const [s] = loadSchedulesFile(path.join(PROJECT_ROOT, 'config/schedules.json'));
  assert.deepEqual(s.recurrence, { type: 'daily', time: '10:35' });
  assert.deepEqual(s.groupIds, ['120363408469506959@g.us']);
  assert.deepEqual(s.messages, ['📢 test 1', '✅ test 2']);
});

test('lists schedules with description, status and next run', () => {
  const { s } = engine();
  s.load([sample, { ...sample, id: 's2', enabled: false }]);
  const [a, b] = s.list();
  assert.equal(a.description, 'Every day at 09:00');
  assert.equal(a.status, 'active');
  assert.ok(Date.parse(a.nextRunAt) > Date.now());
  assert.equal(b.status, 'paused');
  assert.equal(b.nextRunAt, null);
  s.stop();
});

test('a one-time schedule fires at its time, then completes', async () => {
  const wa = fakeWhatsApp();
  const { s, calls } = engine({ whatsapp: wa });
  s.upsert({ ...sample, recurrence: { type: 'once', at: isoIn(60) } });
  assert.ok(s.info('s1').nextRunAt);
  await wait(200);
  assert.equal(wa.sent.length, 4);
  assert.deepEqual(calls.run, ['s1']);
  assert.deepEqual(calls.finished, [['s1', 'completed']]);
  assert.equal(s.info('s1').status, 'completed');
  s.stop();
});

test('a trigger sends every message to every group in order and records history', async () => {
  const wa = fakeWhatsApp();
  const { s, history } = engine({ whatsapp: wa });
  s.upsert(sample);
  await s.run('s1');
  assert.deepEqual(wa.sent.map((m) => `${m.id}:${m.text}`), ['g1@g.us:hello', 'g1@g.us:world', 'g2@g.us:hello', 'g2@g.us:world']);
  assert.equal(history.rows.filter((r) => r.status === 'sent').length, 4);
  s.stop();
});

test('skips sending while WhatsApp is disconnected', async () => {
  const wa = fakeWhatsApp({ ready: false });
  const { s, history } = engine({ whatsapp: wa });
  s.upsert(sample);
  const res = await s.run('s1');
  assert.equal(res[0].status, 'skipped');
  assert.equal(history.rows.length, 4);
  assert.ok(history.rows.every((r) => r.status === 'skipped'));
  s.stop();
});

test('one failed send does not stop the rest', async () => {
  const wa = fakeWhatsApp();
  wa.sendMessage = async (id, text) => {
    if (id === 'g1@g.us') throw new Error('boom');
    wa.sent.push({ id, text });
  };
  const { s } = engine({ whatsapp: wa });
  s.upsert(sample);
  const res = await s.run('s1');
  assert.equal(res.filter((r) => r.status === 'failed').length, 2);
  assert.equal(wa.sent.length, 2);
  s.stop();
});

test('overlapping runs of the same schedule are ignored', async () => {
  const wa = fakeWhatsApp();
  let release;
  wa.sendMessage = () => new Promise((r) => { release = r; });
  const { s } = engine({ whatsapp: wa });
  s.upsert({ ...sample, groupIds: ['g1@g.us'], messages: ['x'] });
  const first = s.run('s1');
  assert.deepEqual(await s.run('s1'), []);
  release();
  await first;
  s.stop();
});

test('catch-up: a run missed within the grace window is sent on startup', async () => {
  const wa = fakeWhatsApp();
  // Pretend it is 09:05 UTC; the 09:00 run was missed and the schedule is older.
  const now = new Date('2030-01-10T09:05:00Z');
  const { s } = engine({ whatsapp: wa, now: () => now, graceMs: 15 * 60000 });
  s.load([{ ...sample, createdAt: '2030-01-01T00:00:00Z', lastRunAt: '2030-01-09T09:00:05Z' }]);
  await wait(20);
  assert.equal(wa.sent.length, 4);
  s.stop();
});

test('catch-up: an older missed run is recorded as skipped, not sent', async () => {
  const wa = fakeWhatsApp();
  const now = new Date('2030-01-10T11:00:00Z');
  const { s, history, calls } = engine({ whatsapp: wa, now: () => now, graceMs: 15 * 60000 });
  s.load([{ ...sample, createdAt: '2030-01-01T00:00:00Z', lastRunAt: '2030-01-09T09:00:05Z' }]);
  await wait(20);
  assert.equal(wa.sent.length, 0);
  assert.equal(history.rows.length, 4);
  assert.match(history.rows[0].error, /not running/);
  assert.deepEqual(calls.run, ['s1']); // remembered, so it isn't reported again next start
  s.stop();
});

test('catch-up: nothing happens if the run already happened or the schedule changed since', async () => {
  const wa = fakeWhatsApp();
  const now = new Date('2030-01-10T09:05:00Z');
  const { s, history } = engine({ whatsapp: wa, now: () => now });
  s.load([
    { ...sample, id: 'ran', createdAt: '2030-01-01T00:00:00Z', lastRunAt: '2030-01-10T09:00:02Z' },
    { ...sample, id: 'edited', createdAt: '2030-01-01T00:00:00Z', updatedAt: '2030-01-10T09:03:00Z' },
  ]);
  await wait(20);
  assert.equal(wa.sent.length, 0);
  assert.equal(history.rows.length, 0);
  s.stop();
});

test('one-time schedule missed long ago is recorded and completed', async () => {
  const now = new Date('2030-01-10T12:00:00Z');
  const { s, calls, history } = engine({ now: () => now });
  s.load([{ ...sample, recurrence: { type: 'once', at: '2030-01-10T09:00' }, createdAt: '2030-01-01T00:00:00Z' }]);
  assert.equal(history.rows.length, 4);
  assert.deepEqual(calls.finished, [['s1', 'completed']]);
  s.stop();
});

test('schedules past their end date complete instead of arming', () => {
  const { s, calls } = engine();
  s.upsert({ ...sample, endsAt: '2020-01-01' });
  assert.deepEqual(calls.finished, [['s1', 'ended']]);
  assert.equal(s.info('s1').status, 'completed');
  s.stop();
});

test('a very late timer (computer asleep) records a missed run instead of sending', async () => {
  const wa = fakeWhatsApp();
  let offset = 0;
  const { s, history } = engine({ whatsapp: wa, graceMs: 1000, now: () => new Date(Date.now() + offset) });
  s.upsert({ ...sample, recurrence: { type: 'once', at: isoIn(40) } });
  offset = 5000; // the clock "jumps" past the grace window before the timer fires
  await wait(120);
  assert.equal(wa.sent.length, 0);
  assert.match(history.rows[0].error, /asleep/);
  s.stop();
});

test('upsert replaces the timer and remove stops it', async () => {
  const wa = fakeWhatsApp();
  const { s } = engine({ whatsapp: wa });
  s.upsert({ ...sample, recurrence: { type: 'once', at: isoIn(50) } });
  s.upsert({ ...sample, recurrence: { type: 'once', at: isoIn(5000) } });
  s.upsert({ ...sample, id: 's2', recurrence: { type: 'once', at: isoIn(50) } });
  s.remove('s2');
  await wait(150);
  assert.equal(wa.sent.length, 0);
  s.stop();
});

test('upcoming lists runs across schedules, soonest first', () => {
  const now = new Date('2030-01-10T08:00:00Z');
  const { s } = engine({ now: () => now });
  s.load([
    { ...sample, id: 'a', name: 'A', recurrence: { type: 'daily', time: '10:00' }, createdAt: '2030-01-10T07:00:00Z' },
    { ...sample, id: 'b', name: 'B', recurrence: { type: 'daily', time: '09:00' }, createdAt: '2030-01-10T07:00:00Z' },
    { ...sample, id: 'c', name: 'C', enabled: false },
  ]);
  const runs = s.upcoming({ until: new Date('2030-01-11T23:59:00Z') });
  assert.deepEqual(runs.map((r) => `${r.name}@${r.at.slice(5, 16)}`), ['B@01-10T09:00', 'A@01-10T10:00', 'B@01-11T09:00', 'A@01-11T10:00']);
  s.stop();
});
