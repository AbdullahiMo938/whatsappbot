// Usage: npm run schedules:import
// Copies schedules from config/schedules.json (or SCHEDULES_FILE) into the
// database, adding new ones and updating ones with the same id. Schedules that
// exist only in the database are left alone. Restart the bot afterwards.
import { loadConfig } from '../src/config/index.js';
import { createStore } from '../src/db/store.js';
import { importLegacySchedules } from '../src/services/legacyImport.service.js';
import { createLogger } from '../src/utils/logger.js';

const config = loadConfig();
const log = createLogger('import', config.logLevel);
try {
  const store = createStore(config.database.path, { logger: log });
  const { imported, updated } = importLegacySchedules(store, config.scheduler.schedulesFile, log, { force: true, tz: config.timezone });
  store.close();
  log.info(`Done: ${imported} added, ${updated} updated. Restart the bot to apply the changes.`);
} catch (err) {
  log.error(`❌ ${err.message}`);
  process.exit(1);
}
