// WhatsApp connection manager. Everything that talks to whatsapp-web.js lives
// here, so the scheduler, database and HTTP layers never touch the client.
//
// Responsibilities:
//  - QR authentication (terminal + API) and persistent sessions (LocalAuth)
//  - supervised lifecycle: every failure path ends in a scheduled, backed-off
//    restart of the client rather than a crashed or silently dead process
//  - periodic health checks while connected
//  - a status snapshot and recent event log for the API/dashboard
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import pkg from 'whatsapp-web.js';
import qrcodeTerminal from 'qrcode-terminal';
import QRCode from 'qrcode';

const { Client, LocalAuth } = pkg;

export const ConnectionState = Object.freeze({
  STOPPED: 'stopped',
  STARTING: 'starting',
  QR_REQUIRED: 'qr_required',
  AUTHENTICATED: 'authenticated',
  READY: 'ready',
  DISCONNECTED: 'disconnected',
  RECONNECTING: 'reconnecting',
  LOGGED_OUT: 'logged_out',
  AUTH_FAILURE: 'auth_failure',
});

const DEFAULTS = {
  readyTimeoutMs: 240000,
  reconnectBaseMs: 5000,
  reconnectMaxMs: 300000,
  maxReconnectAttempts: 0, // 0 = keep trying forever
  healthCheckIntervalMs: 60000,
  healthCheckTimeoutMs: 20000,
  healthCheckFailures: 3,
  destroyTimeoutMs: 15000,
  terminalQr: true,
};

const MAX_EVENTS = 50;

/** Translate low-level errors into something a dashboard user can act on. */
export function friendlyError(err) {
  const msg = String(err?.message || err || '');
  if (/ERR_(TUNNEL_CONNECTION_FAILED|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|CONNECTION_(REFUSED|RESET|TIMED_OUT)|PROXY)/i.test(msg))
    return 'Cannot reach WhatsApp Web. Check the internet connection.';
  if (/Failed to launch|Could not find (Chrome|browser|expected browser)|executable/i.test(msg))
    return 'Could not start the Chromium browser used by WhatsApp Web. Check PUPPETEER_EXECUTABLE_PATH or reinstall dependencies.';
  if (/(already|currently) (running|in use)|SingletonLock|ProcessSingleton/i.test(msg))
    return 'The WhatsApp session is in use by another running copy of the bot. Stop it and try again.';
  if (/timed? ?out/i.test(msg)) return 'WhatsApp Web took too long to respond.';
  return 'Unexpected WhatsApp error. Check the server logs for details.';
}

/**
 * True for errors puppeteer raises when code keeps using a browser page that
 * has already been closed or navigated away. whatsapp-web.js runs some page
 * listeners without error handling, so these can surface as unhandled
 * rejections after a client is torn down; they are harmless once it is gone.
 */
export function isBrowserGoneError(err) {
  const msg = String(err?.message || err || '');
  return /detached Frame|Target closed|Session closed|Execution context was destroyed|Navigating frame was detached|Connection closed|Protocol error.*(closed|detached|not found)/i.test(msg);
}

const withTimeout = (promise, ms, label) => {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
};

export class WhatsAppService extends EventEmitter {
  /**
   * @param {object} opts
   * @param {object} opts.config     whatsapp section of the app config
   * @param {object} opts.logger
   * @param {Function} [opts.clientFactory] injectable for tests
   * @param {Function} [opts.onGiveUp] called when maxReconnectAttempts is exhausted
   */
  constructor({ config, logger, clientFactory, onGiveUp }) {
    super();
    this.config = { ...DEFAULTS, ...config };
    this.log = logger;
    this.clientFactory = clientFactory || ((cfg) => WhatsAppService.createClient(cfg));
    this.onGiveUp = onGiveUp || (() => process.exit(1)); // let PM2 start a fresh process

    this.client = null;
    this.state = ConnectionState.STOPPED;
    this.stopped = true;
    this.lastQr = null;
    this.qrGeneratedAt = null;
    this.qrCount = 0;
    this.readyAt = null;
    this.account = null;
    this.lastError = null;
    this.lastDisconnect = null;
    this.reconnectAttempts = 0;
    this.nextReconnectAt = null;
    this.health = { lastCheckAt: null, lastState: null, consecutiveFailures: 0 };
    this.events = [];

    this.timers = { ready: null, reconnect: null, health: null };
    this.busy = Promise.resolve(); // serialises launch/teardown
  }

  static createClient(cfg) {
    return new Client({
      authStrategy: new LocalAuth({ dataPath: cfg.authPath }),
      ...(cfg.webVersionUrl && {
        webVersionCache: { type: 'remote', remotePath: cfg.webVersionUrl },
      }),
      puppeteer: {
        headless: cfg.headless,
        executablePath: cfg.executablePath,
        ...(cfg.protocolTimeoutMs && { protocolTimeout: cfg.protocolTimeoutMs }),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      },
    });
  }

  // ---------------------------------------------------------------- state

  #setState(state, detail) {
    const changed = this.state !== state;
    this.state = state;
    const event = { at: new Date().toISOString(), state, ...(detail && { detail }) };
    this.events.push(event);
    if (this.events.length > MAX_EVENTS) this.events.shift();
    if (changed || detail) this.emit('state', event);
  }

  isReady() {
    return this.state === ConnectionState.READY;
  }

  getStatus() {
    return {
      state: this.state,
      ready: this.isReady(),
      readySince: this.readyAt ? this.readyAt.toISOString() : null,
      account: this.account,
      qrAvailable: this.state === ConnectionState.QR_REQUIRED && !!this.lastQr,
      lastError: this.lastError,
      lastDisconnect: this.lastDisconnect,
      reconnect: {
        attempts: this.reconnectAttempts,
        nextAttemptAt: this.nextReconnectAt ? this.nextReconnectAt.toISOString() : null,
      },
      health: { ...this.health },
    };
  }

  getEvents() {
    return [...this.events].reverse();
  }

  /** Current QR code as raw text + PNG data URL, or null when none is needed. */
  async getQr() {
    if (this.state !== ConnectionState.QR_REQUIRED || !this.lastQr) return null;
    return {
      qr: this.lastQr,
      dataUrl: await QRCode.toDataURL(this.lastQr, { margin: 1, width: 300 }),
      generatedAt: this.qrGeneratedAt.toISOString(),
    };
  }

  // ------------------------------------------------------------ lifecycle

  async start() {
    if (!this.stopped) return;
    this.stopped = false;
    await this.#serial(() => this.#launch());
  }

  /** Manual restart (API). Keeps the saved session. */
  async restart(reason = 'manual restart') {
    if (this.stopped) return this.start();
    this.log.info(`🔄 Restarting WhatsApp client (${reason})`);
    this.reconnectAttempts = 0;
    this.#clearTimer('reconnect');
    this.nextReconnectAt = null;
    await this.#serial(async () => {
      await this.#teardown();
      await this.#launch();
    });
  }

  /** Unlink this device and show a fresh QR code. */
  async logout() {
    this.log.warn('🚪 Logging out of WhatsApp: a new QR scan will be required');
    this.#clearTimer('reconnect');
    this.nextReconnectAt = null;
    await this.#serial(async () => {
      const client = this.client;
      if (client && this.isReady()) {
        try {
          await withTimeout(client.logout(), this.config.destroyTimeoutMs, 'logout');
        } catch (err) {
          this.log.warn('Logout request failed, clearing the local session instead:', err?.message || err);
        }
      }
      await this.#teardown();
      await this.#clearSession();
      this.account = null;
      this.reconnectAttempts = 0;
      this.#setState(ConnectionState.LOGGED_OUT, 'Logged out by user');
      if (!this.stopped) await this.#launch();
    });
  }

  async stop() {
    this.stopped = true;
    for (const name of Object.keys(this.timers)) this.#clearTimer(name);
    this.nextReconnectAt = null;
    await this.#serial(() => this.#teardown());
    this.#setState(ConnectionState.STOPPED);
  }

  /** Run lifecycle operations one at a time so they never interleave. */
  #serial(fn) {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => {});
    return run;
  }

  async #launch() {
    if (this.stopped) return;
    this.lastQr = null;
    this.#setState(ConnectionState.STARTING);
    const client = this.clientFactory(this.config);
    this.client = client;
    this.#bindEvents(client);
    this.log.info('Initialising WhatsApp client…');
    try {
      await client.initialize();
    } catch (err) {
      if (client !== this.client) return; // superseded by a restart/stop
      this.lastError = friendlyError(err);
      this.log.error('❌ WhatsApp failed to start:', err?.message || err);
      this.#scheduleReconnect('start failed');
    }
  }

  async #teardown() {
    this.#clearTimer('ready');
    this.#stopHealthChecks();
    const client = this.client;
    this.client = null;
    this.readyAt = null;
    if (!client) return;
    client.removeAllListeners?.();
    // whatsapp-web.js re-injects its scripts on every page navigation (e.g.
    // right after a phone logout). Detach those page listeners first so they
    // cannot run against a browser we are about to close.
    try {
      client.pupPage?.removeAllListeners?.();
    } catch {
      /* page already gone */
    }
    try {
      await withTimeout(client.destroy(), this.config.destroyTimeoutMs, 'closing WhatsApp');
    } catch (err) {
      this.log.warn('Could not close WhatsApp cleanly, killing the browser:', err?.message || err);
      try {
        client.pupBrowser?.process?.()?.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }
  }

  async #clearSession() {
    const dir = path.join(this.config.authPath || '.wwebjs_auth', 'session');
    try {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
      this.log.info('🧹 Cleared saved WhatsApp session');
    } catch (err) {
      this.log.error('Could not delete the saved session folder:', err?.message || err);
    }
  }

  /**
   * @param {string} reason
   * @param {object} [opts]
   * @param {boolean} [opts.clearSession] delete the saved login before relaunching
   * @param {number} [opts.delayMs] fixed delay instead of exponential backoff
   * @param {string} [opts.state] state to report while waiting (default RECONNECTING);
   *   LOGGED_OUT / AUTH_FAILURE are kept so users see why a new scan is coming
   */
  #scheduleReconnect(reason, { clearSession = false, delayMs, state } = {}) {
    if (this.stopped || this.timers.reconnect) return;
    this.#stopHealthChecks();
    this.#clearTimer('ready');
    this.reconnectAttempts++;

    const max = this.config.maxReconnectAttempts;
    if (max > 0 && this.reconnectAttempts > max) {
      this.log.error(`❌ Gave up after ${max} reconnect attempts (${reason}); exiting so the process manager can restart`);
      this.onGiveUp();
      return;
    }

    const { reconnectBaseMs, reconnectMaxMs } = this.config;
    const backoff = Math.min(reconnectBaseMs * 2 ** (this.reconnectAttempts - 1), reconnectMaxMs);
    const delay = delayMs ?? Math.round(backoff * (0.8 + Math.random() * 0.4)); // ±20% jitter
    this.nextReconnectAt = new Date(Date.now() + delay);
    this.#setState(state || ConnectionState.RECONNECTING, `${reason}; attempt ${this.reconnectAttempts} in ${Math.round(delay / 1000)}s`);
    this.log.warn(`🔁 Reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.reconnectAttempts}, reason: ${reason})`);

    this.timers.reconnect = setTimeout(() => {
      this.timers.reconnect = null;
      this.nextReconnectAt = null;
      this.#serial(async () => {
        await this.#teardown();
        if (clearSession) await this.#clearSession();
        await this.#launch();
      });
    }, delay);
    this.timers.reconnect.unref?.();
  }

  #clearTimer(name) {
    if (!this.timers[name]) return;
    clearTimeout(this.timers[name]);
    clearInterval(this.timers[name]);
    this.timers[name] = null;
  }

  // --------------------------------------------------------------- events

  #bindEvents(client) {
    // Ignore events from a client we have already replaced.
    const on = (event, handler) => client.on(event, (...args) => client === this.client && handler(...args));

    on('qr', (qr) => {
      this.lastQr = qr;
      this.qrGeneratedAt = new Date();
      this.qrCount++;
      this.#setState(ConnectionState.QR_REQUIRED);
      this.log.info('📱 Scan the QR code in WhatsApp → Settings → Linked Devices (also available at /api/whatsapp/qr)');
      if (this.config.terminalQr) qrcodeTerminal.generate(qr, { small: true });
      this.emit('qr', qr);
    });

    on('loading_screen', (percent, message) => {
      this.log.info(`⏳ Loading: ${percent}% - ${message}`);
    });

    on('authenticated', () => {
      this.lastQr = null;
      this.#setState(ConnectionState.AUTHENTICATED);
      this.log.info('🔐 Authenticated');
      this.#clearTimer('ready');
      if (this.config.readyTimeoutMs > 0) {
        this.timers.ready = setTimeout(() => {
          this.timers.ready = null;
          this.lastError = 'WhatsApp authenticated but never finished loading.';
          this.log.warn('⚠️ Ready timeout reached after authentication');
          this.#scheduleReconnect('ready timeout');
        }, this.config.readyTimeoutMs);
        this.timers.ready.unref?.();
      }
    });

    on('ready', async () => {
      this.#clearTimer('ready');
      this.readyAt = new Date();
      this.lastError = null;
      this.reconnectAttempts = 0;
      this.qrCount = 0;
      this.account = WhatsAppService.#readAccount(client);
      this.#setState(ConnectionState.READY);
      this.log.info(`✅ WhatsApp ready${this.account?.name ? ` as ${this.account.name}` : ''}`);
      this.#startHealthChecks();
      this.emit('ready');
      try {
        await this.logGroups();
      } catch (err) {
        this.log.error('Failed to load chats:', err?.stack || err?.message || err);
      }
    });

    on('change_state', (waState) => {
      this.log.debug(`WhatsApp state changed: ${waState}`);
    });

    on('auth_failure', (msg) => {
      // The saved session can no longer be restored: discard it and ask for a new QR scan.
      this.lastError = 'The saved WhatsApp login is no longer valid. Scan the QR code again.';
      this.#setState(ConnectionState.AUTH_FAILURE, String(msg || ''));
      this.log.error('❌ Auth failure:', msg);
      this.#scheduleReconnect('authentication failed', { clearSession: true, delayMs: 1000, state: ConnectionState.AUTH_FAILURE });
    });

    on('disconnected', (reason) => {
      this.readyAt = null;
      this.lastDisconnect = { at: new Date().toISOString(), reason: String(reason) };
      this.emit('disconnected', reason);
      if (reason === 'LOGOUT') {
        this.account = null;
        this.lastError = 'This device was unlinked from WhatsApp. Scan the QR code again.';
        this.#setState(ConnectionState.LOGGED_OUT, 'Unlinked from phone');
        this.log.warn('⚠️ Logged out from the phone; a new QR code will be shown');
        this.reconnectAttempts = 0;
        this.#scheduleReconnect('logged out', { clearSession: true, delayMs: 2000, state: ConnectionState.LOGGED_OUT });
        return;
      }
      this.lastError = `Connection lost (${reason}).`;
      this.#setState(ConnectionState.DISCONNECTED, String(reason));
      this.log.warn('⚠️ Disconnected:', reason);
      this.#scheduleReconnect(`disconnected: ${reason}`);
    });
  }

  static #readAccount(client) {
    const info = client.info;
    if (!info) return null;
    return { name: info.pushname || null, phone: info.wid?.user || null, platform: info.platform || null };
  }

  // --------------------------------------------------------------- health

  #startHealthChecks() {
    this.#stopHealthChecks();
    this.health.consecutiveFailures = 0;
    if (!(this.config.healthCheckIntervalMs > 0)) return;
    this.timers.health = setInterval(() => this.checkHealth(), this.config.healthCheckIntervalMs);
    this.timers.health.unref?.();
  }

  #stopHealthChecks() {
    this.#clearTimer('health');
  }

  /** Ask WhatsApp Web for its socket state; reconnect after repeated failures. */
  async checkHealth() {
    const client = this.client;
    if (!client || !this.isReady()) return null;
    let waState;
    try {
      waState = await withTimeout(client.getState(), this.config.healthCheckTimeoutMs, 'health check');
    } catch (err) {
      waState = `ERROR: ${err?.message || err}`;
    }
    if (client !== this.client) return null; // replaced meanwhile
    this.health.lastCheckAt = new Date().toISOString();
    this.health.lastState = waState ?? null;
    if (waState === 'CONNECTED') {
      this.health.consecutiveFailures = 0;
      return true;
    }
    this.health.consecutiveFailures++;
    this.log.warn(`🩺 Health check failed (${waState}); ${this.health.consecutiveFailures}/${this.config.healthCheckFailures}`);
    if (this.health.consecutiveFailures >= this.config.healthCheckFailures) {
      this.lastError = 'WhatsApp stopped responding.';
      this.#setState(ConnectionState.DISCONNECTED, `health check: ${waState}`);
      this.#scheduleReconnect('health check failed');
    }
    return false;
  }

  // ------------------------------------------------------------ messaging

  async getGroups() {
    this.#assertReady();
    const client = this.client;
    try {
      const chats = await client.getChats();
      return chats.filter((c) => c.isGroup).map((g) => ({ id: g.id._serialized, name: g.name }));
    } catch (err) {
      // getChats() builds a full model per chat, including its last message.
      // Some WhatsApp Web builds reject that last-message lookup
      // ("IDBObjectStore ... No key or key range specified"), which fails the
      // whole list. Read just the group ids and names straight from the page.
      if (!client.pupPage) throw err;
      this.log.warn('Full chat list unavailable, reading group names only:', err?.message?.split('\n')[0] || err);
      return client.pupPage.evaluate(() =>
        window
          .require('WAWebCollections')
          .Chat.getModelsArray()
          .filter((c) => c.groupMetadata || c.id?.server === 'g.us')
          .map((c) => ({ id: c.id._serialized, name: c.formattedTitle || c.name || c.groupMetadata?.subject || null })),
      );
    }
  }

  /** Preserves the original behaviour of printing every group name + ID on startup. */
  async logGroups() {
    const groups = await this.getGroups();
    this.log.info(`👥 Total groups: ${groups.length}`);
    for (const g of groups) this.log.info(`   ${g.name}  →  ${g.id}`);
    this.emit('groups', groups);
    return groups;
  }

  async sendMessage(chatId, text) {
    this.#assertReady();
    // client.sendMessage looks the chat up without building a full chat model,
    // avoiding the last-message lookup that some WhatsApp Web builds reject
    // (getChatById(...).sendMessage goes through it and fails).
    return this.client.sendMessage(chatId, text);
  }

  #assertReady() {
    if (!this.isReady()) {
      const err = new Error('WhatsApp is not connected yet');
      err.code = 'WA_NOT_READY';
      throw err;
    }
  }
}
