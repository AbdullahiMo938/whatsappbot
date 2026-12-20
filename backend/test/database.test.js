import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/db/store.js';
import { migrate, schemaVersion } from '../src/db/index.js';
import { migrations } from '../src/db/migrations.js';
import { importLegacySchedules, IMPORT_MARKER } from '../src/services/legacyImport.service.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { PROJECT_ROOT } from '../src/config/index.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wabot-db-'));
const sample = { id: 's1', name: 'Sample', cron: '0 9 * * 1', groupIds: ['g1@g.us', 'g2@g.us'], messages: ['a', 'b'] };
const noCron = { schedule: () => ({ stop() {} }) };

test('migrations run once and are idempotent', () => {
  const store = createStore(':memory:');
  assert.equal(schemaVersion(store.db), migrations.at(-1).version);
  migrate(store.db); // second run is a no-op
  assert.equal(store.db.prepare('SELECT COUNT(*) FROM schema_migrations').pluck().get(), migrations.length);
  store.close();
});

test('schedules: create, read, update, enable/disable, delete with cascade', () => {
  const store = createStore(':memory:');
  const created = store.schedules.create(sample);
  assert.deepEqual(created.groupIds, ['g1@g.us', 'g2@g.us']);
  assert.deepEqual(created.messages, ['a', 'b']);
  assert.equal(created.enabled, true);

  const updated = store.schedules.update({ ...sample, name: 'Renamed', groupIds: ['g3@g.us'], messages: ['z'], timezone: 'Europe/London' });
  assert.equal(updated.name, 'Renamed');
  assert.deepEqual(updated.groupIds, ['g3@g.us']);
  assert.deepEqual(updated.messages, ['z']);
  assert.equal(updated.timezone, 'Europe/London');
  assert.equal(store.schedules.update({ ...sample, id: 'missing' }), null);

  assert.ok(store.schedules.setEnabled('s1', false));
  assert.equal(store.schedules.get('s1').enabled, false);

  assert.ok(store.schedules.delete('s1'));
  assert.equal(store.schedules.get('s1'), null);
  assert.equal(store.db.prepare('SELECT COUNT(*) FROM schedule_messages').pluck().get(), 0);
  assert.equal(store.db.prepare('SELECT COUNT(*) FROM schedule_groups').pluck().get(), 0);
  store.close();
});

test('a failed write leaves no partial schedule behind', () => {
  const store = createStore(':memory:');
  store.schedules.create(sample);
  assert.throws(() => store.schedules.create(sample)); // duplicate id
  assert.equal(store.schedules.count(), 1);
  store.close();
});

test('groups sync keeps favourites', () => {
  const store = createStore(':memory:');
  store.groups.sync([{ id: 'a@g.us', name: 'Alpha' }, { id: 'b@g.us', name: 'Beta' }]);
  store.groups.setFavourite('b@g.us', true);
  store.groups.sync([{ id: 'b@g.us', name: 'Beta renamed' }]);
  const list = store.groups.list();
  assert.equal(list[0].id, 'b@g.us'); // favourites first
  assert.equal(list[0].name, 'Beta renamed');
  assert.equal(list[0].isFavourite, true);
  assert.equal(list.length, 2);
  store.close();
});

test('templates and settings round-trip', () => {
  const store = createStore(':memory:');
  const t = store.templates.create({ name: 'Hi', body: 'Hello 👋' });
  assert.equal(store.templates.update(t.id, { name: 'Hi', body: 'Hey' }).body, 'Hey');
  assert.equal(store.templates.list().length, 1);
  assert.ok(store.templates.delete(t.id));

  store.settings.set('timezone', 'Europe/London');
  store.settings.set('limits', { perHour: 30 });
  assert.equal(store.settings.get('timezone'), 'Europe/London');
  assert.deepEqual(store.settings.get('limits'), { perHour: 30 });
  assert.equal(store.settings.get('missing', 'dflt'), 'dflt');
  store.close();
});

test('history records, filters and counts', () => {
  const store = createStore(':memory:');
  store.schedules.create(sample);
  store.history.record({ scheduleId: 's1', groupId: 'g1@g.us', body: 'a', status: 'sent' });
  store.history.record({ scheduleId: 's1', groupId: 'g2@g.us', body: 'a', status: 'failed', error: 'boom' });
  assert.deepEqual(store.history.counts(), { sent: 1, failed: 1, skipped: 0 });
  assert.equal(store.history.list({ status: 'failed' })[0].error, 'boom');
  assert.equal(store.history.list({ groupId: 'g1@g.us' }).length, 1);
  assert.throws(() => store.history.record({ status: 'bogus' }));
  store.schedules.delete('s1');
  assert.equal(store.history.list()[0].scheduleId, null); // history survives schedule deletion
  store.close();
});

test('data survives closing and reopening the database (restart)', () => {
  const file = path.join(tmpDir(), 'bot.db');
  const a = createStore(file);
  a.schedules.create(sample);
  a.settings.set('x', 1);
  a.close();
  const b = createStore(file);
  assert.deepEqual(b.schedules.get('s1').messages, ['a', 'b']);
  assert.equal(b.settings.get('x'), 1);
  b.close();
});

test('legacy schedules file is imported once, then ignored', () => {
  const store = createStore(':memory:');
  const file = path.join(PROJECT_ROOT, 'config/schedules.json');
  assert.equal(importLegacySchedules(store, file).imported, 2);
  const s = store.schedules.get('daily-1035-test');
  assert.equal(s.cron, '9 10 * * *');
  assert.deepEqual(s.groupIds, ['120363408469506959@g.us']);
  assert.deepEqual(s.messages, ['📢 test 1', '✅ test 2']);
  assert.ok(store.settings.get(IMPORT_MARKER));

  // A user deleting the schedules later must not see them come back on restart.
  store.schedules.delete('daily-1035-test');
  store.schedules.delete('daily-1900-names');
  assert.equal(importLegacySchedules(store, file).skipped, true);
  assert.equal(store.schedules.count(), 0);
  store.close();
});

test('an invalid legacy file is reported and nothing is imported', () => {
  const store = createStore(':memory:');
  const file = path.join(tmpDir(), 's.json');
  fs.writeFileSync(file, JSON.stringify({ schedules: [{ ...sample, cron: 'bad' }] }));
  assert.throws(() => importLegacySchedules(store, file), /cron/);
  assert.equal(store.schedules.count(), 0);
  assert.equal(store.settings.get(IMPORT_MARKER), undefined);
  store.close();
});

test('scheduler records every outcome in history', async () => {
  const store = createStore(':memory:');
  store.schedules.create(sample);
  const wa = fakeWhatsApp();
  wa.sendMessage = async (id) => { if (id === 'g2@g.us') throw new Error('nope'); };
  const s = new SchedulerService({ whatsapp: wa, logger: silentLogger, sendDelayMs: 0, cronLib: noCron, history: store.history });
  s.load(store.schedules.list());
  await s.run('s1');
  assert.deepEqual(store.history.counts(), { sent: 2, failed: 2, skipped: 0 });

  wa.ready = false;
  await s.run('s1');
  assert.equal(store.history.counts().skipped, 4);
  store.close();
});

test('per-schedule timezone overrides the global one', () => {
  const tasks = [];
  const cron = { schedule: (e, f, o) => { tasks.push(o); return { stop() {} }; } };
  const s = new SchedulerService({ whatsapp: fakeWhatsApp(), logger: silentLogger, timezone: 'UTC', cronLib: cron });
  s.load([sample, { ...sample, id: 's2', timezone: 'Asia/Tokyo' }]);
  assert.equal(tasks[0].timezone, 'UTC');
  assert.equal(tasks[1].timezone, 'Asia/Tokyo');
});

test('forced import adds new schedules and updates existing ones', () => {
  const store = createStore(':memory:');
  const file = path.join(tmpDir(), 's.json');
  fs.writeFileSync(file, JSON.stringify({ schedules: [sample] }));
  importLegacySchedules(store, file);
  store.schedules.create({ ...sample, id: 'db-only' });
  fs.writeFileSync(file, JSON.stringify({ schedules: [{ ...sample, messages: ['new'] }, { ...sample, id: 's9' }] }));
  assert.deepEqual(importLegacySchedules(store, file, null, { force: true }), { imported: 1, updated: 1, skipped: false });
  assert.deepEqual(store.schedules.get('s1').messages, ['new']);
  assert.ok(store.schedules.get('db-only'));
  store.close();
});
