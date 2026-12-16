import { EventEmitter } from 'node:events';
import { createLogger } from '../src/utils/logger.js';

export const silentLogger = createLogger('test', 'silent');

/** Stand-in for whatsapp-web.js Client: records calls, lets tests fire events. */
export class FakeClient extends EventEmitter {
  constructor({ initError = null, waState = 'CONNECTED', hangDestroy = false } = {}) {
    super();
    this.sent = [];
    this.initialized = false;
    this.destroyed = false;
    this.loggedOut = false;
    this.failFor = new Set();
    this.initError = initError;
    this.waState = waState;
    this.hangDestroy = hangDestroy;
    this.info = { pushname: 'Test User', wid: { user: '447700900000' }, platform: 'android' };
  }
  async initialize() {
    if (this.initError) throw this.initError;
    this.initialized = true;
  }
  async destroy() {
    if (this.hangDestroy) return new Promise(() => {});
    this.destroyed = true;
  }
  async logout() { this.loggedOut = true; }
  async getState() {
    if (this.waState instanceof Error) throw this.waState;
    return this.waState;
  }
  async getChats() {
    return [
      { isGroup: true, name: 'Group A', id: { _serialized: 'a@g.us' } },
      { isGroup: false, name: 'Alice', id: { _serialized: 'alice@c.us' } },
    ];
  }
  async getChatById(id) {
    return {
      sendMessage: async (text) => {
        if (this.failFor.has(id)) throw new Error('boom');
        this.sent.push({ id, text });
      },
    };
  }
}

export function fakeWhatsApp({ ready = true } = {}) {
  const sent = [];
  return {
    sent,
    ready,
    isReady() { return this.ready; },
    async sendMessage(id, text) { sent.push({ id, text }); },
    getStatus() { return { state: this.ready ? 'ready' : 'stopped', ready: this.ready }; },
  };
}
