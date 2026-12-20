import crypto from 'node:crypto';

/** Requires `Authorization: Bearer <API_TOKEN>` when a token is configured. */
export function requireApiToken(token) {
  if (!token) return (_req, _res, next) => next();
  const expected = Buffer.from(token);
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    const given = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return next();
    res.status(401).json({ error: 'Unauthorised. Provide a valid API token.' });
  };
}
