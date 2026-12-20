import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildConfig, PROJECT_ROOT } from '../src/config/index.js';

test('defaults bind locally and keep the existing session folder', () => {
  const c = buildConfig({});
  assert.equal(c.server.host, '127.0.0.1');
  assert.equal(c.server.port, 3000);
  assert.equal(c.whatsapp.authPath, path.join(PROJECT_ROOT, '.wwebjs_auth'));
  assert.equal(c.scheduler.schedulesFile, path.join(PROJECT_ROOT, 'config/schedules.json'));
  assert.equal(c.whatsapp.headless, true);
});

test('reports every invalid value at once', () => {
  assert.throws(
    () => buildConfig({ PORT: 'abc', TIMEZONE: 'Mars/Base', LOG_LEVEL: 'loud' }),
    (err) => /PORT/.test(err.message) && /TIMEZONE/.test(err.message) && /LOG_LEVEL/.test(err.message),
  );
});

test('refuses a network-exposed bind without an API token', () => {
  assert.throws(() => buildConfig({ HOST: '0.0.0.0' }), /API_TOKEN/);
  assert.equal(buildConfig({ HOST: '0.0.0.0', API_TOKEN: 'x' }).server.host, '0.0.0.0');
});

test('accepts a valid timezone', () => {
  assert.equal(buildConfig({ TIMEZONE: 'Europe/London' }).timezone, 'Europe/London');
});
