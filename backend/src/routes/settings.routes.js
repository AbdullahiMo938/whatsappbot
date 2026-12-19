import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../config/index.js';
import { LIMITS } from '../scheduling/validate.js';

let version = null;
try {
  version = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version ?? null;
} catch { /* version is informational only */ }

/**
 * Read-only view of the general settings the dashboard needs (default
 * timezone, sending pace, limits). They are changed in `.env`.
 */
export function settingsRoutes({ config }) {
  const router = Router();
  router.get('/general', (_req, res) => {
    const { scheduler = {}, messages = {}, groups = {} } = config;
    res.json({
      version,
      timezone: config.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      timezoneFromEnv: !!config.timezone,
      locale: messages.locale ?? 'en-GB',
      sendDelaySeconds: Math.round((scheduler.sendDelayMs ?? 0) / 100) / 10,
      minIntervalMinutes: Math.round((scheduler.minIntervalMs ?? 0) / 60000),
      missedRunGraceMinutes: Math.round((scheduler.graceMs ?? 0) / 60000),
      groupRefreshMinutes: Math.round((groups.refreshIntervalMs ?? 0) / 60000),
      limits: LIMITS,
    });
  });
  return router;
}
