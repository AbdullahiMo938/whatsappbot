import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WhatsAppService, ConnectionState } from '../src/services/whatsapp.service.js';
import { FakeClient, silentLogger } from './helpers.js';

function setup(extra = {}) {
  const client = new FakeClient();
  const wa = new WhatsAppService({
    config: { readyTimeoutMs: 0, ...extra },
    logger: silentLogger,
    clientFactory: () => client,
  });
  return { client, wa };
}

test('tracks connection state through the login lifecycle', async () => {
  const { client, wa } = setup();
  await wa.start();
  assert.ok(client.initialized);
  assert.equal(wa.state, ConnectionState.STARTING);

  const orig = console.log; console.log = () => {}; // silence QR art
  client.emit('qr', 'qr-data');
  console.log = orig;
  assert.equal(wa.getStatus().qrAvailable, true);

  client.emit('authenticated');
  assert.equal(wa.state, ConnectionState.AUTHENTICATED);
  client.emit('ready');
  assert.equal(wa.isReady(), true);
  assert.ok(wa.getStatus().readySince);

  client.emit('disconnected', 'LOGOUT');
  assert.equal(wa.state, ConnectionState.DISCONNECTED);
  assert.equal(wa.isReady(), false);
});

test('getGroups returns only groups with name and id', async () => {
  const { client, wa } = setup();
  await wa.start();
  client.emit('ready');
  assert.deepEqual(await wa.getGroups(), [{ id: 'a@g.us', name: 'Group A' }]);
});

test('sendMessage refuses to send until ready', async () => {
  const { client, wa } = setup();
  await wa.start();
  await assert.rejects(wa.sendMessage('a@g.us', 'hi'), { code: 'WA_NOT_READY' });
  client.emit('ready');
  await wa.sendMessage('a@g.us', 'hi');
  assert.deepEqual(client.sent, [{ id: 'a@g.us', text: 'hi' }]);
});

test('ready timeout fires if READY never arrives after authentication', async () => {
  const client = new FakeClient();
  let fired = false;
  const wa = new WhatsAppService({
    config: { readyTimeoutMs: 20 }, logger: silentLogger,
    clientFactory: () => client, onReadyTimeout: () => { fired = true; },
  });
  await wa.start();
  client.emit('authenticated');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fired, true);
});

test('ready timeout is cancelled once READY arrives', async () => {
  const client = new FakeClient();
  let fired = false;
  const wa = new WhatsAppService({
    config: { readyTimeoutMs: 20 }, logger: silentLogger,
    clientFactory: () => client, onReadyTimeout: () => { fired = true; },
  });
  await wa.start();
  client.emit('authenticated');
  client.emit('ready');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fired, false);
});

test('stop destroys the client', async () => {
  const { client, wa } = setup();
  await wa.start();
  await wa.stop();
  assert.ok(client.destroyed);
  assert.equal(wa.state, ConnectionState.STOPPED);
});
