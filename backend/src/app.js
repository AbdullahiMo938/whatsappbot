import express from 'express';
import { apiRoutes } from './routes/index.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';

/** Build the Express app. Services are injected so the app is testable in isolation. */
export function createApp({ config, whatsapp, scheduler, store, groups, schedules, messages, logger }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', apiRoutes({ config, whatsapp, scheduler, store, groups, schedules, messages }));
  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
