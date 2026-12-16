import { EventEmitter } from 'node:events';
import { createLogger } from '../src/utils/logger.js';

export const silentLogger = createLogger('test', 'silent');

/** Stand-in for whatsapp-web.js Client: records calls, lets tests fire events. */
export class FakeClient extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.initialized = false;
    this.destroyed = false;
    this.failFor = new Set();
  }
  async initialize() { this.initialized = true; }
  async destroy() { this.destroyed = true; }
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
