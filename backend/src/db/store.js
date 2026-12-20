// One object bundling every repository, created from a single connection.
import { openDatabase } from './index.js';
import { SchedulesRepository } from './repositories/schedules.repo.js';
import { GroupsRepository } from './repositories/groups.repo.js';
import { TemplatesRepository } from './repositories/templates.repo.js';
import { SettingsRepository } from './repositories/settings.repo.js';
import { HistoryRepository } from './repositories/history.repo.js';

export function createStore(file, opts) {
  const db = openDatabase(file, opts);
  return {
    db,
    schedules: new SchedulesRepository(db),
    groups: new GroupsRepository(db),
    templates: new TemplatesRepository(db),
    settings: new SettingsRepository(db),
    history: new HistoryRepository(db),
    close: () => db.close(),
  };
}
