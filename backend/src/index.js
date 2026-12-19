// Application entry point: wires config, services and the HTTP server together.
import path from 'node:path';
import { loadConfig, PROJECT_ROOT } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { WhatsAppService } from './services/whatsapp.service.js';
import { SchedulerService } from './services/scheduler.service.js';
import { NetworkClock } from './services/clock.service.js';
import { importLegacySchedules } from './services/legacyImport.service.js';
import { createStore } from './db/store.js';
import { GroupsService } from './services/groups.service.js';
import { SchedulesService } from './services/schedules.service.js';
import { MessagesService } from './services/messages.service.js';
import { createApp } from './app.js';
import { createUnhandledRejectionHandler } from './utils/process.js';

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

  let store;
  try {
    store = createStore(config.database.path, { logger: log.child('db') });
    log.info(`🗄️  Database: ${config.database.path}`);
    importLegacySchedules(store, config.scheduler.schedulesFile, log.child('db'), { tz: config.timezone });
  } catch (err) {
    log.error(`❌ Could not open the database: ${err.message}`);
    process.exit(1);
  }

  // Time servers, not the computer clock, decide when schedules fire.
  const clock = new NetworkClock({ ...config.time, logger: log.child('clock') });
  await clock.start();
  const now = () => clock.now();

  const whatsapp = new WhatsAppService({ config: config.whatsapp, logger: log.child('whatsapp') });
  const messages = new MessagesService({
    store,
    logger: log.child('messages'),
    timezone: config.timezone,
    locale: config.messages.locale,
  });

  const scheduler = new SchedulerService({
    whatsapp,
    logger: log.child('scheduler'),
    timezone: config.timezone,
    sendDelayMs: config.scheduler.sendDelayMs,
    graceMs: config.scheduler.graceMs,
    history: store.history,
    now,
    render: (schedule, groupId, at) => messages.resolve(schedule, groupId, at),
    hooks: {
      onRun: (id, at) => store.schedules.markRun(id, at),
      onFinished: (id) => store.schedules.markCompleted(id),
    },
  });
  scheduler.load(store.schedules.list());
  clock.on('change', () => scheduler.rearmAll());

  // Delivery receipts (✓ sent, ✓✓ delivered, read) update message history.
  whatsapp.on('message_ack', ({ id, ack }) => {
    try {
      store.history.updateAck(id, ack);
    } catch (err) {
      log.warn('Could not record delivery status:', err?.message || err);
    }
  });

  const groups = new GroupsService({
    whatsapp,
    store,
    logger: log.child('groups'),
    refreshIntervalMs: config.groups.refreshIntervalMs,
  });
  groups.start();

  const schedules = new SchedulesService({
    store,
    scheduler,
    groups,
    messages,
    logger: log.child('schedules'),
    timezone: config.timezone,
    minIntervalMs: config.scheduler.minIntervalMs,
    now,
  });

  const app = createApp({
    config, whatsapp, scheduler, store, groups, schedules, messages, clock,
    logger: log.child('http'),
    dashboardDir: path.join(PROJECT_ROOT, 'frontend', 'dist'),
  });
  const server = app.listen(config.server.port, config.server.host, () => {
    const { port } = server.address();
    log.info(`🌐 Dashboard: http://${config.server.host === '0.0.0.0' ? '127.0.0.1' : config.server.host}:${port}  (API at /api)`);
  });
  server.on('error', (err) => log.error('HTTP server error:', err.message));

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, shutting down…`);
    scheduler.stop();
    clock.stop();
    groups.stop();
    server.close();
    await whatsapp.stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // A stray library error must not stop the bot (see utils/process.js).
  process.on('unhandledRejection', createUnhandledRejectionHandler({ whatsapp, logger: log.child('process') }));

  whatsapp.on('state', ({ state, detail }) => {
    log.debug(`Connection state → ${state}${detail ? ` (${detail})` : ''}`);
  });
  // start() never rejects for connection problems: they trigger automatic reconnects.
  whatsapp.start().catch((err) => log.error('Unexpected WhatsApp start error:', err?.message || err));
}

main();
