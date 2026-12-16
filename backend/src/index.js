// Application entry point: wires config, services and the HTTP server together.
import { loadConfig } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { WhatsAppService, isBrowserGoneError } from './services/whatsapp.service.js';
import { SchedulerService } from './services/scheduler.service.js';
import { importLegacySchedules } from './services/legacyImport.service.js';
import { createStore } from './db/store.js';
import { createApp } from './app.js';
import { clock } from './utils/clock.js';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }

  const log = createLogger('bot', config.logLevel);
  log.info('🚀 Starting WhatsApp bot…');

  // A stray rejection (typically from a WhatsApp browser that was just closed
  // during a reconnect) must not take the whole bot down: Node exits on
  // unhandled rejections by default. Log it; the WhatsApp supervisor handles
  // the connection itself.
  process.on('unhandledRejection', (reason) => {
    if (isBrowserGoneError(reason)) {
      log.debug('Ignored error from a closed WhatsApp browser:', reason?.message || reason);
    } else {
      log.error('Unhandled error (bot keeps running):', reason?.stack || reason);
    }
  });

  let store;
  try {
    store = createStore(config.database.path, { logger: log.child('db') });
    log.info(`🗄️  Database: ${config.database.path}`);
    importLegacySchedules(store, config.scheduler.schedulesFile, log.child('db'));
  } catch (err) {
    log.error(`❌ Could not open the database: ${err.message}`);
    process.exit(1);
  }

  // Take the time from internet time servers before any schedule is armed.
  await clock.start(log.child('clock'));

  const whatsapp = new WhatsAppService({ config: config.whatsapp, logger: log.child('whatsapp') });
  const scheduler = new SchedulerService({
    whatsapp,
    logger: log.child('scheduler'),
    timezone: config.timezone,
    sendDelayMs: config.scheduler.sendDelayMs,
    history: store.history,
  });
  scheduler.load(store.schedules.list());

  // Keep the stored group list in step with WhatsApp every time we connect.
  whatsapp.on('groups', (groups) => {
    try {
      store.groups.sync(groups);
    } catch (err) {
      log.error('Could not save group list:', err.message);
    }
  });

  const app = createApp({ config, whatsapp, scheduler, store, logger: log.child('http') });
  const server = app.listen(config.server.port, config.server.host, () => {
    const { port } = server.address();
    log.info(`🌐 API listening on http://${config.server.host}:${port}/api`);
  });
  server.on('error', (err) => log.error('HTTP server error:', err.message));

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, shutting down…`);
    scheduler.stop();
    clock.stop();
    server.close();
    await whatsapp.stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  whatsapp.on('state', ({ state, detail }) => {
    log.debug(`Connection state → ${state}${detail ? ` (${detail})` : ''}`);
  });
  // start() never rejects for connection problems: they trigger automatic reconnects.
  whatsapp.start().catch((err) => log.error('Unexpected WhatsApp start error:', err?.message || err));
}

main();
