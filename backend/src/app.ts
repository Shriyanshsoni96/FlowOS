import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { api, errorHandler } from './api/routes.js';
import { env } from './config.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: [env.FRONTEND_URL], methods: ['GET', 'POST'] }));
  app.use(express.json({ limit: '100kb' }));
  // Coarse flood protection for every route (AI routes have a stricter limiter of their own).
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } } }));
  app.use('/api', api);
  app.use(errorHandler);
  return app;
}
