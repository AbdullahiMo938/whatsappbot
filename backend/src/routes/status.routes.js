import { Router } from 'express';

export function statusRoutes({ whatsapp, scheduler }) {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({ whatsapp: whatsapp.getStatus(), schedules: scheduler.list() });
  });
  return router;
}
