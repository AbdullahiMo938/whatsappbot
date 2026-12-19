import { Router } from 'express';
import { ScheduleError } from '../services/schedules.service.js';

// Wrap handlers so thrown ScheduleErrors become friendly JSON responses.
const handle = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (err) {
    next(err);
  }
};

export function schedulesRoutes({ schedules }) {
  const router = Router();

  router.get('/', handle((req) => {
    const list = schedules.list({ status: req.query.status, search: req.query.search });
    return { total: list.length, schedules: list };
  }));
  // ?days=7  or  ?from=&to= (ISO timestamps) for a calendar window.
  router.get('/upcoming', handle((req) => {
    const when = (name) => {
      const v = req.query[name];
      if (v === undefined || v === '') return undefined;
      const d = new Date(String(v));
      if (Number.isNaN(d.getTime())) throw new ScheduleError(`"${name}" must be a timestamp like 2026-12-20T00:00:00Z.`);
      return d;
    };
    return { runs: schedules.upcoming({ days: req.query.days, limit: req.query.limit, from: when('from'), to: when('to') }) };
  }));
  router.post('/preview', handle((req) => schedules.preview(req.body, { count: req.body?.count })));

  router.post('/', handle((req, res) => {
    const out = schedules.create(req.body);
    res.status(201).json(out);
  }));
  router.get('/:id', handle((req) => schedules.get(req.params.id)));
  router.patch('/:id', handle((req) => schedules.update(req.params.id, req.body)));
  router.put('/:id', handle((req) => schedules.update(req.params.id, req.body)));
  router.delete('/:id', handle((req) => schedules.delete(req.params.id)));

  router.post('/:id/pause', handle((req) => schedules.pause(req.params.id)));
  router.post('/:id/resume', handle((req) => schedules.resume(req.params.id)));
  router.post('/:id/duplicate', handle((req, res) => {
    res.status(201).json(schedules.duplicate(req.params.id, { name: req.body?.name }));
  }));
  router.post('/:id/run', handle((req) => schedules.runNow(req.params.id)));

  return router;
}
