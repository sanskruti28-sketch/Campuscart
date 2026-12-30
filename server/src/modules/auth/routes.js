import { Router } from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { denied } from './service.js';
import { self } from './models.js';

const email = z.string().trim().email().max(254).toLowerCase();
const password = z
  .string()
  .min(1)
  .refine((s) => Buffer.byteLength(s) <= 72 && !s.includes('\0'));
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export function authRoutes(service, config) {
  const cookie = config.staging ? '__Secure-campuscart_rt' : 'campuscart_local_rt';
  const options = { httpOnly: true, sameSite: 'strict', path: '/api/v1/auth', secure: !!config.staging };
  const router = Router();
  router.use(cookieParser());
  const success = (res, data, status = 200) =>
    res.status(status).json({ success: true, data, meta: res.locals.meta });
  const limiter = (max, keyGenerator) =>
    rateLimit({
      windowMs: 900000,
      limit: max,
      keyGenerator,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many requests. Try again later.')),
    });
  router.use('/auth', limiter(120));
  router.get('/auth/registration-options', (req, res) =>
    success(res, { emailDomains: config.domains }),
  );
  const authKey = (req) => {
    const ip = ipKeyGenerator(req.ip);
    const addr =
      typeof req.body?.email === 'string' ? req.body.email.slice(0, 254).trim().toLowerCase() : '';
    return addr ? `${ip}:${addr}` : ip;
  };
  function action(path, fields, fn, limit = 10) {
    router.post(
      `/auth/${path}`,
      limiter(limit, authKey),
      async (req, res) => {
        if (!req.is('application/json')) throw denied(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON required.');
        const parsed = z.strictObject(fields).safeParse(req.body);
        if (!parsed.success) throw denied(422, 'VALIDATION_ERROR', 'Check the fields and try again.');
        await fn(parsed.data, req, res);
      },
    );
  }
  const csrf = (req) => {
    if (req.headers.origin !== config.origin || req.headers['x-csrf-protection'] !== '1')
      throw denied(403, 'CSRF_REJECTED', 'Request origin not allowed.');
  };
  const sessionResponse = (res, result) => {
    const { refreshToken, expiresAt, ...data } = result;
    res.cookie(cookie, refreshToken, { ...options, expires: expiresAt });
    success(res, data);
  };
  action(
    'register',
    {
      name: z.string().trim().min(1).max(100),
      email,
      password,
      passwordConfirmation: password,
      acceptTerms: z.literal(true),
    },
    async (input, req, res) => {
      await service.register(input);
      success(res, { accepted: true }, 202);
    },
    3,
  );
  for (const [path, purpose] of [
    ['resend-verification', 'verify'],
    ['forgot-password', 'reset'],
  ])
    action(
      path,
      { email },
      async (input, req, res) => {
        await service.sendChallenge(input.email, purpose);
        success(res, { accepted: true }, 202);
      },
      3,
    );
  action('verify-email', { token, password }, async (input, req, res) => {
    await service.consume(input, 'verify');
    success(res, { verified: true });
  });
  action('reset-password', { token, password, passwordConfirmation: password }, async (input, req, res) => {
    await service.consume(input, 'reset');
    success(res, { reset: true });
  });
  action(
    'login',
    { email, password },
    async (input, req, res) => {
      csrf(req);
      sessionResponse(res, await service.login(input));
    },
    5,
  );
  action(
    'refresh',
    {},
    async (_, req, res) => {
      csrf(req);
      try {
        sessionResponse(res, await service.refresh(req.cookies[cookie]));
      } catch (err) {
        if (err?.status === 401) res.clearCookie(cookie, options);
        throw err;
      }
    },
    120,
  );
  action('logout', {}, async (_, req, res) => {
    csrf(req);
    await service.logout(req.cookies[cookie]);
    res.clearCookie(cookie, options);
    success(res, { loggedOut: true });
  });
  const actor = (req) => service.authenticate(/^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1]);
  router.get('/me', async (req, res) => {
    const { user } = await actor(req);
    success(res, self(user));
  });
  router.patch('/me', async (req, res) => {
    const { user } = await actor(req);
    const input = z
      .strictObject({
        name: z.string().trim().min(1).max(100).optional(),
        profile: z
          .strictObject({
            department: z.string().trim().max(100).optional(),
            year: z.number().int().min(1).max(8).optional(),
            bio: z.string().trim().max(500).optional(),
          })
          .optional(),
        contact: z
          .strictObject({
            whatsappEnabled: z.boolean().optional(),
            emailContactEnabled: z.boolean().optional(),
            whatsappNumber: z
              .union([z.string().regex(/^\+[1-9]\d{6,14}$/), z.literal(''), z.null()])
              .optional(),
          })
          .optional(),
      })
      .safeParse(req.body);
    if (!input.success) throw denied(422, 'VALIDATION_ERROR', 'Invalid profile fields.');
    success(res, await service.editProfile(user, input.data));
  });
  router.post('/me/change-password', limiter(5), async (req, res) => {
    const { user } = await actor(req);
    const fields = z
      .strictObject({ currentPassword: password, password, passwordConfirmation: password })
      .safeParse(req.body);
    if (!fields.success) throw denied(422, 'VALIDATION_ERROR', 'Check your password fields.');
    await service.changePassword(user, fields.data);
    res.clearCookie(cookie, options);
    success(res, { changed: true });
  });
  return router;
}
