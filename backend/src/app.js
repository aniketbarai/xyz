import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';

import { env } from './config/env.js';
import { isOAuthConfigured } from './services/oauth.service.js';
import { sessionMiddleware } from './middleware/session.js';
import { csrfProtection } from './middleware/csrf.js';
import authRoutes from './routes/auth.routes.js';
import storageRoutes from './routes/storage.routes.js';
import recordsRoutes from './routes/records.routes.js';
import clientsRoutes from './routes/clients.routes.js';
import leadsRoutes from './routes/leads.routes.js';
import backupRoutes from './routes/backup.routes.js';
import { AppError } from './utils/errors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.isProduction ? 1 : false);

  // Security headers. COEP is disabled so the UI can render Google avatars.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https://*.googleusercontent.com', 'https://*.ggpht.com'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // CORS: only the configured frontend origin may call the API with cookies.
  app.use(
    cors({
      origin(origin, callback) {
        // No origin = same-origin navigation, curl, server-to-server — allow.
        if (!origin) return callback(null, true);
        if (origin === env.FRONTEND_URL) return callback(null, true);
        return callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use(sessionMiddleware);
  app.use('/api', csrfProtection);

  // Liveness/readiness probe — reports configuration without leaking secrets.
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'mycloud-backend',
      configured: isOAuthConfigured(),
      nodeEnv: env.NODE_ENV,
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/storage', storageRoutes);
  app.use('/api/records', recordsRoutes);
  app.use('/api/clients', clientsRoutes);
  app.use('/api/leads', leadsRoutes);
  app.use('/api/backup', backupRoutes);

  app.use('/api', (req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'That endpoint does not exist.' },
    });
  });

  // In production, serve the built frontend and fall back to index.html.
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (env.isProduction && fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist, { maxAge: '1h', index: false }));
    app.get('*', (req, res) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  // Central error handler — never leaks tokens or stack traces to clients.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({
        error: { code: err.code, message: err.message },
      });
    }
    if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
      return res.status(400).json({
        error: { code: 'BAD_BODY', message: 'The request body was invalid.' },
      });
    }
    console.error('[api] Unexpected error:', err?.message);
    return res.status(500).json({
      error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' },
    });
  });

  return app;
}
