import test from 'node:test';
import assert from 'node:assert/strict';
import { NetworkClock } from '../src/services/clock.service.js';
import { SchedulerService } from '../src/services/scheduler.service.js';

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return logger; } };
const ok = (offsetMs) => async () => ({ offsetMs, rttMs: 10 });
const fail = async () => { throw new Error('down'); };

test('uses the median NTP offset and corrects now()', async () => {
  const offsets = [-7300, -7200, -9000];
  let i = 0;
  const clock = new NetworkClock({ logger, intervalMs: 0, ntpServers: ['a', 'b', 'c'], query: { ntp: async () => ({ offsetMs: offsets[i++] }), http: fail } });
  await clock.start();
  assert.equal(clock.offsetMs, -7300);
  assert.equal(clock.source, 'ntp');
  assert.ok(Math.abs(clock.now().getTime() - (Date.now() - 7300)) < 50);
});

test('falls back to HTTP Date when every NTP server fails', async () => {
  const clock = new NetworkClock({ logger, intervalMs: 0, ntpServers: ['a'], httpServers: ['h'], query: { ntp: fail, http: ok(-7000) } });
  await clock.start();
  assert.equal(clock.offsetMs, -7000);
  assert.equal(clock.source, 'http');
});

test('keeps the previous offset when nothing answers', async () => {
  let up = true;
  const clock = new NetworkClock({ logger, intervalMs: 0, ntpServers: ['a'], httpServers: ['h'], query: { ntp: async () => (up ? { offsetMs: 4000 } : fail()), http: fail } });
  await clock.sync();
  up = false;
  assert.equal(await clock.sync(), false);
  assert.equal(clock.offsetMs, 4000);
  assert.ok(clock.getStatus().lastError);
});

test('emits change only when the offset moves noticeably', async () => {
  let off = 0;
  const clock = new NetworkClock({ logger, intervalMs: 0, ntpServers: ['a'], query: { ntp: async () => ({ offsetMs: off }), http: fail } });
  const changes = [];
  clock.on('change', (c) => changes.push(c.offsetMs));
  off = -7000; await clock.sync();
  off = -7200; await clock.sync();
  off = 1000; await clock.sync();
  assert.deepEqual(changes, [-7000, 1000]);
});

test('disabled clock is the computer clock', async () => {
  const clock = new NetworkClock({ logger, enabled: false, query: { ntp: fail, http: fail } });
  await clock.start();
  assert.equal(clock.offsetMs, 0);
});

test('scheduler with a slow corrected clock does not send early', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 20, 8, 59, 50) });
  const offsetMs = -7000; // computer clock 7 s fast
  const sent = [];
  const wa = { isReady: () => true, sendMessage: async (g, text) => { sent.push(Date.now() + offsetMs); return { id: { _serialized: 'x' } }; } };
  const s = new SchedulerService({ whatsapp: wa, logger, timezone: 'UTC', sendDelayMs: 0, now: () => new Date(Date.now() + offsetMs) });
  s.upsert({ id: 'a', enabled: true, groupIds: ['g@g.us'], messages: ['hi'], recurrence: { type: 'daily', time: '09:00' }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  t.mock.timers.tick(10_000); // local clock reads 09:00:00, real time is 08:59:53
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 0, 'must not send at local 09:00');
  t.mock.timers.tick(7_000);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  assert.equal(new Date(sent[0]).toISOString(), '2026-12-20T09:00:00.000Z');
  s.stop?.();
});
