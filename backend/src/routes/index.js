import { Router } from 'express';
import { requireApiToken } from '../middleware/auth.js';
import { healthRoutes } from './health.routes.js';
import { statusRoutes } from './status.routes.js';
import { whatsappRoutes } from './whatsapp.routes.js';
import { groupsRoutes } from './groups.routes.js';
import { schedulesRoutes } from './schedules.routes.js';

export function apiRoutes(deps) {
  const router = Router();
  router.use('/health', healthRoutes()); // unauthenticated liveness probe
  router.use(requireApiToken(deps.config.server.apiToken));
  router.use('/status', statusRoutes(deps));
  router.use('/whatsapp', whatsappRoutes(deps));
  if (deps.groups) router.use('/groups', groupsRoutes(deps));
  if (deps.schedules) router.use('/schedules', schedulesRoutes(deps));
  return router;
}
