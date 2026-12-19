import { Router } from 'express';
import { requireApiToken } from '../middleware/auth.js';
import { healthRoutes } from './health.routes.js';
import { statusRoutes } from './status.routes.js';
import { whatsappRoutes } from './whatsapp.routes.js';
import { groupsRoutes } from './groups.routes.js';
import { schedulesRoutes } from './schedules.routes.js';
import { templatesRoutes, messagesRoutes } from './templates.routes.js';
import { historyRoutes } from './history.routes.js';
import { settingsRoutes } from './settings.routes.js';

export function apiRoutes(deps) {
  const router = Router();
  router.use('/health', healthRoutes()); // unauthenticated liveness probe
  router.use(requireApiToken(deps.config.server.apiToken));
  router.use('/status', statusRoutes(deps));
  router.use('/whatsapp', whatsappRoutes(deps));
  router.use('/settings', settingsRoutes(deps));
  if (deps.groups) router.use('/groups', groupsRoutes(deps));
  if (deps.schedules) router.use('/schedules', schedulesRoutes(deps));
  if (deps.store) router.use('/history', historyRoutes(deps));
  if (deps.messages) {
    router.use('/templates', templatesRoutes(deps));
    router.use('/messages', messagesRoutes(deps));
  }
  return router;
}
