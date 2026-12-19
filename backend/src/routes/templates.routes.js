import { Router } from 'express';

const handle = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (err) {
    next(err);
  }
};

export function templatesRoutes({ messages }) {
  const router = Router();
  router.get('/', handle((req) => {
    const list = messages.listTemplates({ search: req.query.search });
    return { total: list.length, templates: list };
  }));
  router.post('/', handle((req, res) => { res.status(201).json(messages.createTemplate(req.body)); }));
  router.get('/:id', handle((req) => messages.getTemplate(req.params.id)));
  router.patch('/:id', handle((req) => messages.updateTemplate(req.params.id, req.body)));
  router.put('/:id', handle((req) => messages.updateTemplate(req.params.id, req.body)));
  router.delete('/:id', handle((req) => messages.deleteTemplate(req.params.id, { detach: ['1', 'true'].includes(String(req.query.detach)) })));
  router.post('/:id/duplicate', handle((req, res) => { res.status(201).json(messages.duplicateTemplate(req.params.id, { name: req.body?.name })); }));
  router.post('/:id/preview', handle((req) => messages.preview({ ...req.body, templateId: req.params.id })));
  return router;
}

export function messagesRoutes({ messages }) {
  const router = Router();
  router.post('/preview', handle((req) => messages.preview(req.body)));
  router.get('/placeholders', handle(() => ({ placeholders: messages.placeholders() })));
  router.get('/emoji', handle(() => ({ emoji: messages.emoji() })));
  return router;
}
