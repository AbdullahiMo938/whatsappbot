// Network time. The bot never trusts the PC's wall clock: it asks internet
// time servers (NTP) what time it is, then measures elapsed time with the
// process's monotonic timer (performance.now), which is unaffected by the PC
// clock being wrong or being changed. Re-syncs periodically and whenever the
// monotonic timer and the PC clock disagree by a lot (e.g. after sleep).
import dgram from 'node:dgram';
import { performance } from 'node:perf_hooks';

const NTP_EPOCH_OFFSET_S = 2208988800; // seconds from 1900-01-01 to 1970-01-01
export const DEFAULT_TIME_SERVERS = ['time.google.com', 'time.cloudflare.com', 'pool.ntp.org'];

/**
 * One SNTP request. Times are taken with performance.now(), so the result is
 * `theta`: network time = performance.now() + theta.
 */
export function sntpQuery(host, { timeoutMs = 3000, port = 123 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const packet = Buffer.alloc(48);
    packet[0] = 0x1b; // LI 0, version 3, mode 3 (client)
    let t0;
    const done = (err, value) => {
      clearTimeout(timer);
      socket.close();
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(() => done(new Error(`no reply from ${host}`)), timeoutMs);
    socket.on('error', (err) => done(err));
    socket.on('message', (msg) => {
      const t3 = performance.now();
      if (msg.length < 48) return done(new Error(`short reply from ${host}`));
      const ts = (off) => (msg.readUInt32BE(off) - NTP_EPOCH_OFFSET_S) * 1000 + (msg.readUInt32BE(off + 4) / 2 ** 32) * 1000;
      const t1 = ts(32); // server receive
      const t2 = ts(40); // server transmit
      if (!msg.readUInt32BE(40)) return done(new Error(`empty timestamp from ${host}`));
      done(null, { host, theta: (t1 - t0 + (t2 - t3)) / 2, delay: t3 - t0 - (t2 - t1) });
    });
    t0 = performance.now();
    socket.send(packet, port, host, (err) => err && done(err));
  });
}

export class NetworkClock {
  /**
   * @param {object} [opts]
   * @param {string[]} [opts.servers]
   * @param {number} [opts.samplesPerServer]
   * @param {number} [opts.resyncMs]     regular re-sync interval
   * @param {number} [opts.retryMs]      re-try interval while not synced
   * @param {Function} [opts.query]      injectable SNTP query for tests
   * @param {Function} [opts.monotonic]  injectable performance.now for tests
   */
  constructor({ servers = DEFAULT_TIME_SERVERS, samplesPerServer = 4, resyncMs = 15 * 60000, retryMs = 60000, query = sntpQuery, monotonic = () => performance.now() } = {}) {
    Object.assign(this, { servers, samplesPerServer, resyncMs, retryMs, query, monotonic });
    this.theta = null; // network time - monotonic time, once synced
    this.lastSync = null; // { at, server, delayMs, pcOffsetMs }
    this.lastError = null;
    this.log = null;
    this.timers = { resync: null, watch: null };
  }

  /** Current network time in ms since the epoch (PC clock only until the first sync). */
  now() {
    return this.theta === null ? Date.now() : this.monotonic() + this.theta;
  }

  date() {
    return new Date(this.now());
  }

  isSynced() {
    return this.theta !== null;
  }

  /** How far the PC clock is from network time (positive = PC is fast). */
  pcOffsetMs() {
    return this.theta === null ? null : Math.round(Date.now() - this.now());
  }

  /** Query every server a few times and keep the sample with the lowest round trip. */
  async sync() {
    let best = null;
    const errors = [];
    for (const host of this.servers) {
      for (let i = 0; i < this.samplesPerServer; i++) {
        try {
          const s = await this.query(host);
          if (!best || s.delay < best.delay) best = s;
        } catch (err) {
          errors.push(err?.message || String(err));
          break; // this server is unreachable; try the next one
        }
      }
      if (best && best.delay < 50) break; // good enough, no need to ask more servers
    }
    if (!best) {
      this.lastError = `Could not reach any time server (${errors.join('; ')})`;
      this.log?.warn(`🕒 ${this.lastError}. ${this.isSynced() ? 'Keeping the last network time.' : 'Using the PC clock until a time server answers.'}`);
      return false;
    }
    const wasSynced = this.isSynced();
    this.theta = best.theta;
    this.lastError = null;
    const pc = this.pcOffsetMs();
    this.lastSync = { at: this.date().toISOString(), server: best.host, delayMs: Math.round(best.delay), pcOffsetMs: pc };
    const pcText = Math.abs(pc) < 5 ? 'PC clock is accurate' : `PC clock is ${Math.abs(pc)} ms ${pc > 0 ? 'fast' : 'slow'} (ignored)`;
    this.log?.[wasSynced ? 'debug' : 'info'](`🕒 Network time from ${best.host} (±${Math.ceil(best.delay / 2)} ms); ${pcText}`);
    return true;
  }

  /** Sync now, then keep re-syncing in the background. */
  async start(logger) {
    this.log = logger || this.log;
    await this.sync();
    this.#scheduleResync();
    // If the monotonic timer and the PC clock drift apart suddenly, the machine
    // probably slept or the PC clock was changed: re-sync to be safe.
    let lastMono = this.monotonic();
    let lastWall = Date.now();
    this.timers.watch = setInterval(() => {
      const mono = this.monotonic();
      const wall = Date.now();
      if (Math.abs(wall - lastWall - (mono - lastMono)) > 1000) {
        this.log?.info('🕒 System time jumped (sleep or clock change); re-syncing network time');
        this.sync();
      }
      lastMono = mono;
      lastWall = wall;
    }, 30000);
    this.timers.watch.unref?.();
  }

  #scheduleResync() {
    clearTimeout(this.timers.resync);
    this.timers.resync = setTimeout(async () => {
      await this.sync();
      this.#scheduleResync();
    }, this.isSynced() ? this.resyncMs : this.retryMs);
    this.timers.resync.unref?.();
  }

  stop() {
    clearTimeout(this.timers.resync);
    clearInterval(this.timers.watch);
  }

  getStatus() {
    return {
      source: this.isSynced() ? 'network' : 'pc-clock (time servers unreachable)',
      now: this.date().toISOString(),
      pcOffsetMs: this.pcOffsetMs(),
      lastSync: this.lastSync,
      lastError: this.lastError,
    };
  }
}

/** Shared clock for the whole app (logger, scheduler, history). */
export const clock = new NetworkClock();
