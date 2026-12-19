import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createStore } from '../src/db/store.js';
import { migrate } from '../src/db/index.js';
import { migrations } from '../src/db/migrations.js';
import { deliveryOf } from '../src/db/repositories/history.repo.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { SchedulesService } from '../src/services/schedules.service.js';
import { createApp } from '../src/app.js';
import { buildConfig } from '../src/config/index.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const schedule = (id, name, groupIds = ['g1@g.us']) => ({
  id, name, recurrence: { type: 'daily', time: '09:00' }, timezone: 'Europe/London', enabled: true, groupIds, messages: ['hello'],
});

function seededStore() {
  const store = createStore(':memory:');
  store.groups.sync([{ id: 'g1@g.us', name: 'Family Chat' }, { id: 'g2@g.us', name: 'Sunday Football' }]);
  store.schedules.create(schedule('s1', 'Morning reminder'));
  store.schedules.create(schedule('s2', 'Football', ['g2@g.us']));
  return store;
}

const at = (iso) => (id) => (store) => store.db.prepare('UPDATE message_history SET created_at = ? WHERE id = ?').run(iso, id);

test('history snapshots names, so they survive renames and deletes', () => {
  const store = seededStore();
  store.history.record({ scheduleId: 's2', groupId: 'g2@g.us', body: 'kick-off', status: 'sent' });
  store.schedules.delete('s2');
  store.groups.sync([{ id: 'g1@g.us', name: 'Family Chat' }], { full: true }); // left Sunday Football
  const [e] = store.history.list();
  assert.equal(e.scheduleId, null); // FK set null on delete
  assert.equal(e.scheduleName, 'Football');
  assert.equal(e.groupName, 'Sunday Football');

  // A renamed schedule shows its current name.
  store.history.record({ scheduleId: 's1', groupId: 'g1@g.us', body: 'hi', status: 'sent' });
  store.schedules.update({ ...store.schedules.get('s1'), name: 'Wake-up call' });
  assert.equal(store.history.list({ scheduleId: 's1' })[0].scheduleName, 'Wake-up call');
  store.close();
});

test('history search: words, filters, date range, paging and total', () => {
  const store = seededStore();
  const rows = [
    ['s1', 'g1@g.us', 'Good morning family', 'sent', null, '2026-12-01T08:00:00Z'],
    ['s1', 'g1@g.us', 'Good morning again', 'failed', 'chat not found', '2026-12-02T08:00:00Z'],
    ['s2', 'g2@g.us', 'Football at ten', 'sent', null, '2026-12-03T18:00:00Z'],
    ['s2', 'g2@g.us', 'Football cancelled', 'skipped', 'WhatsApp not connected', '2026-12-04T18:00:00Z'],
  ];
  for (const [scheduleId, groupId, body, status, error, createdAt] of rows) {
    const id = store.history.record({ scheduleId, groupId, body, status, error, manual: body.includes('again') });
    at(createdAt)(id)(store);
  }
  assert.equal(store.history.search().total, 4);
  assert.deepEqual(store.history.search({ search: 'football' }).entries.map((e) => e.body), ['Football cancelled', 'Football at ten']);
  assert.equal(store.history.search({ search: 'sunday ten' }).total, 1, 'group name + body words');
  assert.equal(store.history.search({ search: 'not found' }).total, 1, 'matches error text');
  assert.equal(store.history.search({ search: '100%_' }).total, 0, 'no wildcard surprises');
  assert.equal(store.history.search({ status: 'sent' }).total, 2);
  assert.equal(store.history.search({ groupId: 'g2@g.us', status: 'skipped' }).total, 1);
  assert.equal(store.history.search({ from: '2026-12-02T00:00:00Z', to: '2026-12-04T00:00:00Z' }).total, 2);
  assert.equal(store.history.search({ manual: true }).total, 1);
  const page = store.history.search({ limit: 3, offset: 3 });
  assert.equal(page.total, 4);
  assert.deepEqual(page.entries.map((e) => e.body), ['Good morning family']);
  store.close();
});

test('delivery receipts only move forward', () => {
  const store = seededStore();
  store.history.record({ scheduleId: 's1', groupId: 'g1@g.us', body: 'x', status: 'sent', waMessageId: 'true_g1@g.us_ABC', ack: 0 });
  const delivery = () => store.history.list()[0].delivery;
  assert.equal(delivery(), 'pending');
  assert.equal(store.history.updateAck('true_g1@g.us_ABC', 1), true);
  assert.equal(delivery(), 'sent');
  store.history.updateAck('true_g1@g.us_ABC', 3);
  assert.equal(delivery(), 'read');
  assert.equal(store.history.updateAck('true_g1@g.us_ABC', 2), false, 'no going back');
  assert.equal(store.history.updateAck('true_g1@g.us_ABC', -1), false, 'an error never overrides read');
  assert.equal(delivery(), 'read');
  assert.equal(store.history.updateAck('unknown', 2), false);
  assert.equal(store.history.search({ delivery: 'read' }).total, 1);
  assert.equal(deliveryOf('failed', 3), null);
  assert.equal(deliveryOf('sent', null), 'sent');
  assert.equal(deliveryOf('sent', -1), 'error');
  store.close();
});

test('the scheduler stores WhatsApp message ids and marks manual sends', async () => {
  const store = seededStore();
  const whatsapp = fakeWhatsApp();
  let n = 0;
  whatsapp.sendMessage = async (id) => ({ id: { _serialized: `true_${id}_${++n}` }, ack: 0 });
  const scheduler = new SchedulerService({ whatsapp, logger: silentLogger, history: store.history, sendDelayMs: 0 });
  scheduler.load(store.schedules.list());
  await scheduler.run('s1', { manual: true });
  await scheduler.run('s2');
  const [auto, manual] = store.history.list();
  assert.equal(manual.manual, true);
  assert.equal(manual.delivery, 'pending');
  assert.equal(auto.manual, false);
  assert.equal(store.history.updateAck('true_g1@g.us_1', 2), true);
  assert.equal(store.history.list({ scheduleId: 's1' })[0].delivery, 'delivered');
  scheduler.stop();
  store.close();
});

test('migration 5 backfills names into existing history', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`);
  for (const m of migrations.filter((x) => x.version <= 4)) {
    db.exec(m.up);
    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
  }
  db.prepare("INSERT INTO groups (id, name) VALUES ('g1@g.us', 'Family Chat')").run();
  db.prepare("INSERT INTO schedules (id, name, cron) VALUES ('s1', 'Old one', '0 9 * * *')").run();
  db.prepare("INSERT INTO message_history (schedule_id, group_id, body, status) VALUES ('s1', 'g1@g.us', 'hi', 'sent')").run();
  migrate(db);
  const row = db.prepare('SELECT schedule_name, group_name, manual, ack FROM message_history').get();
  assert.deepEqual({ ...row }, { schedule_name: 'Old one', group_name: 'Family Chat', manual: 0, ack: null });
  db.close();
});

// ── API ───────────────────────────────────────────────────────────────────

let server;
let base;
let store;
const auth = { headers: { authorization: 'Bearer secret' } };
const get = async (p) => {
  const res = await fetch(`${base}${p}`, auth);
  return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text(), res };
};

before(async () => {
  store = seededStore();
  const config = buildConfig({ API_TOKEN: 'secret', PORT: '0', TIMEZONE: 'Europe/London' });
  const whatsapp = fakeWhatsApp();
  const scheduler = new SchedulerService({ whatsapp, logger: silentLogger, timezone: 'Europe/London' });
  scheduler.load(store.schedules.list());
  const schedules = new SchedulesService({ store, scheduler, logger: silentLogger, timezone: 'Europe/London' });
  // 23:30 UTC on 1 Jul is 00:30 on 2 Jul in London (BST): must count on the 2nd.
  at('2026-07-01T23:30:00Z')(store.history.record({ scheduleId: 's1', groupId: 'g1@g.us', body: '=cmd|calc', status: 'sent' }))(store);
  at('2026-07-01T12:00:00Z')(store.history.record({ scheduleId: 's2', groupId: 'g2@g.us', body: 'Hi, "team"\nline 2', status: 'failed', error: 'oops' }))(store);
  const app = createApp({ config, whatsapp, scheduler, store, schedules, logger: silentLogger });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

test('GET /api/history filters by day in the bot timezone and returns totals', async () => {
  const r = await get('/history?from=2026-07-02&to=2026-07-02');
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 1);
  assert.equal(r.body.entries[0].body, '=cmd|calc');
  assert.equal(r.body.entries[0].scheduleName, 'Morning reminder');
  assert.equal(r.body.entries[0].delivery, 'sent');
  assert.equal((await get('/history?search=team&status=failed')).body.total, 1);
  assert.equal((await get('/history?from=2026-07-03&to=2026-07-01')).status, 400);
  assert.match((await get('/history?from=yesterday')).body.error, /must be a date/);
  assert.equal((await get('/history?delivery=bogus')).status, 400);
});

test('GET /api/history/daily accepts a date range for the calendar', async () => {
  const r = await get('/history/daily?from=2026-06-30&to=2026-07-03');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.days.map((d) => [d.date, d.sent, d.failed]), [
    ['2026-06-30', 0, 0], ['2026-07-01', 0, 1], ['2026-07-02', 1, 0], ['2026-07-03', 0, 0],
  ]);
  assert.equal((await get('/history/daily?from=2026-01-01&to=2027-06-01')).status, 400);
  assert.equal((await get('/history/daily?from=2026-07-01')).status, 400);
});

test('GET /api/history/export.csv is spreadsheet-safe', async () => {
  const r = await get('/history/export.csv?from=2026-07-01&to=2026-07-02');
  assert.equal(r.status, 200);
  assert.match(r.res.headers.get('content-type'), /text\/csv/);
  assert.match(r.res.headers.get('content-disposition'), /attachment; filename="message-history-/);
  const text = r.body.replace(/^\uFEFF/, '');
  const lines = text.split('\r\n');
  assert.match(lines[0], /^Time,Time \(Europe\/London\),Status,Delivery,Schedule,Group/);
  assert.ok(text.includes(",'=cmd|calc,"), 'formula defused');
  assert.ok(text.includes('"Hi, ""team""\nline 2"'), 'quotes, commas and newlines escaped');
  assert.equal((await fetch(`${base}/history/export.csv`)).status, 401);
});

test('GET /api/schedules/upcoming accepts a window and names groups', async () => {
  const from = new Date(Date.now() + 86400000);
  const to = new Date(from.getTime() + 3 * 86400000);
  const r = await get(`/schedules/upcoming?from=${from.toISOString()}&to=${to.toISOString()}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.runs.length, 6); // two daily schedules × 3 days
  assert.ok(r.body.runs.every((x) => x.at >= from.toISOString() && x.at < to.toISOString()));
  assert.deepEqual(r.body.runs.find((x) => x.scheduleId === 's2').groups, [{ id: 'g2@g.us', name: 'Sunday Football' }]);
  const past = await get(`/schedules/upcoming?from=2020-01-01T00:00:00Z&to=2020-02-01T00:00:00Z`);
  assert.deepEqual(past.body.runs, []);
  assert.equal((await get('/schedules/upcoming?from=nope')).status, 400);
});
