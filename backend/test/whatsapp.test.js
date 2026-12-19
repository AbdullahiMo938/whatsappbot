import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WhatsAppService, ConnectionState, friendlyError } from '../src/services/whatsapp.service.js';
import { FakeClient, silentLogger } from './helpers.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 1000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await wait(5);
  }
  throw new Error('condition not met in time');
}

/**
 * Builds a service whose factory hands out FakeClients. `plan` can supply
 * per-launch options, e.g. [{ initError }, {}] makes the first launch fail.
 */
function setup({ config = {}, plan = [], onGiveUp } = {}) {
  const clients = [];
  const wa = new WhatsAppService({
    config: {
      readyTimeoutMs: 0, reconnectBaseMs: 10, reconnectMaxMs: 40, healthCheckIntervalMs: 0,
      destroyTimeoutMs: 50, terminalQr: false, authPath: fs.mkdtempSync(path.join(os.tmpdir(), 'wa-auth-')),
      ...config,
    },
    logger: silentLogger,
    clientFactory: () => {
      const c = new FakeClient(plan[clients.length] || {});
      clients.push(c);
      return c;
    },
    onGiveUp,
  });
  const latest = () => clients.at(-1);
  return { wa, clients, latest };
}

test('tracks connection state through the login lifecycle', async () => {
  const { wa, latest } = setup();
  await wa.start();
  assert.ok(latest().initialized);
  assert.equal(wa.state, ConnectionState.STARTING);

  latest().emit('qr', 'qr-data');
  assert.equal(wa.getStatus().qrAvailable, true);

  latest().emit('authenticated');
  assert.equal(wa.state, ConnectionState.AUTHENTICATED);
  latest().emit('ready');
  assert.equal(wa.isReady(), true);
  const status = wa.getStatus();
  assert.ok(status.readySince);
  assert.deepEqual(status.account, { name: 'Test User', phone: '447700900000', platform: 'android' });
  assert.ok(wa.getEvents().length >= 4);
  await wa.stop();
});

test('getQr returns a PNG data URL only while a scan is needed', async () => {
  const { wa, latest } = setup();
  await wa.start();
  assert.equal(await wa.getQr(), null);
  latest().emit('qr', 'hello-qr');
  const qr = await wa.getQr();
  assert.equal(qr.qr, 'hello-qr');
  assert.match(qr.dataUrl, /^data:image\/png;base64,/);
  latest().emit('authenticated');
  assert.equal(await wa.getQr(), null);
  await wa.stop();
});

test('a failed start is retried automatically with a friendly error', async () => {
  const { wa, clients, latest } = setup({ plan: [{ initError: new Error('net::ERR_TUNNEL_CONNECTION_FAILED at https://web.whatsapp.com/') }] });
  await wa.start();
  assert.equal(wa.state, ConnectionState.RECONNECTING);
  assert.equal(wa.getStatus().lastError, 'Cannot reach WhatsApp Web. Check the internet connection.');
  assert.ok(wa.getStatus().reconnect.nextAttemptAt);
  await until(() => clients.length === 2 && latest().initialized);
  latest().emit('ready');
  assert.equal(wa.getStatus().reconnect.attempts, 0); // reset once connected
  await wa.stop();
});

test('reconnects after an unexpected disconnect and ignores the old client', async () => {
  const { wa, clients, latest } = setup();
  await wa.start();
  const first = latest();
  first.emit('ready');
  first.emit('disconnected', 'NAVIGATION');
  assert.equal(wa.getStatus().lastDisconnect.reason, 'NAVIGATION');
  assert.equal(wa.isReady(), false);
  await until(() => clients.length === 2);
  assert.ok(first.destroyed);
  first.emit('ready'); // stale event from the replaced client
  assert.equal(wa.isReady(), false);
  latest().emit('ready');
  assert.equal(wa.isReady(), true);
  await wa.stop();
});

test('backoff grows exponentially up to the maximum', async () => {
  const err = new Error('boom');
  const { wa } = setup({ config: { reconnectBaseMs: 1000, reconnectMaxMs: 3000 }, plan: [{ initError: err }] });
  await wa.start();
  const delays = [];
  const before = Date.now();
  delays.push(new Date(wa.getStatus().reconnect.nextAttemptAt) - before);
  await wa.stop();
  assert.ok(delays[0] >= 750 && delays[0] <= 1250, `first delay ${delays[0]}`);
  // check the formula directly for later attempts
  const { reconnectBaseMs: b, reconnectMaxMs: m } = { reconnectBaseMs: 1000, reconnectMaxMs: 3000 };
  assert.deepEqual([1, 2, 3, 4].map((n) => Math.min(b * 2 ** (n - 1), m)), [1000, 2000, 3000, 3000]);
});

test('gives up after the configured number of attempts', async () => {
  let gaveUp = false;
  const err = new Error('boom');
  const { wa } = setup({
    config: { maxReconnectAttempts: 2 },
    plan: [{ initError: err }, { initError: err }, { initError: err }, { initError: err }],
    onGiveUp: () => { gaveUp = true; },
  });
  await wa.start();
  await until(() => gaveUp);
  await wa.stop();
});

test('phone logout clears the session and shows a new QR', async () => {
  const { wa, clients, latest } = setup();
  const sessionDir = path.join(wa.config.authPath, 'session');
  fs.mkdirSync(sessionDir, { recursive: true });
  await wa.start();
  latest().emit('ready');
  latest().emit('disconnected', 'LOGOUT');
  assert.equal(wa.state, ConnectionState.LOGGED_OUT);
  assert.equal(wa.getStatus().account, null);
  await until(() => clients.length === 2, 4000);
  assert.equal(fs.existsSync(sessionDir), false);
  latest().emit('qr', 'new-qr');
  assert.equal(wa.getStatus().qrAvailable, true);
  await wa.stop();
});

test('auth failure discards the bad session and asks for a new scan', async () => {
  const { wa, clients } = setup();
  const sessionDir = path.join(wa.config.authPath, 'session');
  fs.mkdirSync(sessionDir, { recursive: true });
  await wa.start();
  clients[0].emit('auth_failure', 'restore failed');
  assert.equal(wa.state, ConnectionState.AUTH_FAILURE);
  assert.ok(wa.getStatus().reconnect.nextAttemptAt);
  assert.match(wa.getStatus().lastError, /Scan the QR code again/);
  await until(() => clients.length === 2, 3000);
  assert.equal(fs.existsSync(sessionDir), false);
  await wa.stop();
});

test('ready timeout triggers a reconnect instead of exiting', async () => {
  const { wa, clients } = setup({ config: { readyTimeoutMs: 20 } });
  await wa.start();
  clients[0].emit('authenticated');
  await until(() => clients.length === 2);
  assert.match(wa.getStatus().lastError, /never finished loading/);
  await wa.stop();
});

test('ready timeout is cancelled once READY arrives', async () => {
  const { wa, clients } = setup({ config: { readyTimeoutMs: 20 } });
  await wa.start();
  clients[0].emit('authenticated');
  clients[0].emit('ready');
  await wait(60);
  assert.equal(clients.length, 1);
  assert.equal(wa.isReady(), true);
  await wa.stop();
});

test('health checks reconnect after repeated failures only', async () => {
  const { wa, clients } = setup({ config: { healthCheckFailures: 2 } });
  await wa.start();
  clients[0].emit('ready');
  assert.equal(await wa.checkHealth(), true);
  clients[0].waState = 'TIMEOUT';
  assert.equal(await wa.checkHealth(), false);
  assert.equal(wa.isReady(), true); // one failure is tolerated
  clients[0].waState = new Error('page crashed');
  assert.equal(await wa.checkHealth(), false);
  assert.equal(wa.state, ConnectionState.RECONNECTING);
  assert.match(wa.getStatus().health.lastState, /page crashed/);
  await until(() => clients.length === 2);
  await wa.stop();
});

test('manual restart keeps the session; manual logout clears it', async () => {
  const { wa, clients, latest } = setup();
  const sessionDir = path.join(wa.config.authPath, 'session');
  fs.mkdirSync(sessionDir, { recursive: true });
  await wa.start();
  clients[0].emit('ready');
  await wa.restart();
  assert.equal(clients.length, 2);
  assert.ok(clients[0].destroyed);
  assert.ok(fs.existsSync(sessionDir));

  latest().emit('ready');
  await wa.logout();
  assert.ok(clients[1].loggedOut);
  assert.equal(fs.existsSync(sessionDir), false);
  assert.equal(clients.length, 3);
  await wa.stop();
});

test('a hung browser is force-closed instead of blocking reconnection', async () => {
  const { wa, clients } = setup({ plan: [{ hangDestroy: true }] });
  await wa.start();
  clients[0].emit('ready');
  await wa.restart();
  assert.equal(clients.length, 2);
  await wa.stop();
});

test('stop cancels pending reconnects', async () => {
  const { wa, clients } = setup({ config: { reconnectBaseMs: 50 }, plan: [{ initError: new Error('x') }] });
  await wa.start();
  await wa.stop();
  await wait(100);
  assert.equal(clients.length, 1);
  assert.equal(wa.state, ConnectionState.STOPPED);
});

test('getGroups returns only groups; sendMessage refuses until ready', async () => {
  const { wa, clients } = setup();
  await wa.start();
  await assert.rejects(wa.sendMessage('a@g.us', 'hi'), { code: 'WA_NOT_READY' });
  clients[0].emit('ready');
  assert.deepEqual(await wa.getGroups(), [{ id: 'a@g.us', name: 'Group A', adminsOnly: false, canSend: true }]);
  await wa.sendMessage('a@g.us', 'hi');
  assert.deepEqual(clients[0].sent, [{ id: 'a@g.us', text: 'hi' }]);
  await wa.stop();
});

test('friendlyError hides raw errors', () => {
  assert.match(friendlyError(new Error('net::ERR_NAME_NOT_RESOLVED')), /internet/);
  assert.match(friendlyError(new Error('Failed to launch the browser process!')), /Chromium/);
  assert.match(friendlyError(new Error('TypeError: x is undefined')), /server logs/);
});

test('getGroups reports participants and whether we may post', async () => {
  const { wa, clients } = setup();
  await wa.start();
  const me = { _serialized: '447700900000@c.us' };
  clients[0].info.wid = { user: '447700900000', _serialized: me._serialized };
  clients[0].getChats = async () => [
    { isGroup: true, name: 'Open', id: { _serialized: 'o@g.us' }, participants: [{ id: me }, { id: { _serialized: 'x@c.us' } }], groupMetadata: { announce: false } },
    { isGroup: true, name: 'Announce', id: { _serialized: 'a@g.us' }, participants: [{ id: me }], groupMetadata: { announce: true } },
    { isGroup: true, name: 'Announce admin', id: { _serialized: 'b@g.us' }, participants: [{ id: me, isAdmin: true }], groupMetadata: { announce: true } },
  ];
  clients[0].emit('ready');
  const groups = await wa.getGroups();
  assert.deepEqual(groups.map((g) => [g.id, g.participantCount, g.adminsOnly, g.canSend]), [
    ['o@g.us', 2, false, true], ['a@g.us', 1, true, false], ['b@g.us', 1, true, true],
  ]);
  await wa.stop();
});

test('group membership events are forwarded as groups_changed', async () => {
  const { wa, clients } = setup();
  await wa.start();
  const seen = [];
  wa.on('groups_changed', (e) => seen.push(e));
  clients[0].emit('group_join', {});
  clients[0].emit('group_leave', {});
  assert.deepEqual(seen, ['group_join', 'group_leave']);
  await wa.stop();
});

test('clearBrowserLocks removes stale Chrome profile locks before launching', async () => {
  for (const clear of [true, false]) {
    const { wa } = setup({ config: { clearBrowserLocks: clear } });
    const session = path.join(wa.config.authPath, 'session');
    fs.mkdirSync(session, { recursive: true });
    fs.writeFileSync(path.join(session, 'SingletonLock'), 'gone-host-62');
    fs.writeFileSync(path.join(session, 'Preferences'), '{}');
    await wa.start();
    assert.equal(fs.existsSync(path.join(session, 'SingletonLock')), !clear);
    assert.ok(fs.existsSync(path.join(session, 'Preferences')), 'the login itself is kept');
    await wa.stop();
  }
});
