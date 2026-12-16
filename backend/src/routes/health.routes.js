import { Router } from 'express';

export function healthRoutes() {
  const router = Router();
  router.get('/', (_req, res) => res.json({ ok: true, uptimeSeconds: Math.round(process.uptime()) }));
  return router;
}
