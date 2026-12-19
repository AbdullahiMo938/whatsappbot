import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { NetworkClock } from '../src/utils/clock.js';
import { createClockedCron } from '../src/services/scheduler.service.js';

test('network clock keeps the lowest-delay sample and ignores the PC clock', async () => {
  let mono = 1000;
  const samples = [{ theta: 5_000, delay: 80 }, { theta: 7_000, delay: 12 }, { theta: 9_000, delay: 40 }];
  let i = 0;
  const clock = new NetworkClock({
    servers: ['a'], samplesPerServer: 3, monotonic: () => mono,
    query: async (host) => ({ host, ...samples[i++] }),
  });
  assert.equal(clock.isSynced(), false);
  assert.equal(await clock.sync(), true);
  assert.equal(clock.now(), 1000 + 7_000); // best (12 ms) sample wins
  mono += 250;
  assert.equal(clock.now(), 1250 + 7_000); // advances with the monotonic timer only
  assert.equal(clock.getStatus().source, 'network');
  assert.equal(clock.lastSync.server, 'a');
});

test('network clock falls through unreachable servers and reports total failure', async () => {
  const clock = new NetworkClock({
    servers: ['down', 'up'], samplesPerServer: 1,
    query: async (host) => { if (host === 'down') throw new Error('no reply'); return { host, theta: 1, delay: 5 }; },
  });
  assert.equal(await clock.sync(), true);
  assert.equal(clock.lastSync.server, 'up');

  const offline = new NetworkClock({ servers: ['x'], query: async () => { throw new Error('no reply from x'); } });
  assert.equal(await offline.sync(), false);
  assert.match(offline.getStatus().source, /pc-clock/);
  assert.match(offline.lastError, /no reply from x/);
});

test('clocked cron fires on network time, not PC time', async () => {
  // Network time is set to 2030-01-01T00:00:00.850Z: years away from the PC
  // clock. The next "every second" run is due 150 ms of real time later.
  const base = Date.UTC(2030, 0, 1, 0, 0, 0, 850);
  const start = performance.now();
  const fakeClock = { now: () => base + (performance.now() - start) };
  const cron = createClockedCron(fakeClock);
  const firedAt = [];
  const task = cron.schedule('* * * * * *', () => firedAt.push(fakeClock.now()), { timezone: 'Europe/London' });
  assert.equal(task.nextRun().toISOString(), '2030-01-01T00:00:01.000Z');
  await new Promise((r) => setTimeout(r, 400));
  task.stop();
  assert.equal(firedAt.length, 1);
  const lateBy = firedAt[0] - Date.UTC(2030, 0, 1, 0, 0, 1);
  assert.ok(lateBy >= -2 && lateBy < 60, `fired ${lateBy} ms after the network-time second`);
  assert.equal(task.nextRun().toISOString(), '2030-01-01T00:00:02.000Z');
});

test('clocked cron skips a run it wakes up for far too late', async () => {
  let now = Date.UTC(2030, 0, 1, 0, 0, 59, 990);
  const fakeClock = { now: () => now };
  const warnings = [];
  const cron = createClockedCron(fakeClock, { logger: { warn: (m) => warnings.push(m), error() {} } });
  let fired = 0;
  const task = cron.schedule('* * * * *', () => fired++, { name: 'every minute' });
  now += 5 * 60_000; // the machine "slept" through the run
  await new Promise((r) => setTimeout(r, 50));
  task.stop();
  assert.equal(fired, 0);
  assert.match(warnings[0], /Missed run of "every minute"/);
});
