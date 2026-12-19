import { Router } from 'express';

export function statusRoutes({ whatsapp, scheduler, store, clock }) {
  const router = Router();
  router.get('/', (_req, res) => {
    const body = { whatsapp: whatsapp.getStatus(), schedules: scheduler.list() };
    if (clock) body.clock = clock.getStatus();
    if (store) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      body.messages = { today: store.history.counts(today.toISOString()), allTime: store.history.counts() };
      body.groupsKnown = store.groups.list({ includeInactive: false }).length;
    }
    res.json(body);
  });
  return router;
}
