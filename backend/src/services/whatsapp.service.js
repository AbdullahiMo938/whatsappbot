// WhatsApp connection wrapper. Everything that talks to whatsapp-web.js lives here,
// so the scheduler, database and HTTP layers never touch the client directly.
import { EventEmitter } from 'node:events';
import pkg from 'whatsapp-web.js';
import qrcode from 'qrcode-terminal';

const { Client, LocalAuth } = pkg;

export const ConnectionState = Object.freeze({
  STOPPED: 'stopped',
  STARTING: 'starting',
  QR_REQUIRED: 'qr_required',
  AUTHENTICATED: 'authenticated',
  READY: 'ready',
  DISCONNECTED: 'disconnected',
  AUTH_FAILURE: 'auth_failure',
});

export class WhatsAppService extends EventEmitter {
  /**
   * @param {object} opts
   * @param {object} opts.config   whatsapp section of the app config
   * @param {object} opts.logger
   * @param {Function} [opts.clientFactory] injectable for tests
   * @param {Function} [opts.onReadyTimeout] called if READY never arrives after auth
   */
  constructor({ config, logger, clientFactory, onReadyTimeout }) {
    super();
    this.config = config;
    this.log = logger;
    this.clientFactory = clientFactory || ((cfg) => WhatsAppService.createClient(cfg));
    this.onReadyTimeout = onReadyTimeout || (() => process.exit(1)); // PM2 restarts us
    this.client = null;
    this.state = ConnectionState.STOPPED;
    this.lastQr = null;
    this.readyAt = null;
    this.lastError = null;
    this.readyTimer = null;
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
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      },
    });
  }

  #setState(state, extra = {}) {
    this.state = state;
    this.emit('state', { state, ...extra });
  }

  isReady() {
    return this.state === ConnectionState.READY;
  }

  getStatus() {
    return {
      state: this.state,
      ready: this.isReady(),
      readySince: this.readyAt ? this.readyAt.toISOString() : null,
      qrAvailable: this.state === ConnectionState.QR_REQUIRED && !!this.lastQr,
      lastError: this.lastError,
    };
  }

  async start() {
    if (this.client) return;
    this.#setState(ConnectionState.STARTING);
    this.client = this.clientFactory(this.config);
    this.#bindEvents(this.client);
    this.log.info('Initialising WhatsApp client…');
    await this.client.initialize();
  }

  #bindEvents(client) {
    client.on('qr', (qr) => {
      this.lastQr = qr;
      this.#setState(ConnectionState.QR_REQUIRED);
      this.log.info('📱 Scan this QR code in WhatsApp → Linked Devices:');
      qrcode.generate(qr, { small: true });
      this.emit('qr', qr);
    });

    client.on('loading_screen', (percent, message) => {
      this.log.info(`⏳ Loading: ${percent}% - ${message}`);
    });

    client.on('authenticated', () => {
      this.lastQr = null;
      this.#setState(ConnectionState.AUTHENTICATED);
      this.log.info('🔐 Authenticated');
      this.#clearReadyTimer();
      if (this.config.readyTimeoutMs > 0) {
        this.readyTimer = setTimeout(() => {
          this.log.warn('⚠️ Ready timeout reached after authentication → restarting');
          this.onReadyTimeout();
        }, this.config.readyTimeoutMs);
        this.readyTimer.unref?.();
      }
    });

    client.on('ready', async () => {
      this.#clearReadyTimer();
      this.readyAt = new Date();
      this.lastError = null;
      this.#setState(ConnectionState.READY);
      this.log.info('✅ WhatsApp ready');
      this.emit('ready');
      try {
        await this.logGroups();
      } catch (err) {
        this.log.error('Failed to load chats:', err?.message || err);
      }
    });

    client.on('auth_failure', (msg) => {
      this.lastError = 'WhatsApp authentication failed. Re-scan the QR code.';
      this.#setState(ConnectionState.AUTH_FAILURE);
      this.log.error('❌ Auth failure:', msg);
    });

    client.on('disconnected', (reason) => {
      this.readyAt = null;
      this.lastError = `Disconnected: ${reason}`;
      this.#setState(ConnectionState.DISCONNECTED, { reason });
      this.log.warn('⚠️ Disconnected:', reason);
      this.emit('disconnected', reason);
    });
  }

  #clearReadyTimer() {
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
  }

  async getGroups() {
    this.#assertReady();
    const chats = await this.client.getChats();
    return chats.filter((c) => c.isGroup).map((g) => ({ id: g.id._serialized, name: g.name }));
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
    const chat = await this.client.getChatById(chatId);
    return chat.sendMessage(text);
  }

  #assertReady() {
    if (!this.isReady()) {
      const err = new Error('WhatsApp is not connected yet');
      err.code = 'WA_NOT_READY';
      throw err;
    }
  }

  async stop() {
    this.#clearReadyTimer();
    if (!this.client) return;
    const client = this.client;
    this.client = null;
    try {
      await client.destroy();
    } catch (err) {
      this.log.warn('Error while closing WhatsApp client:', err?.message || err);
    }
    this.#setState(ConnectionState.STOPPED);
  }
}
