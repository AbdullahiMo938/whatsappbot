// Central configuration. Every value can be overridden in `.env` or the environment;
// nothing else in the codebase should read process.env directly.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'];

function loadDotEnv(file) {
  if (fs.existsSync(file) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(file);
  }
}

const bool = (v, fallback) =>
  v === undefined || v === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());

const list = (v, fallback) =>
  v === undefined ? fallback : String(v).split(',').map((x) => x.trim()).filter(Boolean);

const resolvePath = (p) => (path.isAbsolute(p) ? p : path.join(PROJECT_ROOT, p));

/**
 * Build and validate configuration from an env object.
 * Throws an Error listing every problem so misconfiguration is caught at startup.
 */
export function buildConfig(env = process.env) {
  const errors = [];

  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) errors.push(`PORT must be 0-65535 (got "${env.PORT}")`);

  const readyTimeoutMs = Number(env.WA_READY_TIMEOUT_MS ?? 240000);
  if (!Number.isFinite(readyTimeoutMs) || readyTimeoutMs < 0) errors.push('WA_READY_TIMEOUT_MS must be a non-negative number');

  const num = (name, fallback, min = 0) => {
    const v = Number(env[name] ?? fallback);
    if (!Number.isFinite(v) || v < min) errors.push(`${name} must be a number ≥ ${min} (got "${env[name]}")`);
    return v;
  };
  const reconnectBaseMs = num('WA_RECONNECT_BASE_MS', 5000, 100);
  const reconnectMaxMs = num('WA_RECONNECT_MAX_MS', 300000, 100);
  const maxReconnectAttempts = num('WA_MAX_RECONNECT_ATTEMPTS', 0);
  const healthCheckIntervalMs = num('WA_HEALTH_CHECK_INTERVAL_MS', 60000);
  const healthCheckTimeoutMs = num('WA_HEALTH_CHECK_TIMEOUT_MS', 20000, 1000);
  // How long WhatsApp Web may take to load, and the browser to answer one call. Raise on slow servers.
  const authTimeoutMs = num('WA_AUTH_TIMEOUT_MS', 30000, 1000);
  const protocolTimeoutMs = num('WA_PROTOCOL_TIMEOUT_MS', 180000, 1000);
  const groupRefreshMinutes = num('GROUP_REFRESH_INTERVAL_MINUTES', 30);
  const minIntervalMinutes = num('SCHEDULE_MIN_INTERVAL_MINUTES', 5);
  const missedGraceMinutes = num('MISSED_RUN_GRACE_MINUTES', 15);
  const timeSyncIntervalMinutes = num('TIME_SYNC_INTERVAL_MINUTES', 30);
  if (reconnectMaxMs < reconnectBaseMs) errors.push('WA_RECONNECT_MAX_MS must be ≥ WA_RECONNECT_BASE_MS');

  const sendDelayMs = Number(env.SEND_DELAY_MS ?? 1500);
  if (!Number.isFinite(sendDelayMs) || sendDelayMs < 0) errors.push('SEND_DELAY_MS must be a non-negative number');

  const locale = env.MESSAGE_LOCALE || 'en-GB';
  try {
    new Intl.DateTimeFormat(locale);
  } catch {
    errors.push(`MESSAGE_LOCALE "${locale}" is not a valid locale (e.g. en-GB, en-US, fr-FR)`);
  }

  const logLevel = (env.LOG_LEVEL || 'info').toLowerCase();
  if (!LOG_LEVELS.includes(logLevel)) errors.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}`);

  const timezone = env.TIMEZONE || undefined;
  if (timezone) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
    } catch {
      errors.push(`TIMEZONE "${timezone}" is not a valid IANA timezone (e.g. Europe/London)`);
    }
  }

  const host = env.HOST || '127.0.0.1';
  const apiToken = env.API_TOKEN || '';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !apiToken) {
    errors.push(`HOST is "${host}" (reachable from the network) but API_TOKEN is not set`);
  }

  if (errors.length) {
    throw new Error(`Invalid configuration:\n  - ${errors.join('\n  - ')}`);
  }

  return Object.freeze({
    env: env.NODE_ENV || 'production',
    logLevel,
    timezone,
    server: Object.freeze({ host, port, apiToken }),
    whatsapp: Object.freeze({
      authPath: resolvePath(env.WA_AUTH_PATH || '.wwebjs_auth'),
      webVersionUrl:
        env.WA_WEB_VERSION_URL ??
        'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1060007591-alpha.html',
      headless: bool(env.WA_HEADLESS, true),
      readyTimeoutMs,
      reconnectBaseMs,
      reconnectMaxMs,
      maxReconnectAttempts,
      healthCheckIntervalMs,
      healthCheckTimeoutMs,
      authTimeoutMs,
      protocolTimeoutMs,
      // Delete Chrome's profile lock files before launching. Only safe where a single
      // bot uses the login folder (e.g. inside Docker, where a replaced container leaves them behind).
      clearBrowserLocks: bool(env.WA_CLEAR_BROWSER_LOCKS, false),
      terminalQr: bool(env.WA_TERMINAL_QR, true),
      executablePath: env.PUPPETEER_EXECUTABLE_PATH || undefined,
    }),
    time: Object.freeze({
      enabled: bool(env.TIME_SYNC, true),
      ntpServers: list(env.TIME_SERVERS, ['time.google.com', 'time.cloudflare.com', 'pool.ntp.org']),
      httpServers: list(env.TIME_HTTP_SERVERS, ['https://www.google.com', 'https://www.cloudflare.com']),
      intervalMs: timeSyncIntervalMinutes * 60000,
    }),
    groups: Object.freeze({ refreshIntervalMs: groupRefreshMinutes * 60 * 1000 }),
    messages: Object.freeze({ locale }),
    database: Object.freeze({
      path: env.DATABASE_PATH === ':memory:' ? ':memory:' : resolvePath(env.DATABASE_PATH || 'data/bot.db'),
    }),
    scheduler: Object.freeze({
      schedulesFile: resolvePath(env.SCHEDULES_FILE || 'config/schedules.json'),
      sendDelayMs,
      minIntervalMs: minIntervalMinutes * 60000,
      graceMs: missedGraceMinutes * 60000,
    }),
  });
}

export function loadConfig() {
  loadDotEnv(path.join(PROJECT_ROOT, '.env'));
  return buildConfig(process.env);
}
