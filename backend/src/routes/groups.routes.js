import { Router } from 'express';

const GROUP_ID = /^[\w.-]+@g\.us$/;
const bad = (res, error) => res.status(400).json({ error });
const flag = (v) => ['1', 'true', 'yes'].includes(String(v).toLowerCase());

function idList(body, res) {
  const ids = body?.ids;
  if (!Array.isArray(ids) || ids.length === 0) return bad(res, 'Provide "ids": a non-empty list of group IDs.'), null;
  if (ids.length > 500) return bad(res, 'Too many groups in one request (max 500).'), null;
  const invalid = ids.filter((id) => typeof id !== 'string' || !GROUP_ID.test(id));
  if (invalid.length) return bad(res, `Not valid group IDs: ${invalid.slice(0, 5).join(', ')}`), null;
  return ids;
}

export function groupsRoutes({ groups, store }) {
  const router = Router();

  // GET /api/groups?search=&favourites=true&includeInactive=true&limit=&offset=
  router.get('/', (req, res) => {
    const { search = '', favourites, includeInactive, limit, offset } = req.query;
    const result = groups.search({
      q: String(search),
      favouritesOnly: flag(favourites),
      includeInactive: flag(includeInactive),
      limit,
      offset,
    });
    res.json({ ...result, lastRefresh: groups.lastRefresh() });
  });

  router.post('/refresh', async (_req, res, next) => {
    try {
      res.json(await groups.refresh({ reason: 'manual' }));
    } catch (err) {
      next(err);
    }
  });

  // Multi-select helper: { ids: [...] } → known groups + warnings.
  router.post('/resolve', (req, res) => {
    const ids = idList(req.body, res);
    if (ids) res.json(groups.resolve(ids));
  });

  // Bulk favourite/unfavourite: { ids: [...], favourite: true|false }
  router.put('/favourites', (req, res) => {
    const ids = idList(req.body, res);
    if (!ids) return;
    if (typeof req.body.favourite !== 'boolean') return bad(res, '"favourite" must be true or false.');
    res.json({ updated: store.groups.setFavourites(ids, req.body.favourite) });
  });

  router.get('/:id', (req, res) => {
    const group = store.groups.get(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found. Try refreshing the group list.' });
    res.json(group);
  });

  router.put('/:id/favourite', (req, res) => {
    if (typeof req.body?.favourite !== 'boolean') return bad(res, '"favourite" must be true or false.');
    if (!store.groups.setFavourite(req.params.id, req.body.favourite)) {
      return res.status(404).json({ error: 'Group not found. Try refreshing the group list.' });
    }
    res.json(store.groups.get(req.params.id));
  });

  return router;
}
