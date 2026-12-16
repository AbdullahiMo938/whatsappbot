import { Router } from 'express';
import { requireApiToken } from '../middleware/auth.js';
import { healthRoutes } from './health.routes.js';
import { statusRoutes } from './status.routes.js';
import { whatsappRoutes } from './whatsapp.routes.js';

export function apiRoutes(deps) {
  const router = Router();
  router.use('/health', healthRoutes()); // unauthenticated liveness probe
  router.use(requireApiToken(deps.config.server.apiToken));
  router.use('/status', statusRoutes(deps));
  router.use('/whatsapp', whatsappRoutes(deps));
  return router;
}
