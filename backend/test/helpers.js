import { EventEmitter } from 'node:events';
import { createLogger } from '../src/utils/logger.js';

export const silentLogger = createLogger('test', 'silent');

/** Stand-in for whatsapp-web.js Client: records calls, lets tests fire events. */
export class FakeClient extends EventEmitter {
  constructor({ initError = null, waState = 'CONNECTED', hangDestroy = false, chatsError = null } = {}) {
    super();
    this.sent = [];
    this.initialized = false;
    this.destroyed = false;
    this.loggedOut = false;
    this.failFor = new Set();
    this.initError = initError;
    this.waState = waState;
    this.hangDestroy = hangDestroy;
    this.chatsError = chatsError;
    // Stands in for the puppeteer page; evaluate() answers the group-only fallback query.
    this.pupPage = Object.assign(new EventEmitter(), {
      evaluate: async () => [{ id: 'a@g.us', name: 'Group A' }],
    });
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
    if (this.chatsError) throw this.chatsError;
    return [
      { isGroup: true, name: 'Group A', id: { _serialized: 'a@g.us' } },
      { isGroup: false, name: 'Alice', id: { _serialized: 'alice@c.us' } },
    ];
  }
  async sendMessage(id, text) {
    if (this.failFor.has(id)) throw new Error('boom');
    this.sent.push({ id, text });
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
