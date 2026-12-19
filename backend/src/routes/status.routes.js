import { Router } from 'express';
import { clock as defaultClock } from '../utils/clock.js';

export function statusRoutes({ whatsapp, scheduler, store, clock = defaultClock }) {
  const router = Router();
  router.get('/', (_req, res) => {
    const body = { clock: clock.getStatus(), whatsapp: whatsapp.getStatus(), schedules: scheduler.list() };
    if (store) {
      const today = clock.date();
      today.setHours(0, 0, 0, 0);
      body.messages = { today: store.history.counts(today.toISOString()), allTime: store.history.counts() };
      body.groupsKnown = store.groups.list().length;
    }
    res.json(body);
  });
  return router;
}
