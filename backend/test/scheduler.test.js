import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SchedulerService, loadSchedulesFile, validateSchedule } from '../src/services/scheduler.service.js';
import { PROJECT_ROOT } from '../src/config/index.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const sample = {
  id: 's1', name: 'Sample', cron: '35 10 * * *',
  groupIds: ['g1@g.us', 'g2@g.us'], messages: ['hello', 'world'],
};

function fakeCron() {
  const tasks = [];
  return {
    tasks,
    schedule(expr, fn, opts) {
      const t = { expr, fn, opts, stopped: false, stop() { this.stopped = true; } };
      tasks.push(t);
      return t;
    },
  };
}

test('the shipped schedules file keeps the test job (now 10:09) and adds the weekly Tuesday 7 PM names', () => {
  const list = loadSchedulesFile(path.join(PROJECT_ROOT, 'config/schedules.json'));
  assert.equal(list.length, 2);
  const test1035 = list.find((s) => s.id === 'daily-1035-test');
  assert.equal(test1035.cron, '9 10 * * *');
  assert.deepEqual(test1035.groupIds, ['120363408469506959@g.us']);
  assert.deepEqual(test1035.messages, ['📢 test 1', '✅ test 2']);
  const names = list.find((s) => s.id === 'daily-1900-names');
  assert.equal(names.cron, '0 19 * * 2'); // Tuesdays 7 PM
  assert.equal(names.timezone, 'Europe/London');
  assert.deepEqual(names.groupIds, ['120363408469506959@g.us']); // "Testing phase"
  assert.deepEqual(names.messages, ['Abdullahi', 'Yasin', 'Ayoub', 'yahya', 'Ahmed']);
});

test('validateSchedule flags bad definitions', () => {
  assert.deepEqual(validateSchedule(sample), []);
  assert.equal(validateSchedule({ ...sample, cron: 'nope' }).length, 1);
  assert.equal(validateSchedule({ ...sample, groupIds: [] }).length, 1);
  assert.equal(validateSchedule({ ...sample, messages: [''] }).length, 1);
});

test('loadSchedulesFile rejects duplicate ids and returns [] when missing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-'));
  const f = path.join(dir, 's.json');
  fs.writeFileSync(f, JSON.stringify({ schedules: [sample, sample] }));
  assert.throws(() => loadSchedulesFile(f), /duplicate/);
  assert.deepEqual(loadSchedulesFile(path.join(dir, 'missing.json')), []);
});

test('registers cron jobs with timezone and skips disabled ones', () => {
  const cron = fakeCron();
  const s = new SchedulerService({ whatsapp: fakeWhatsApp(), logger: silentLogger, timezone: 'Europe/London', cronLib: cron });
  s.load([sample, { ...sample, id: 's2', enabled: false }]);
  assert.equal(cron.tasks.length, 1);
  assert.equal(cron.tasks[0].expr, '35 10 * * *');
  assert.equal(cron.tasks[0].opts.timezone, 'Europe/London');
  assert.equal(s.list().length, 2);
  assert.equal(s.list()[1].enabled, false);
  s.stop();
  assert.equal(cron.tasks[0].stopped, true);
});

test('a trigger sends every message to every group in order', async () => {
  const wa = fakeWhatsApp();
  const cron = fakeCron();
  const s = new SchedulerService({ whatsapp: wa, logger: silentLogger, sendDelayMs: 0, cronLib: cron });
  s.load([sample]);
  await cron.tasks[0].fn();
  assert.deepEqual(wa.sent, [
    { id: 'g1@g.us', text: 'hello' }, { id: 'g1@g.us', text: 'world' },
    { id: 'g2@g.us', text: 'hello' }, { id: 'g2@g.us', text: 'world' },
  ]);
  assert.ok(s.list()[0].lastRun);
});

test('skips sending while WhatsApp is disconnected', async () => {
  const wa = fakeWhatsApp({ ready: false });
  const s = new SchedulerService({ whatsapp: wa, logger: silentLogger, sendDelayMs: 0, cronLib: fakeCron() });
  s.load([sample]);
  const res = await s.run('s1');
  assert.equal(res[0].status, 'skipped');
  assert.equal(wa.sent.length, 0);
});

test('one failed send does not stop the rest', async () => {
  const wa = fakeWhatsApp();
  wa.sendMessage = async (id, text) => {
    if (id === 'g1@g.us') throw new Error('boom');
    wa.sent.push({ id, text });
  };
  const s = new SchedulerService({ whatsapp: wa, logger: silentLogger, sendDelayMs: 0, cronLib: fakeCron() });
  s.load([sample]);
  const res = await s.run('s1');
  assert.equal(res.filter((r) => r.status === 'failed').length, 2);
  assert.equal(wa.sent.length, 2);
});

test('overlapping triggers of the same schedule are ignored', async () => {
  const wa = fakeWhatsApp();
  let release;
  wa.sendMessage = () => new Promise((r) => { release = r; });
  const s = new SchedulerService({ whatsapp: wa, logger: silentLogger, sendDelayMs: 0, cronLib: fakeCron() });
  s.load([{ ...sample, groupIds: ['g1@g.us'], messages: ['x'] }]);
  const first = s.run('s1');
  assert.deepEqual(await s.run('s1'), []);
  release();
  await first;
});
