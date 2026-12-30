import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { logEvent } from './lib/logger.js';
import { authRoutes } from './modules/auth/routes.js';
import { listingRoutes } from './modules/listings/routes.js';
import { orderRoutes } from './modules/orders/routes.js';
import { paymentRoutes, webhook } from './modules/payments/routes.js';
import { communicationRoutes } from './modules/messaging/routes.js';
import { adminRoutes } from './modules/admin/routes.js';

export function createApp({ ready, identity, config, media, payments, staticDir }) {
  const app = express();
  app.disable('x-powered-by');
  if (config?.trustProxyHops) app.set('trust proxy', config.trustProxyHops);
  else if (config?.staging) app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'blob:', 'data:'],
          connectSrc: ["'self'", 'https://api.razorpay.com'],
          frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com'],
          formAction: ["'self'"],
          upgradeInsecureRequests: config?.staging ? [] : null,
        },
      },
    }),
  );
  app.use((req, res, next) => {
    const startedAt = Date.now();
    const requestId = randomUUID();
    res.set({ 'X-Request-ID': requestId, 'Cache-Control': 'no-store' });
    res.locals.meta = { requestId, serverTime: new Date().toISOString() };
    res.on('finish', () => {
      if (res.statusCode >= 500) {
        logEvent('error', 'http.request_failed', {
          requestId,
          method: req.method,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
        });
      }
    });
    next();
  });
  app.get('/api/v1/health/live', (_, res) =>
    res.json({ success: true, data: { status: 'ok' }, meta: res.locals.meta }),
  );
  app.get('/api/v1/health/ready', async (_, res) => {
    if (!(await ready()))
      return res
        .status(503)
        .json({
          success: false,
          error: { code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable.' },
          meta: res.locals.meta,
        });
    res.json({ success: true, data: { status: 'ready' }, meta: res.locals.meta });
  });
  webhook(app, config);
  app.use(express.json({ limit: '64kb' }));
  if (identity) app.use('/api/v1', authRoutes(identity, config));
  if (identity) app.use('/api/v1', listingRoutes(identity, config, media));
  if (identity) app.use('/api/v1', orderRoutes(identity, config));
  if (identity) app.use('/api/v1/orders/:id/payment', paymentRoutes(identity, config, payments));
  if (identity) app.use('/api/v1', communicationRoutes(identity, config));
  if (identity) app.use('/api/v1', adminRoutes(identity, config));
  if (staticDir) {
    app.use(
      express.static(staticDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.startsWith(path.join(staticDir, 'assets') + path.sep))
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else res.setHeader('Cache-Control', 'no-store');
        },
      }),
    );
    app.get(/^\/(?!api(?:\/|$)|socket\.io(?:\/|$))/, (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }
  app.use((_, res) =>
    res
      .status(404)
      .json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Resource not found.' },
        meta: res.locals.meta,
      }),
  );
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.publicError)
      return res
        .status(err.status)
        .json({ success: false, error: { code: err.code, message: err.message }, meta: res.locals.meta });
    if (err.code === 11000 || err.name === 'VersionError')
      return res
        .status(409)
        .json({
          success: false,
          error: { code: 'RESOURCE_CONFLICT', message: 'The resource changed. Refresh and try again.' },
          meta: res.locals.meta,
        });
    if (err.name === 'MulterError')
      return res
        .status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 422)
        .json({
          success: false,
          error: { code: 'INVALID_UPLOAD', message: 'Choose one supported image within the upload limit.' },
          meta: res.locals.meta,
        });
    const status = [400, 413].includes(err.status) ? err.status : 500;
    logEvent('error', 'http.unhandled_error', {
      requestId: res.locals.meta.requestId,
      method: req.method,
      status,
      errorName: err?.name,
      errorCode: typeof err?.code === 'string' || typeof err?.code === 'number' ? err.code : undefined,
    });
    res
      .status(status)
      .json({
        success: false,
        error: {
          code: status === 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST',
          message: 'Request could not be processed.',
        },
        meta: res.locals.meta,
      });
  });
  return app;
}
