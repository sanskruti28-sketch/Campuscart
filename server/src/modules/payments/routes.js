import express, { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Checkout, Inbox } from './models.js';
import { startCheckout, reconcile } from './service.js';
import { validSignature } from './provider.js';
import { denied } from '../auth/service.js';
import { command, missing } from '../listings/service.js';
import { Audit } from '../listings/models.js';
import { Order } from '../orders/models.js';
import { recordOrder, orderDTO, partyFilter } from '../orders/service.js';
import { logEvent } from '../../lib/logger.js';
export function webhook(app, config) {
  app.post(
    '/api/v1/webhooks/razorpay',
    rateLimit({
      windowMs: 60000,
      limit: 120,
      keyGenerator: (req) => ipKeyGenerator(req.ip),
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many webhook requests.')),
    }),
    express.raw({ type: 'application/json', limit: '256kb', inflate: false }),
    async (req, res) => {
      if (!config?.payments) throw denied(503, 'PAYMENT_UNAVAILABLE', 'Test payments unavailable.');
      if (
        !Buffer.isBuffer(req.body) ||
        !validSignature(config.payments.webhook, req.body, req.get('X-Razorpay-Signature'))
      ) {
        logEvent('warn', 'webhook.invalid_signature', { requestId: res.locals.meta?.requestId });
        throw denied(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid provider signature.');
      }
      let data;
      try {
        data = JSON.parse(req.body);
      } catch {
        throw denied(400, 'INVALID_REQUEST', 'Invalid event.');
      }
      if (
        data?.account_id !== config.payments.account ||
        typeof data.event !== 'string' ||
        data.event.length > 100
      )
        throw denied(400, 'INVALID_REQUEST', 'Invalid provider event.');
      const digest = createHash('sha256').update(req.body).digest('hex'),
        external = req.get('x-razorpay-event-id');
      if (external && !/^[\w-]{1,128}$/.test(external))
        throw denied(400, 'INVALID_REQUEST', 'Invalid event reference.');
      const eventKey = external ? `id:${external}` : `sha256:${digest}`;
      const payment = data.payload?.payment?.entity,
        order = data.payload?.order?.entity;
      const supported = [
        'payment.authorized',
        'payment.captured',
        'payment.failed',
        'order.paid',
        'refund.processed',
      ].includes(data.event);
      const providerPaymentId = payment?.id ?? data.payload?.refund?.entity?.payment_id;
      const providerOrderId = payment?.order_id ?? order?.id;
      try {
        await Inbox.create({
          eventKey,
          payloadDigest: digest,
          eventType: data.event,
          providerOrderId,
          providerPaymentId,
          state: supported ? 'RECEIVED' : 'IGNORED',
          nextAttemptAt: new Date(),
          attemptCount: 0,
        });
      } catch (err) {
        if (err.code !== 11000) throw denied(503, 'SERVICE_UNAVAILABLE', 'Event storage unavailable.');
        const prior = await Inbox.findOne({ eventKey });
        if (prior?.payloadDigest !== digest) {
          await Audit.create({
            action: 'WEBHOOK_EVENT_CONFLICT',
            targetType: 'PAYMENT_EVENT',
            targetId: prior?._id,
            reason: `Conflicting payload digest for eventKey ${eventKey.slice(0, 80)}`,
            correlationId: res.locals.meta?.requestId,
          }).catch(() => {});
          logEvent('warn', 'webhook.event_conflict', {
            requestId: res.locals.meta?.requestId,
            eventType: data.event,
          });
          throw denied(409, 'EVENT_CONFLICT', 'Conflicting provider event.');
        }
      }
      res.status(202).json({ success: true, data: { accepted: true }, meta: res.locals.meta });
    },
  );
}
export function paymentRoutes(service, config, provider) {
  const router = Router({ mergeParams: true });
  router.use(async (req, res, next) => {
    const { user } = await service.authenticate(
      /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1],
    );
    if (user.role !== 'student' || !/^[a-f0-9]{24}$/.test(req.params.id)) throw missing();
    const order = await Order.findOne(partyFilter(user, req.params.id));
    if (
      !order ||
      order.paymentMethod !== 'ONLINE_TEST' ||
      (req.method !== 'GET' && !order.buyerId.equals(user._id))
    )
      throw missing();
    if (!config.payments || !provider) throw denied(503, 'PAYMENT_UNAVAILABLE', 'Test checkout unavailable.');
    req.actor = user;
    req.order = order;
    next();
  });
  const send = (res, data, status = 200) =>
    res.status(status).json({ success: true, data, meta: res.locals.meta });
  router.get('/', async (req, res) => {
    const c = await Checkout.findOne({ orderId: req.order.id });
    send(res, {
      orderId: req.order.id,
      mode: 'TEST',
      orderStatus: req.order.status,
      paymentStatus: req.order.paymentStatus,
      checkoutState: c?.state,
      requiresReview: req.order.status === 'REVIEW_REQUIRED',
    });
  });
  const authorizeKey = (req, body, fn) =>
    command(req.actor, `${req.path}:${req.order.id}`, req.get('Idempotency-Key'), body, async (session) => {
      if (fn) await fn(session);
      return req.order._id;
    });
  router.post(
    '/checkout',
    rateLimit({
      windowMs: 60000,
      limit: 10,
      keyGenerator: (req) => `${req.actor.id}:checkout`,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many checkout requests.')),
    }),
    async (req, res) => {
    if (!z.strictObject({}).safeParse(req.body).success)
      throw denied(422, 'VALIDATION_ERROR', 'No checkout overrides permitted.');
    await authorizeKey(req, {});
    const data = await startCheckout(req.actor, req.order.id, provider, config.payments);
    send(res, data, data.state === 'READY' ? 200 : 202);
  });
  router.post('/verify', async (req, res) => {
    const result = z
      .strictObject({
        razorpay_order_id: z.string().regex(/^order_[\w]{1,100}$/),
        razorpay_payment_id: z.string().regex(/^pay_[\w]{1,100}$/),
        razorpay_signature: z.string().length(64),
      })
      .safeParse(req.body);
    if (!result.success) throw denied(400, 'INVALID_PAYMENT_SIGNATURE', 'Invalid checkout result.');
    const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = result.data;
    const c = await Checkout.findOne({ orderId: req.order.id });
    if (
      !c ||
      c.providerOrderId !== oid ||
      !validSignature(config.payments.secret, `${c.providerOrderId}|${pid}`, sig)
    )
      throw denied(400, 'INVALID_PAYMENT_SIGNATURE', 'Invalid checkout result.');
    await authorizeKey(req, { oid, pid });
    const order = await reconcile(c, pid, provider, 'CHECKOUT');
    send(res, await orderDTO(order, req.actor), order.paymentStatus === 'TEST_PROCESSING' ? 202 : 200);
  });
  router.post(
    '/dismissed',
    rateLimit({
      windowMs: 900000,
      limit: 5,
      keyGenerator: (req) => `${req.actor.id}:${req.order.id}:dismissed`,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many checkout signals.')),
    }),
    async (req, res) => {
      const result = z
        .strictObject({
          reason: z.enum(['DISMISSED', 'CLIENT_FAILURE']),
          errorCode: z.string().max(80).optional(),
        })
        .safeParse(req.body);
      if (!result.success) throw denied(422, 'VALIDATION_ERROR', 'Invalid checkout signal.');
      await authorizeKey(req, result.data, async (session) => {
        const order = await Order.findById(req.order.id).session(session);
        order.version++;
        await order.save({ session });
        await recordOrder(order, req.actor, result.data.reason, order.status, session, {
          sendEmail: false,
          sendNotice: false,
        });
      });
      send(res, await orderDTO(await Order.findById(req.order.id), req.actor));
    },
  );
  return router;
}
