// Schedule management service + /api/schedules.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/db/store.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { SchedulesService, ScheduleError } from '../src/services/schedules.service.js';
import { GroupsService } from '../src/services/groups.service.js';
import { createApp } from '../src/app.js';
import { buildConfig } from '../src/config/index.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const future = (ms = 3600000) => new Date(Date.now() + ms).toISOString().slice(0, 16);
const input = (extra = {}) => ({
  name: 'Morning reminder',
  recurrence: { type: 'daily', time: '09:00' },
  groupIds: ['111@g.us'],
  messages: ['Good morning ☀️'],
  ...extra,
});

function setup() {
  const store = createStore(':memory:');
  const whatsapp = fakeWhatsApp();
  whatsapp.on = () => {};
  const scheduler = new SchedulerService({
    whatsapp, logger: silentLogger, sendDelayMs: 0, timezone: 'UTC', history: store.history,
    hooks: { onRun: (id, at) => store.schedules.markRun(id, at), onFinished: (id) => store.schedules.markCompleted(id) },
  });
  const groups = new GroupsService({ whatsapp, store, logger: silentLogger, refreshIntervalMs: 0 });
  store.groups.sync([{ id: '111@g.us', name: 'Family' }, { id: '222@g.us', name: 'Announcements', adminsOnly: true, canSend: false }]);
  const svc = new SchedulesService({ store, scheduler, groups, logger: silentLogger, timezone: 'UTC', minIntervalMs: 5 * 60000 });
  return { store, whatsapp, scheduler, svc };
}

test('create stores, arms and describes a schedule', () => {
  const { svc, scheduler } = setup();
  const { schedule, warnings } = svc.create(input());
  assert.match(schedule.id, /^sch_[0-9a-f]{12}$/);
  assert.equal(schedule.status, 'active');
  assert.equal(schedule.description, 'Every day at 09:00');
  assert.ok(schedule.nextRunAt);
  assert.deepEqual(schedule.groups, [{ id: '111@g.us', name: 'Family', active: true }]);
  assert.deepEqual(warnings, []);
  assert.ok(scheduler.info(schedule.id).nextRunAt);
  scheduler.stop();
});

test('create rejects bad input with every problem listed', () => {
  const { svc } = setup();
  assert.throws(() => svc.create({ recurrence: { type: 'weekly', time: '09:00', days: [] }, groupIds: [], messages: [] }), (err) => {
    assert.ok(err instanceof ScheduleError);
    assert.equal(err.status, 400);
    assert.equal(err.details.length, 3);
    return true;
  });
});

test('create warns about unknown and read-only groups and defaults the name', () => {
  const { svc, scheduler } = setup();
  const { schedule, warnings } = svc.create(input({ name: '', groupIds: ['111@g.us', '222@g.us', '999@g.us'] }));
  assert.equal(schedule.name, 'Every day at 09:00');
  assert.equal(warnings.length, 2);
  assert.match(warnings.join(' '), /999@g.us/);
  assert.match(warnings.join(' '), /Only admins can post in: Announcements/);
  scheduler.stop();
});

test('rate limit protects against excessive messaging, even when paused', () => {
  const { svc } = setup();
  assert.throws(() => svc.create(input({ recurrence: { type: 'cron', cron: '*/2 * * * *' } })), /at most once every 5 minute/);
  assert.throws(() => svc.create(input({ enabled: false, recurrence: { type: 'cron', cron: '*/2 * * * *' } })), /at most once every 5 minute/);
});

test('update applies partial changes and re-arms', () => {
  const { svc, scheduler } = setup();
  const { schedule } = svc.create(input());
  const before = schedule.nextRunAt;
  const { schedule: updated } = svc.update(schedule.id, { recurrence: { type: 'weekly', time: '18:30', days: ['sat'] } });
  assert.equal(updated.name, 'Morning reminder');
  assert.deepEqual(updated.messages, ['Good morning ☀️']);
  assert.equal(updated.description, 'Every Sat at 18:30');
  assert.notEqual(updated.nextRunAt, before);
  assert.equal(new Date(updated.nextRunAt).getUTCDay(), 6);
  assert.throws(() => svc.update(schedule.id, { messages: [] }), /at least one message/);
  assert.throws(() => svc.update('missing', {}), (e) => e.status === 404);
  scheduler.stop();
});

test('pause and resume', () => {
  const { svc, scheduler } = setup();
  const { schedule } = svc.create(input());
  const paused = svc.pause(schedule.id);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.nextRunAt, null);
  assert.equal(scheduler.info(schedule.id).nextRunAt, null);
  const resumed = svc.resume(schedule.id);
  assert.equal(resumed.status, 'active');
  assert.ok(resumed.nextRunAt);
  scheduler.stop();
});

test('a finished one-time schedule cannot resume until rescheduled', () => {
  const { svc, store, scheduler } = setup();
  const { schedule } = svc.create(input({ recurrence: { type: 'once', at: future() } }));
  store.db.prepare("UPDATE schedules SET recurrence = json_object('type','once','at','2020-01-01T09:00') WHERE id = ?").run(schedule.id);
  store.schedules.markCompleted(schedule.id);
  assert.equal(svc.get(schedule.id).status, 'completed');
  assert.throws(() => svc.resume(schedule.id), /cannot be resumed/);
  const { schedule: again } = svc.update(schedule.id, { recurrence: { type: 'once', at: future(7200000) } });
  assert.equal(again.status, 'active');
  assert.equal(again.completedAt, null);
  scheduler.stop();
});

test('duplicate copies everything but starts paused', () => {
  const { svc, scheduler } = setup();
  const { schedule } = svc.create(input({ groupIds: ['111@g.us', '222@g.us'], messages: ['a', 'b'] }));
  const { schedule: copy } = svc.duplicate(schedule.id);
  assert.notEqual(copy.id, schedule.id);
  assert.equal(copy.name, 'Morning reminder (copy)');
  assert.equal(copy.status, 'paused');
  assert.deepEqual(copy.groupIds, schedule.groupIds);
  assert.deepEqual(copy.messages, schedule.messages);
  assert.deepEqual(copy.recurrence, schedule.recurrence);
  assert.equal(svc.duplicate(schedule.id, { name: 'Evening' }).schedule.name, 'Evening');
  scheduler.stop();
});

test('delete removes the schedule and its timer', () => {
  const { svc, scheduler } = setup();
  const { schedule } = svc.create(input());
  svc.delete(schedule.id);
  assert.equal(scheduler.info(schedule.id), null);
  assert.throws(() => svc.get(schedule.id), (e) => e.status === 404);
  assert.throws(() => svc.delete(schedule.id), (e) => e.status === 404);
});

test('run now sends immediately and records the run', async () => {
  const { svc, whatsapp, store, scheduler } = setup();
  const { schedule } = svc.create(input({ enabled: false }));
  const out = await svc.runNow(schedule.id);
  assert.equal(out.sent, 1);
  assert.equal(whatsapp.sent[0].text, 'Good morning ☀️');
  assert.ok(store.schedules.get(schedule.id).lastRunAt);
  assert.equal(store.history.counts().sent, 1);
  scheduler.stop();
});

test('list filters by status and search; upcoming and preview work', () => {
  const { svc, scheduler } = setup();
  svc.create(input());
  const { schedule: b } = svc.create(input({ name: 'Weekly football', recurrence: { type: 'weekly', time: '10:00', days: ['sun'] } }));
  svc.pause(b.id);
  assert.equal(svc.list().length, 2);
  assert.equal(svc.list({ status: 'paused' })[0].id, b.id);
  assert.equal(svc.list({ search: 'FOOT' }).length, 1);
  assert.equal(svc.list({ search: 'morning ☀️' }).length, 2); // matches message text too
  assert.equal(svc.upcoming({ days: 3 }).length, 3);

  const p = svc.preview({ recurrence: { type: 'monthly', time: '09:00', day: 'last' } }, { count: 3 });
  assert.equal(p.valid, true);
  assert.equal(p.description, 'Monthly on the last day at 09:00');
  assert.equal(p.nextRuns.length, 3);
  assert.equal(svc.preview({ recurrence: { type: 'daily', time: 'x' } }).valid, false);
  scheduler.stop();
});

// ---------------------------------------------------------------- API

let server, base, ctx;
const auth = { authorization: 'Bearer secret', 'content-type': 'application/json' };
const api = (path, init = {}) => fetch(`${base}${path}`, { ...init, headers: { ...auth, ...init.headers } });
const post = (path, body) => api(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

before(async () => {
  ctx = setup();
  const config = buildConfig({ API_TOKEN: 'secret' });
  const app = createApp({ config, whatsapp: ctx.whatsapp, scheduler: ctx.scheduler, store: ctx.store, schedules: ctx.svc, logger: silentLogger });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/schedules`;
});
after(() => { server.close(); ctx.scheduler.stop(); });

test('API: full lifecycle', async () => {
  let res = await post('/', input());
  assert.equal(res.status, 201);
  const { schedule } = await res.json();
  const id = schedule.id;

  assert.equal((await (await api(`/${id}`)).json()).name, 'Morning reminder');
  res = await api(`/${id}`, { method: 'PATCH', body: JSON.stringify({ name: 'Renamed' }) });
  assert.equal((await res.json()).schedule.name, 'Renamed');
  assert.equal((await (await post(`/${id}/pause`)).json()).status, 'paused');
  assert.equal((await (await post(`/${id}/resume`)).json()).status, 'active');
  res = await post(`/${id}/duplicate`, { name: 'Copy' });
  assert.equal(res.status, 201);
  const copyId = (await res.json()).schedule.id;
  assert.equal((await (await api('/')).json()).total, 2);
  assert.equal((await (await api('/?status=paused')).json()).schedules[0].id, copyId);
  assert.equal((await (await post(`/${id}/run`)).json()).sent, 1);
  assert.ok((await (await api('/upcoming?days=2')).json()).runs.length >= 1);
  assert.equal((await api(`/${copyId}`, { method: 'DELETE' })).status, 200);
  assert.equal((await api(`/${copyId}`)).status, 404);
});

test('API: validation errors are friendly 400s with details', async () => {
  const res = await post('/', { recurrence: { type: 'daily', time: '9pm' }, groupIds: [], messages: ['hi'] });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /HH:MM/);
  assert.equal(body.details.length, 2);
});

test('API: preview without saving', async () => {
  const res = await post('/preview', { recurrence: { type: 'weekly', time: '07:00', days: ['mon', 'thu'] }, count: 4 });
  const body = await res.json();
  assert.equal(body.description, 'Every Mon, Thu at 07:00');
  assert.equal(body.nextRuns.length, 4);
});

test('API: schedules require the token', async () => {
  assert.equal((await fetch(`${base}/`)).status, 401);
});
