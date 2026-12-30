import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { User } from '../auth/models.js';
import { Listing, Audit } from '../listings/models.js';
import { Order, OrderEvent } from '../orders/models.js';
import { Attempt, Inbox } from '../payments/models.js';
import { Report } from './models.js';
import { userDTO, reportDTO, submitReport, reviewReport, changeStatus } from './service.js';
import { objectId, parse } from '../messaging/service.js';
import { command, missing } from '../listings/service.js';
import { denied } from '../auth/service.js';
import { resolveOrder, queueReconciliation } from './orderReview.js';
import { orderDTO } from '../orders/service.js';
import { Category } from '../../database.js';
import { Conversation, Message, Notification } from '../messaging/models.js';
import { Wish } from '../listings/models.js';
import {dailyActivity,reviewEvents} from './analytics.js';
import { pageQuery, pageMeta } from '../../lib/pagination.js';
import { emitUserRevoked } from '../../lib/sessionEvents.js';
const reason = z.string().trim().min(1).max(2000),
  version = z.number().int().nonnegative();
const counts = async (model, filter = {}) =>
  Object.fromEntries(
    (await model.aggregate([{ $match: filter }, { $group: { _id: '$status', n: { $sum: 1 } } }])).map((r) => [
      r._id,
      r.n,
    ]),
  );
export function adminRoutes(identity, config) {
  const router = Router();
  const authorize=(role)=>async (req, res, next) => {
    const { user } = await identity.authenticate(
      /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1],
    );
    if (user.role !== role)
      throw denied(403, 'FORBIDDEN', 'Permission denied.');
    req.actor = user;
    next();
  };
  router.use('/admin',authorize('admin'));
  router.use(['/reports','/me/reports','/me/dashboard'],authorize('student'));
  router.param('id', (req, res, next, id) => (objectId.safeParse(id).success ? next() : next(missing())));
  const send = (res, data, status = 200, meta = {}) =>
    res.status(status).json({ success: true, data, meta: { ...res.locals.meta, ...meta } });
  const run = (req, body, fn) => command(req.actor, req.path, req.get('Idempotency-Key'), body, fn);
  router.post(
    '/reports',
    rateLimit({ windowMs: 3600000, limit: 5, keyGenerator: (req) => req.actor.id }),
    async (req, res) => {
      const body = parse(
        z.strictObject({
          targetType: z.enum(['LISTING', 'ORDER', 'MESSAGE', 'USER']),
          targetId: objectId,
          reasonCode: z.string().max(80),
          description: reason.optional(),
        }),
        req.body,
      );
      const r = await run(req, body, (s) => submitReport(req.actor, body, s));
      send(res, reportDTO(await Report.findById(r.id)), r.replayed ? 200 : 201);
    },
  );
  router.get('/me/reports', async (req, res) => {
    const { status, page, limit } = parse(
      z.strictObject({
        status: z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']).optional(),
        ...pageQuery,
      }),
      req.query,
    );
    const filter = { reporterId: req.actor.id, ...(status && { status }) };
    const total = await Report.countDocuments(filter);
    const rows = await Report.find(filter)
      .sort({ _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    send(res, rows.map((r) => reportDTO(r)), 200, pageMeta(page, limit, total));
  });
  router.get('/me/reports/:id', async (req, res) => {
    const r = await Report.findOne({ _id: req.params.id, reporterId: req.actor.id });
    if (!r) throw missing();
    send(res, reportDTO(r));
  });
  router.get('/admin/reports', async (req, res) => {
    const q = parse(
      z.strictObject({
        status: z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']).optional(),
        targetType: z.enum(['LISTING', 'USER', 'MESSAGE', 'ORDER']).optional(),
        ...pageQuery,
      }),
      req.query,
    );
    const filter = {
      ...(q.status && { status: q.status }),
      ...(q.targetType && { targetType: q.targetType }),
    };
    const total = await Report.countDocuments(filter);
    const rows = await Report.find(filter)
      .sort({ _id: 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit);
    const reporterIds = [...new Set(rows.map((r) => String(r.reporterId)))];
    const reporters = new Map(
      (await User.find({ _id: { $in: reporterIds } }).select('name')).map((u) => [String(u._id), u]),
    );
    send(
      res,
      rows.map((r) => reportDTO(r, true, reporters.get(String(r.reporterId)))),
      200,
      pageMeta(q.page, q.limit, total),
    );
  });
  router.get('/admin/reports/:id', async (req, res) => {
    const r = await Report.findById(req.params.id);
    if (!r) throw missing();
    const reporter = await User.findById(r.reporterId).select('name');
    send(res, reportDTO(r, true, reporter));
  });
  const reportActions = {
    claim: { takeoverReason: reason.optional() },
    dismiss: { reason },
    resolve: { resolutionCode: z.enum(['NO_VIOLATION', 'GUIDANCE', 'OTHER']), resolutionNotes: reason },
    'remove-message': { reason },
  };
  for (const [action, fields] of Object.entries(reportActions))
    router.post(`/admin/reports/:id/${action}`, async (req, res) => {
      const input = parse(z.strictObject({ expectedVersion: version, ...fields }), req.body);
      const r = await run(req, input, (s) =>
        reviewReport(req.actor, req.params.id, action, input, s, res.locals.meta.requestId),
      );
      const updated = await Report.findById(r.id);
      const reporter = await User.findById(updated.reporterId).select('name');
      send(res, reportDTO(updated, true, reporter));
    });
  router.get('/admin/users', async (req, res) => {
    const { q, status, page, limit } = parse(
      z.strictObject({
        q: z.string().max(100).optional(),
        status: z.enum(['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional(),
        ...pageQuery,
      }),
      req.query,
    );
    const filter = { role: 'student', ...(status && { status }) };
    if (q) {
      const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ name: { $regex: safe, $options: 'i' } }, { email: { $regex: safe, $options: 'i' } }];
    }
    const total = await User.countDocuments(filter);
    const rows = await User.find(filter)
      .sort({ _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    send(res, rows.map(userDTO), 200, pageMeta(page, limit, total));
  });
  router.get('/admin/users/:id', async (req, res) => {
    const u = await User.findById(req.params.id);
    if (!u) throw missing();
    send(res, userDTO(u));
  });
  for (const action of ['suspend', 'restore'])
    router.post(`/admin/users/:id/${action}`, async (req, res) => {
      const body = parse(
        z.strictObject({ reason, ...(action === 'suspend' && { reasonCode: z.string().min(1).max(80) }) }),
        req.body,
      );
      const r = await run(req, body, (s) =>
        changeStatus(req.actor, req.params.id, action, body, s, config, res.locals.meta.requestId),
      );
      if (action === 'suspend') emitUserRevoked(r.id);
      send(res, userDTO(await User.findById(r.id)));
    });
  router.get('/admin/audit-logs', async (req, res) => {
    const { page, limit } = parse(z.strictObject({ ...pageQuery }), req.query);
    const total = await Audit.countDocuments();
    const rows = await Audit.find()
      .sort({ _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    send(
      res,
      rows.map((a) => ({
        id: a.id,
        actorId: a.actorId,
        action: a.action,
        targetId: a.targetId,
        targetType: a.targetType,
        reason: a.reason,
        before: a.before,
        after: a.after,
        createdAt: a.createdAt,
      })),
      200,
      pageMeta(page, limit, total),
    );
  });
  router.get('/admin/dashboard', async (req, res) => {
    const query = parse(
      z.strictObject({
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
        timezone: z.string().max(100).optional(),
      }),
      req.query,
    );
    const to = query.to ? new Date(query.to) : new Date(),
      from = query.from ? new Date(query.from) : new Date(+to - 30 * 86400000),
      timezone = query.timezone ?? 'Asia/Kolkata';
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      throw denied(422, 'INVALID_FILTER', 'Invalid time zone.');
    }
    if (+to <= +from || to - from > 366 * 86400000)
      throw denied(422, 'INVALID_FILTER', 'Choose a date range up to 366 days.');
    const range = { $gte: from, $lt: to };
    const [
      activeVerifiedStudents,
      listingsByStatus,
      ordersByStatus,
      reportsByStatus,
      newVerifiedStudents,
      newListings,
      newOrders,
      completedOrders,
      expiredReservations,
      newReports,
      accepted,
      failedAttemptCount,
      offlineAcknowledgedCount,
    ] = await Promise.all([
      User.countDocuments({ role: 'student', status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } }),
      counts(Listing),
      counts(Order),
      counts(Report),
      User.countDocuments({ role: 'student', emailVerifiedAt: range }),
      Listing.countDocuments({ createdAt: range }),
      Order.countDocuments({ createdAt: range }),
      Order.countDocuments({ completedAt: range }),
      Order.countDocuments({ expiredAt: range }),
      Report.countDocuments({ createdAt: range }),
      Attempt.aggregate([
        { $match: { acceptedForOrder: true, verifiedAt: range } },
        { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$acceptedAmountMinor' } } },
      ]),
      Attempt.countDocuments({ firstFailedAt: range }),
      Order.countDocuments({
        $expr: {
          $and: [
            { $gte: [{ $max: ['$offline.buyerPaidAt', '$offline.sellerReceivedAt'] }, from] },
            { $lt: [{ $max: ['$offline.buyerPaidAt', '$offline.sellerReceivedAt'] }, to] },
          ],
        },
        'offline.buyerPaidAt': { $type: 'date' },
        'offline.sellerReceivedAt': { $type: 'date' },
      }),
    ]);
    send(res, {
      range: { from, to, timezone },
      daily:await dailyActivity(from,to,timezone),
      snapshot: { activeVerifiedStudents, listingsByStatus:{...Object.fromEntries(Listing.schema.path('status').enumValues.map(v=>[v,0])),...listingsByStatus}, ordersByStatus:{...Object.fromEntries(Order.schema.path('status').enumValues.map(v=>[v,0])),...ordersByStatus}, reportsByStatus:{...Object.fromEntries(Report.schema.path('status').enumValues.map(v=>[v,0])),...reportsByStatus} },
      period: {
        newVerifiedStudents,
        newListings,
        newOrders,
        completedOrders,
        expiredReservations,
        newReports,
        testPayments: {
          mode: 'TEST',
          acceptedCount: accepted[0]?.count ?? 0,
          acceptedAmountMinor: accepted[0]?.amount ?? 0,
          failedAttemptCount,
          reviewCount:await reviewEvents(from,to),
          currency: 'INR',
        },
        offlineAcknowledgedCount,
      },
    });
  });
  router.get('/me/dashboard', async (req, res) => {
    const meId = String(req.actor._id);
    const [
      unreadRows,
      buyingCounts,
      wishlistCount,
      listingCounts,
      sellingCounts,
      activeBuying,
      activeSelling,
      unreadNotifications,
    ] = await Promise.all([
      Conversation.aggregate([
        { $match: { participantIds: req.actor._id } },
        {
          $project: {
            cursor: { $ifNull: [{ $getField: { field: meId, input: '$readCursors' } }, 0] },
          },
        },
        {
          $lookup: {
            from: Message.collection.name,
            let: { cid: '$_id', cursor: '$cursor' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$conversationId', '$$cid'] },
                      { $ne: ['$senderId', req.actor._id] },
                      { $eq: ['$status', 'VISIBLE'] },
                      { $gt: ['$sequence', '$$cursor'] },
                    ],
                  },
                },
              },
              { $limit: 1 },
              { $project: { _id: 1 } },
            ],
            as: 'unread',
          },
        },
        { $match: { 'unread.0': { $exists: true } } },
        { $count: 'count' },
      ]),
      counts(Order, { buyerId: req.actor._id }),
      Wish.countDocuments({ userId: req.actor._id }),
      counts(Listing, { sellerId: req.actor._id }),
      counts(Order, { sellerId: req.actor._id }),
      Order.find({ status: { $in: ['RESERVED', 'CONFIRMED', 'REVIEW_REQUIRED'] }, buyerId: req.actor._id })
        .sort({ updatedAt: -1, _id: -1 })
        .limit(5)
        .select('status amountMinor paymentMethod paymentStatus itemSnapshot.title updatedAt reservation.expiresAt'),
      Order.find({ status: { $in: ['RESERVED', 'CONFIRMED', 'REVIEW_REQUIRED'] }, sellerId: req.actor._id })
        .sort({ updatedAt: -1, _id: -1 })
        .limit(5)
        .select('status amountMinor paymentMethod paymentStatus itemSnapshot.title updatedAt reservation.expiresAt'),
      Notification.countDocuments({ userId: req.actor.id, readAt: null }),
    ]);
    const mapOrder = (o) => ({
      id: o.id,
      title: o.itemSnapshot?.title,
      status: o.status,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      amountMinor: o.amountMinor,
      reservationExpiresAt: o.reservation?.expiresAt,
      updatedAt: o.updatedAt,
    });
    send(res, {
      buying: {
        countByStatus: buyingCounts,
        wishlistCount,
        activeOrders: activeBuying.map(mapOrder),
      },
      selling: {
        listingCountByStatus: listingCounts,
        orderCountByStatus: sellingCounts,
        activeOrders: activeSelling.map(mapOrder),
      },
      unreadNotifications,
      unreadConversations: unreadRows[0]?.count ?? 0,
    });
  });
  router.get('/admin/categories', async (req, res) =>
    send(
      res,
      (await Category.find().sort('sortOrder')).map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        sortOrder: c.sortOrder,
        enabled: c.enabled,
        version: c.__v,
      })),
    ),
  );
  for (const creating of [false, true])
    router[creating ? 'post' : 'patch'](
      creating ? '/admin/categories' : '/admin/categories/:id',
      async (req, res) => {
        const fields = {
          name: z.string().trim().min(1).max(80),
          sortOrder: z.number().int().nonnegative(),
          enabled: z.boolean(),
        };
        const body = parse(
          z.strictObject({
            ...fields,
            ...(creating
              ? {
                  slug: z
                    .string()
                    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                    .max(60),
                }
              : { expectedVersion: version }),
            reason,
          }),
          req.body,
        );
        const result = await run(req, body, async (session) => {
          let c;
          if (creating) c = new Category({ slug: body.slug });
          else c = await Category.findOne({ _id: req.params.id, __v: body.expectedVersion }).session(session);
          if (!c) throw denied(409, 'VERSION_CONFLICT', 'Refresh category settings.');
          c.set({ name: body.name, sortOrder: body.sortOrder, enabled: body.enabled });
          if (!creating) c.increment();
          await c.save({ session });
          await Audit.create(
            [
              {
                actorId: req.actor.id,
                action: creating ? 'CREATE_CATEGORY' : 'UPDATE_CATEGORY',
                targetType: 'CATEGORY',
                targetId: c.id,
                reason: body.reason,
                correlationId: res.locals.meta.requestId,
              },
            ],
            { session },
          );
          return c._id;
        });
        const c = await Category.findById(result.id);
        send(
          res,
          {
            id: c.id,
            name: c.name,
            slug: c.slug,
            sortOrder: c.sortOrder,
            enabled: c.enabled,
            version: c.__v,
          },
          creating && !result.replayed ? 201 : 200,
        );
      },
    );
  router.get('/admin/orders', async (req, res) => {
    const query = parse(
      z.strictObject({
        status: z.enum(Order.schema.path('status').enumValues).optional(),
        paymentMethod: z.enum(['OFFLINE', 'ONLINE_TEST']).optional(),
        paymentStatus: z
          .enum([
            'OFFLINE_PENDING',
            'OFFLINE_BUYER_REPORTED',
            'OFFLINE_ACKNOWLEDGED',
            'OFFLINE_DISPUTED',
            'TEST_PENDING',
            'TEST_PROCESSING',
            'TEST_SUCCEEDED',
            'TEST_FAILED',
            'TEST_REVIEW_REQUIRED',
          ])
          .optional(),
        ...pageQuery,
      }),
      req.query,
    );
    const filter = {
      ...(query.status && { status: query.status }),
      ...(query.paymentMethod && { paymentMethod: query.paymentMethod }),
      ...(query.paymentStatus && { paymentStatus: query.paymentStatus }),
    };
    const total = await Order.countDocuments(filter);
    const rows = await Order.find(filter).sort({ _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit);
    send(
      res,
      rows.map((o) => ({
        id: o.id,
        title: o.itemSnapshot.title,
        status: o.status,
        paymentStatus: o.paymentStatus,
        holdsClaim: o.holdsClaim,
        version: o.version,
      })),
      200,
      pageMeta(query.page, query.limit, total),
    );
  });
  router.get('/admin/orders/:id/events', async (req, res) => {
    const { page, limit } = parse(z.strictObject({ ...pageQuery }), req.query);
    const filter = { orderId: req.params.id };
    const total = await OrderEvent.countDocuments(filter);
    const rows = await OrderEvent.find(filter)
      .sort({ _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    send(
      res,
      rows.map((e) => ({
        id: e.id,
        eventType: e.eventType,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        createdAt: e.createdAt,
      })),
      200,
      pageMeta(page, limit, total),
    );
  });
  router.get('/admin/payment-events', async (req, res) => {
    const { state, eventType, page, limit } = parse(
      z.strictObject({
        state: z
          .enum(['RECEIVED', 'PROCESSING', 'PROCESSED', 'RETRYABLE', 'REVIEW_REQUIRED', 'IGNORED'])
          .optional(),
        eventType: z
          .enum([
            'payment.authorized',
            'payment.captured',
            'payment.failed',
            'order.paid',
            'refund.processed',
          ])
          .optional(),
        ...pageQuery,
      }),
      req.query,
    );
    const filter = {
      ...(state && { state }),
      ...(eventType && { eventType }),
    };
    const total = await Inbox.countDocuments(filter);
    const rows = await Inbox.find(filter)
      .sort({ _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    send(
      res,
      rows.map((e) => ({
        id: e.id,
        eventType: e.eventType,
        state: e.state,
        attemptCount: e.attemptCount,
        createdAt: e.createdAt,
      })),
      200,
      pageMeta(page, limit, total),
    );
  });
  router.get('/admin/orders/:id', async (req, res) => {
    const o = await Order.findById(req.params.id);
    if (!o) throw missing();
    send(res, {
      ...(await orderDTO(o, req.actor)),
      permittedActions: [],
      holdsClaim: o.holdsClaim,
      reviewReason: o.reviewReason,
    });
  });
  router.post('/admin/orders/:id/resolve-review', async (req, res) => {
    const body = parse(
      z.strictObject({
        expectedVersion: version,
        decision: z.enum(['CANCEL_ORDER', 'COMPLETE_ORDER', 'RETURN_TO_CONFIRMED']),
        reason,
      }),
      req.body,
    );
    const r = await run(req, body, (s) =>
      resolveOrder(req.actor, req.params.id, body, s, res.locals.meta.requestId),
    );
    const o = await Order.findById(r.id);
    send(res, { ...(await orderDTO(o, req.actor)), permittedActions: [], holdsClaim: o.holdsClaim });
  });
  router.get('/admin/payment-events/:id', async (req, res) => {
    const e = await Inbox.findById(req.params.id);
    if (!e) throw missing();
    send(res, {
      id: e.id,
      eventType: e.eventType,
      state: e.state,
      attemptCount: e.attemptCount,
      createdAt: e.createdAt,
      nextAttemptAt: e.nextAttemptAt,
    });
  });
  for (const path of ['orders', 'payment-events'])
    router.post(`/admin/${path}/:id/reconcile`, async (req, res) => {
      const body = parse(z.strictObject({ reason }), req.body);
      await run(req, body, (s) =>
        queueReconciliation(
          req.actor,
          req.params.id,
          body,
          s,
          res.locals.meta.requestId,
          path === 'payment-events',
        ),
      );
      send(res, { queued: true }, 202);
    });
  return router;
}
