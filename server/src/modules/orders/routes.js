import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Order, OrderEvent } from './models.js';
import { partyFilter, orderDTO, orderDTOs, expireOne, reserve, transition } from './service.js';
import { command, missing } from '../listings/service.js';
import { denied } from '../auth/service.js';
export function orderRoutes(identity, config) {
  const router = Router(),
    id = z.string().regex(/^[a-f0-9]{24}$/);
  router.use(['/orders', '/me/orders'], async (req, res, next) => {
    const { user } = await identity.authenticate(
      /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1],
    );
    if (user.role !== 'student') throw denied(403, 'FORBIDDEN', 'Student account required.');
    req.actor = user;
    next();
  });
  router.param('id', (req, res, next, value) => (id.safeParse(value).success ? next() : next(missing())));
  const parse = (schema, input) => {
    const result = z.strictObject(schema).safeParse(input);
    if (!result.success) throw denied(422, 'VALIDATION_ERROR', 'Check the order fields.');
    return result.data;
  };
  const send = (res, data, status = 200, meta = {}) =>
    res.status(status).json({ success: true, data, meta: { ...res.locals.meta, ...meta } });
  const paging = {
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  };
  async function page(model, filter, query, project, res, actor) {
    const total = await model.countDocuments(filter);
    const rows = await model
      .find(filter)
      .sort({ _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit);
    const items =
      rows.length && model === Order ? await orderDTOs(rows, actor) : await Promise.all(rows.map(project));
    send(res, items, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasMore: query.page * query.limit < total,
    });
  }
  async function load(actor, id) {
    const order = await Order.findOne(partyFilter(actor, id));
    if (!order) throw missing();
    if (order.status === 'RESERVED' && order.reservation.expiresAt <= new Date()) {
      await expireOne(id);
      return Order.findById(id);
    }
    return order;
  }
  router.post(
    '/orders',
    rateLimit({
      windowMs: 60000,
      limit: 10,
      keyGenerator: (req) => `${req.actor.id}:orders`,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many order requests.')),
    }),
    async (req, res) => {
    const body = parse(
      {
        listingId: id,
        expectedContentRevision: z.number().int().positive(),
        expectedPriceMinor: z.number().int().positive(),
        paymentMethod: z.enum(['OFFLINE', 'ONLINE_TEST']),
      },
      req.body,
    );
    const stale = await Order.findOne({
      listingId: body.listingId,
      holdsClaim: true,
      status: 'RESERVED',
      'reservation.expiresAt': { $lte: new Date() },
    }).select('_id');
    if (stale) await expireOne(stale.id);
    const result = await command(req.actor, 'reserve', req.get('Idempotency-Key'), body, (s) =>
      reserve(req.actor, body, s, config),
    );
    send(res, await orderDTO(await load(req.actor, result.id), req.actor), result.replayed ? 200 : 201);
  });
  router.get('/me/orders', async (req, res) => {
    const query = parse(
      {
        side: z.enum(['buying', 'selling']),
        status: z.enum(Order.schema.path('status').enumValues).optional(),
        paymentMethod: z.enum(['OFFLINE', 'ONLINE_TEST']).optional(),
        ...paging,
      },
      req.query,
    );
    const filter = { [query.side === 'buying' ? 'buyerId' : 'sellerId']: req.actor.id };
    if (query.status) filter.status = query.status;
    if (query.paymentMethod) filter.paymentMethod = query.paymentMethod;
    await page(Order, filter, query, (row) => orderDTO(row, req.actor), res, req.actor);
  });
  router.get('/orders/:id', async (req, res) =>
    send(res, await orderDTO(await load(req.actor, req.params.id), req.actor)),
  );
  router.get('/orders/:id/events', async (req, res) => {
    await load(req.actor, req.params.id);
    await page(
      OrderEvent,
      { orderId: req.params.id },
      parse(paging, req.query),
      (e) => ({
        id: e.id,
        eventType: e.eventType,
        actorType: e.actorType,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        createdAt: e.createdAt,
      }),
      res,
    );
  });
  for (const action of [
    'cancel',
    'request-review',
    'offline/confirm-arrangement',
    'offline/report-payment',
    'offline/acknowledge-payment',
    'handoff/confirm-receipt',
    'handoff/confirm-delivery',
  ])
    router.post(`/orders/:id/${action}`, async (req, res) => {
      const body = parse(
        action === 'request-review'
          ? { reasonCode: z.string().trim().min(1).max(80), description: z.string().max(2000).optional() }
          : action === 'cancel'
            ? { reasonCode: z.string().max(80).optional(), note: z.string().max(500).optional() }
            : {},
        req.body,
      );
      const result = await command(
        req.actor,
        `${action}:${req.params.id}`,
        req.get('Idempotency-Key'),
        body,
        (s) => transition(req.actor, req.params.id, action, body, s),
      );
      send(res, await orderDTO(await load(req.actor, result.id), req.actor));
    });
  return router;
}
