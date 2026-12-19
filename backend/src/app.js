import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { apiRoutes } from './routes/index.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';

// Browser hardening for the dashboard and API responses.
function securityHeaders(_req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
}

/**
 * Build the Express app. Services are injected so the app is testable in isolation.
 * If `dashboardDir` contains a built dashboard (index.html), it is served at /.
 */
export function createApp({ config, whatsapp, scheduler, store, groups, schedules, messages, clock, logger, dashboardDir }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', apiRoutes({ config, whatsapp, scheduler, store, groups, schedules, messages, clock }));
  app.use('/api', notFound);

  const indexFile = dashboardDir && path.join(dashboardDir, 'index.html');
  if (indexFile && fs.existsSync(indexFile)) {
    app.use(express.static(dashboardDir, { index: false, maxAge: '1h' }));
    // Client-side routes (e.g. /schedules) all load the single-page app.
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(indexFile);
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain')
        .send('The dashboard has not been built yet. Run "npm run build" in the project folder, then restart the bot.\nThe API is available at /api.');
    });
  }

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
