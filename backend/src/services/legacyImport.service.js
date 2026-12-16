// Import of schedules from config/schedules.json into SQLite. Runs once on
// first start so existing setups keep their schedules; afterwards the
// database is the source of truth and the file is only read again by
// `npm run schedules:import`.
import fs from 'node:fs';
import { validateScheduleInput } from '../scheduling/validate.js';
import { describe } from '../scheduling/recurrence.js';

export const IMPORT_MARKER = 'legacy.schedulesImported';

/** Read and validate the file. Each entry needs an "id"; "cron" or "recurrence" sets timing. */
export function loadSchedulesFile(file, { tz } = {}) {
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : parsed.schedules;
  if (!Array.isArray(list)) throw new Error(`${file} must contain a "schedules" array`);
  const errors = [];
  const out = list.map((entry, i) => {
    const where = `schedule #${i + 1}${entry?.name ? ` ("${entry.name}")` : ''}`;
    if (!entry?.id || typeof entry.id !== 'string') errors.push(`${where}: "id" is required`);
    const { value, errors: e } = validateScheduleInput(entry, { tz, requireFuture: false });
    errors.push(...e.map((msg) => `${where}: ${msg}`));
    return value && { id: entry.id, ...value, name: value.name || describe(value.recurrence) };
  });
  const ids = list.map((s) => s?.id);
  const dup = ids.find((id, i) => id && ids.indexOf(id) !== i);
  if (dup) errors.push(`duplicate schedule id "${dup}"`);
  if (errors.length) throw new Error(`Invalid schedules in ${file}:\n  - ${errors.join('\n  - ')}`);
  return out;
}

/**
 * @param {object} [opts]
 * @param {boolean} [opts.force] import even if already done, updating schedules
 *   whose id already exists (used by `npm run schedules:import`).
 */
export function importLegacySchedules(store, file, logger, { force = false, tz } = {}) {
  if (!force && store.settings.get(IMPORT_MARKER)) return { imported: 0, updated: 0, skipped: true };
  if (!fs.existsSync(file)) {
    store.settings.set(IMPORT_MARKER, { at: new Date().toISOString(), file, count: 0 });
    return { imported: 0, updated: 0, skipped: false };
  }

  const list = loadSchedulesFile(file, { tz }); // throws with friendly messages if invalid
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
