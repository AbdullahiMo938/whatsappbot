import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { buildConfig } from '../src/config/index.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { createStore } from '../src/db/store.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

const auth = { headers: { authorization: 'Bearer secret' } };
let dir, store, servers = [];

async function start(dashboardDir) {
  const config = buildConfig({ API_TOKEN: 'secret', PORT: '0', TIMEZONE: 'Europe/London' });
  const whatsapp = fakeWhatsApp();
  const scheduler = new SchedulerService({ whatsapp, logger: silentLogger });
  const app = createApp({ config, whatsapp, scheduler, store, logger: silentLogger, dashboardDir });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Dashboard</title>');
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log(1)');

  store = createStore(':memory:');
  store.groups.sync([{ id: 'g1@g.us', name: 'Family Chat' }]);
  store.schedules.create({
    id: 'daily', name: 'Morning', recurrence: { type: 'daily', time: '09:00' }, timezone: 'Europe/London',
    enabled: true, groupIds: ['g1@g.us'], messages: ['hi'],
  });
  store.history.record({ scheduleId: 'daily', groupId: 'g1@g.us', body: 'hi', status: 'sent' });
  store.history.record({ scheduleId: 'daily', groupId: 'g1@g.us', body: 'hi', status: 'failed', error: 'oops' });
  store.history.record({ groupId: 'g1@g.us', body: 'x', status: 'skipped' });
});

after(() => {
  for (const s of servers) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('serves the built dashboard with security headers', async () => {
  const base = await start(dir);
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title>Dashboard/);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'no-cache');

  const asset = await fetch(`${base}/assets/app.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /javascript/);
});

test('client-side routes fall back to index.html, API routes do not', async () => {
  const base = await start(dir);
  const page = await fetch(`${base}/schedules/calendar`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Dashboard/);

  const api = await fetch(`${base}/api/nope`, auth);
  assert.equal(api.status, 404);
  assert.deepEqual(await api.json(), { error: 'Not found' });
});

test('without a build, / explains how to build the dashboard', async () => {
  const base = await start(path.join(dir, 'missing'));
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /npm run build/);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});

test('GET /api/history needs the token and names groups and schedules', async () => {
  const base = await start(dir);
  assert.equal((await fetch(`${base}/api/history`)).status, 401);

  const all = await (await fetch(`${base}/api/history`, auth)).json();
  assert.equal(all.entries.length, 3);

  const failed = await (await fetch(`${base}/api/history?status=failed`, auth)).json();
  assert.equal(failed.entries.length, 1);
  assert.equal(failed.entries[0].groupName, 'Family Chat');
  assert.equal(failed.entries[0].scheduleName, 'Morning');
  assert.equal(failed.entries[0].error, 'oops');

  const bad = await fetch(`${base}/api/history?status=bogus`, auth);
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /status must be one of/);
});

test('GET /api/history/daily buckets counts per day in the bot timezone', async () => {
  const base = await start(dir);
  const body = await (await fetch(`${base}/api/history/daily?days=7`, auth)).json();
  assert.equal(body.timezone, 'Europe/London');
  assert.equal(body.days.length, 7);
  const today = body.days.at(-1);
  assert.deepEqual({ sent: today.sent, failed: today.failed, skipped: today.skipped }, { sent: 1, failed: 1, skipped: 1 });
  assert.ok(body.days.slice(0, -1).every((d) => d.sent + d.failed + d.skipped === 0));
  assert.ok(body.days.every((d, i, a) => i === 0 || d.date > a[i - 1].date), 'oldest first');

  const clamped = await (await fetch(`${base}/api/history/daily?days=500`, auth)).json();
  assert.equal(clamped.days.length, 90);
});

test('GET /api/settings/general reports timezone, pace and limits', async () => {
  const base = await start(dir);
  assert.equal((await fetch(`${base}/api/settings/general`)).status, 401);
  const s = await (await fetch(`${base}/api/settings/general`, auth)).json();
  assert.equal(s.timezone, 'Europe/London');
  assert.equal(s.timezoneFromEnv, true);
  assert.equal(s.locale, 'en-GB');
  assert.equal(s.minIntervalMinutes, 5);
  assert.equal(s.missedRunGraceMinutes, 15);
  assert.equal(s.sendDelaySeconds, 1.5);
  assert.deepEqual(s.limits, { name: 100, groups: 50, messages: 10, messageLength: 4096 });
  assert.match(s.version, /^\d+\.\d+\.\d+/);
});
