import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { api, errorHandler } from './api/routes.js';
import { env } from './config.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: [env.FRONTEND_URL], methods: ['GET', 'POST'] }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', api);
  app.use(errorHandler);
  return app;
}
