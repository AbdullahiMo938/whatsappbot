import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { buildConfig } from '../src/config/index.js';
import { SchedulerService } from '../src/services/scheduler.service.js';
import { createStore } from '../src/db/store.js';
import { fakeWhatsApp, silentLogger } from './helpers.js';

let server, base;

before(async () => {
  const config = buildConfig({ API_TOKEN: 'secret', PORT: '0' });
  const whatsapp = fakeWhatsApp();
  const scheduler = new SchedulerService({ whatsapp, logger: silentLogger, cronLib: { schedule: () => ({ stop() {} }) } });
  scheduler.load([{ id: 's1', cron: '* * * * *', groupIds: ['g@g.us'], messages: ['m'] }]);
  const store = createStore(':memory:');
  store.history.record({ groupId: 'g@g.us', body: 'm', status: 'sent' });
  const app = createApp({ config, whatsapp, scheduler, store, logger: silentLogger });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

test('health is public', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test('status requires the API token', async () => {
  assert.equal((await fetch(`${base}/status`)).status, 401);
  assert.equal((await fetch(`${base}/status`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
  const res = await fetch(`${base}/status`, { headers: { authorization: 'Bearer secret' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.whatsapp.ready, true);
  assert.equal(body.schedules[0].id, 's1');
  assert.equal(body.messages.allTime.sent, 1);
  assert.equal(body.messages.today.sent, 1);
});

test('unknown routes return friendly JSON 404', async () => {
  const res = await fetch(`${base}/nope`, { headers: { authorization: 'Bearer secret' } });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Not found' });
});

test('malformed JSON gets a friendly 400, not a stack trace', async () => {
  const res = await fetch(`${base}/status`, {
    method: 'POST', body: '{bad', headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not valid JSON/);
});
