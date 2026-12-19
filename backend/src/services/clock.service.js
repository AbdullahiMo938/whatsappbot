// Network-corrected clock. The computer's own clock can drift (or never be
// synced at all), which makes scheduled messages go out early or late. This
// service measures the difference between the local clock and internet time
// servers and exposes now() = local time + that offset. The scheduler uses it
// instead of new Date().
//
// Sources, in order:
//  1. SNTP (UDP 123) to several NTP servers; the median offset is used
//  2. if every NTP query fails (e.g. UDP blocked), the HTTP "Date" header of
//     a few well-known HTTPS sites (1 s resolution, corrected by half the RTT)
// If everything fails the previous offset is kept (0 until the first success).
import { EventEmitter } from 'node:events';
import dgram from 'node:dgram';
import https from 'node:https';

const NTP_EPOCH_OFFSET_S = 2208988800; // 1900-01-01 → 1970-01-01

export const DEFAULT_NTP_SERVERS = ['time.google.com', 'time.cloudflare.com', 'pool.ntp.org'];
export const DEFAULT_HTTP_SERVERS = ['https://www.google.com', 'https://www.cloudflare.com'];

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const readNtpTime = (buf, at) => (buf.readUInt32BE(at) - NTP_EPOCH_OFFSET_S) * 1000 + (buf.readUInt32BE(at + 4) * 1000) / 2 ** 32;

/** One SNTP query. Resolves to { offsetMs, rttMs } (offset = server − local). */
export function queryNtp(host, { timeoutMs = 3000, port = 123 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const done = (err, value) => {
      clearTimeout(timer);
      socket.close();
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(() => done(new Error(`NTP ${host} timed out`)), timeoutMs);
    const packet = Buffer.alloc(48);
    packet[0] = 0x1b; // LI 0, version 3, mode 3 (client)
    let t0;
    socket.on('error', (err) => done(err));
    socket.on('message', (msg) => {
      const t3 = Date.now();
      if (msg.length < 48) return done(new Error(`NTP ${host}: short reply`));
      const mode = msg[0] & 0x7;
      const stratum = msg[1];
      if (mode !== 4 || stratum < 1 || stratum > 15) return done(new Error(`NTP ${host}: unusable reply (stratum ${stratum})`));
      const t1 = readNtpTime(msg, 32); // server receive
      const t2 = readNtpTime(msg, 40); // server transmit
      if (!(t2 > 0)) return done(new Error(`NTP ${host}: empty timestamp`));
      done(null, { offsetMs: (t1 - t0 + (t2 - t3)) / 2, rttMs: t3 - t0 - (t2 - t1) });
    });
    t0 = Date.now();
    socket.send(packet, port, host, (err) => err && done(err));
  });
}

/** Offset from an HTTPS server's Date header (whole seconds, so ±0.5 s). */
export function queryHttpDate(url, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const req = https.request(url, { method: 'HEAD', timeout: timeoutMs }, (res) => {
      const t1 = Date.now();
      res.resume();
      const date = Date.parse(res.headers.date || '');
      if (!Number.isFinite(date)) return reject(new Error(`${url}: no Date header`));
      // The header is truncated to the second: on average the real time is 0.5 s later.
      resolve({ offsetMs: date + 500 - (t0 + t1) / 2, rttMs: t1 - t0 });
    });
    req.on('timeout', () => req.destroy(new Error(`${url} timed out`)));
    req.on('error', reject);
    req.end();
  });
}

export class NetworkClock extends EventEmitter {
  /**
   * @param {object} opts
   * @param {boolean} [opts.enabled]        false = plain local clock
   * @param {string[]} [opts.ntpServers]
   * @param {string[]} [opts.httpServers]   fallback when no NTP server answers
   * @param {number} [opts.intervalMs]      how often to re-measure (0 = only at start)
   * @param {number} [opts.timeoutMs]
   * @param {number} [opts.changeThresholdMs] emit 'change' when the offset moves by more
   * @param {object} opts.logger
   * @param {object} [opts.query]           { ntp, http } injectable for tests
   */
  constructor({
    enabled = true,
    ntpServers = DEFAULT_NTP_SERVERS,
    httpServers = DEFAULT_HTTP_SERVERS,
    intervalMs = 30 * 60000,
    timeoutMs = 3000,
    changeThresholdMs = 500,
    logger,
    query = {},
  } = {}) {
    super();
    this.enabled = enabled;
    this.ntpServers = ntpServers;
    this.httpServers = httpServers;
    this.intervalMs = intervalMs;
    this.timeoutMs = timeoutMs;
    this.changeThresholdMs = changeThresholdMs;
    this.log = logger;
    this.queryNtp = query.ntp || queryNtp;
    this.queryHttp = query.http || queryHttpDate;
    this.offsetMs = 0;
    this.synced = false;
    this.source = null;
    this.lastSyncAt = null;
    this.lastError = null;
    this.timer = null;
    this.inFlight = null;
  }

  /** Corrected current time. */
  now() {
    return new Date(Date.now() + this.offsetMs);
  }

  /** Measure once, then keep re-measuring in the background. */
  async start() {
    if (!this.enabled) {
      this.log.info('🕒 Time sync disabled: using the computer clock');
      return;
    }
    await this.sync();
    if (this.intervalMs > 0) {
      this.timer = setInterval(() => this.sync().catch(() => {}), this.intervalMs);
      this.timer.unref?.();
    }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  sync() {
    if (!this.inFlight) this.inFlight = this.#sync().finally(() => (this.inFlight = null));
    return this.inFlight;
  }

  async #measure(hosts, fn) {
    const results = await Promise.allSettled(hosts.map((h) => fn(h, { timeoutMs: this.timeoutMs })));
    return results.filter((r) => r.status === 'fulfilled' && Number.isFinite(r.value.offsetMs)).map((r) => r.value.offsetMs);
  }

  async #sync() {
    let source = 'ntp';
    let offsets = await this.#measure(this.ntpServers, this.queryNtp);
    if (!offsets.length && this.httpServers.length) {
      source = 'http';
      offsets = await this.#measure(this.httpServers, this.queryHttp);
    }
    if (!offsets.length) {
      this.lastError = 'No time server answered; using the last known correction.';
      this.log.warn(`🕒 Time sync failed (no NTP or HTTP server answered); keeping offset ${(this.offsetMs / 1000).toFixed(1)}s`);
      return false;
    }
    const previous = this.offsetMs;
    this.offsetMs = Math.round(median(offsets));
    this.synced = true;
    this.source = source;
    this.lastSyncAt = this.now().toISOString();
    this.lastError = null;
    const secs = Math.abs(this.offsetMs / 1000).toFixed(1);
    const msg = this.offsetMs > 0 ? `computer clock is ${secs}s slow` : this.offsetMs < 0 ? `computer clock is ${secs}s fast` : 'computer clock is exact';
    const level = Math.abs(this.offsetMs) >= 2000 ? 'warn' : 'info';
    this.log[level](`🕒 Time synced via ${source.toUpperCase()} (${offsets.length} server(s)): ${msg}; schedules use the corrected time`);
    if (Math.abs(this.offsetMs - previous) > this.changeThresholdMs) this.emit('change', { offsetMs: this.offsetMs, previous });
    return true;
  }

  getStatus() {
    return {
      enabled: this.enabled,
      synced: this.synced,
      source: this.source,
      offsetMs: this.offsetMs,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
    };
  }
}
