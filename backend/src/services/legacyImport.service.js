// One-time import of schedules from config/schedules.json into SQLite, so
// existing setups keep their schedules after upgrading. Runs once: afterwards
// the database is the only source of truth and the file is ignored.
import fs from 'node:fs';
import { loadSchedulesFile } from './scheduler.service.js';

export const IMPORT_MARKER = 'legacy.schedulesImported';

/**
 * @param {object} [opts]
 * @param {boolean} [opts.force] import even if already done, updating schedules
 *   whose id already exists (used by `npm run schedules:import`).
 */
export function importLegacySchedules(store, file, logger, { force = false } = {}) {
  if (!force && store.settings.get(IMPORT_MARKER)) return { imported: 0, updated: 0, skipped: true };
  if (!fs.existsSync(file)) {
    store.settings.set(IMPORT_MARKER, { at: new Date().toISOString(), file, count: 0 });
    return { imported: 0, updated: 0, skipped: false };
  }

  const list = loadSchedulesFile(file); // throws with friendly messages if invalid
  let imported = 0;
  let updated = 0;
  store.db.transaction(() => {
    for (const s of list) {
      if (!store.schedules.get(s.id)) {
        store.schedules.create(s);
        imported++;
      } else if (force) {
        store.schedules.update(s);
        updated++;
      }
    }
    store.settings.set(IMPORT_MARKER, { at: new Date().toISOString(), file, count: imported });
  })();
  logger?.info(`📥 Imported ${imported} new and updated ${updated} schedule(s) from ${file}`);
  return { imported, updated, skipped: false };
}
