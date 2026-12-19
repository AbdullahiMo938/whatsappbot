import test from 'node:test';
import assert from 'node:assert/strict';
import { createUnhandledRejectionHandler } from '../src/utils/process.js';

test('unhandled rejections are logged and restart WhatsApp at most once a minute', async () => {
  let t = 0;
  const restarts = [];
  const errors = [];
  const whatsapp = { restart: async (why) => restarts.push(why) };
  const logger = { error: (...a) => errors.push(a.join(' ')) };
  const handle = createUnhandledRejectionHandler({ whatsapp, logger, now: () => t });

  handle(new Error("Failed to add page binding with name onQRChangedEvent: window['onQRChangedEvent'] already exists!"));
  t = 5000;
  handle(new Error('second error in the same burst'));
  t = 70000;
  handle('a non-Error reason');

  assert.equal(restarts.length, 2);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /already exists/);
});
