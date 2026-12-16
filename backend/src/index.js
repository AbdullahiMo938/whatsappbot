// Application entry point: wires config, services and the HTTP server together.
import { loadConfig } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { WhatsAppService } from './services/whatsapp.service.js';
import { SchedulerService, loadSchedulesFile } from './services/scheduler.service.js';
import { createApp } from './app.js';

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

  const whatsapp = new WhatsAppService({ config: config.whatsapp, logger: log.child('whatsapp') });
  const scheduler = new SchedulerService({
    whatsapp,
    logger: log.child('scheduler'),
    timezone: config.timezone,
    sendDelayMs: config.scheduler.sendDelayMs,
  });

  try {
    scheduler.load(loadSchedulesFile(config.scheduler.schedulesFile));
  } catch (err) {
    log.error(`❌ ${err.message}`);
    process.exit(1);
  }

  const app = createApp({ config, whatsapp, scheduler, logger: log.child('http') });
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
    server.close();
    await whatsapp.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  whatsapp.start().catch((err) => {
    log.error('❌ WhatsApp failed to start:', err?.message || err);
    process.exit(1); // PM2 restarts the process
  });
}

main();
