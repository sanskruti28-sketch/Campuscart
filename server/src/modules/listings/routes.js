import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import multer from 'multer';
import mongoose from 'mongoose';
import { Listing, Wish } from './models.js';
import { Category } from '../../database.js';
import { User } from '../auth/models.js';
import { denied } from '../auth/service.js';
import { attach, clearAvatar, scheduleCleanup } from './media.js';
import { command, currentListing, project, projectMany, mutateListing, missing, editable, revise } from './service.js';
import { self } from '../auth/models.js';
import { Order } from '../orders/models.js';
import { Conversation } from '../messaging/models.js';
import { Report } from '../admin/models.js';
import { Review } from './models.js';
import { pageQuery, pageMeta } from '../../lib/pagination.js';
const id = z.string().regex(/^[a-f0-9]{24}$/);
const version = z.number().int().nonnegative();
const condition = z.enum(['LIKE_NEW', 'GOOD', 'FAIR', 'POOR']);
const fields = {
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(3000).optional(),
  categoryId: id.optional(),
  condition: condition.optional(),
  priceMinor: z.number().int().positive().safe().optional(),
};
function parsed(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) throw denied(422, 'VALIDATION_ERROR', 'Invalid request fields.');
  return result.data;
}
export function listingRoutes(service, config, provider) {
  const router = Router();
  const auth = (role) => async (req, res, next) => {
    const { user } = await service.authenticate(
      /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1],
    );
    if (role && user.role !== role)
      throw denied(403, 'FORBIDDEN', 'This action is not available to your account.');
    req.actor = user;
    next();
  };
  const student = auth('student'),
    admin = auth('admin');
  const send = (res, data, status = 200, meta = {}) =>
    res.status(status).json({ success: true, data, meta: { ...res.locals.meta, ...meta } });
  router.param('id', (req, res, next, value) => (id.safeParse(value).success ? next() : next(missing())));
  router.get('/categories', async (req, res) =>
    send(
      res,
      (await Category.find({ enabled: true }).sort('sortOrder')).map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        sortOrder: c.sortOrder,
      })),
    ),
  );
  const browse = (scope) => async (req, res) => {
    const catalog = scope === 'market' || scope === 'guest';
    const query = parsed(
      z.strictObject({
        q: z.string().max(100).optional(),
        categoryId: id.optional(),
        condition: condition.optional(),
        minPriceMinor: z.coerce.number().int().nonnegative().optional(),
        maxPriceMinor: z.coerce.number().int().nonnegative().optional(),
        sort: z.enum(['newest', 'oldest', 'price_asc', 'price_desc']).default('newest'),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        ...(!catalog && {
          status: z
            .enum([
              'ACTIVE',
              'DRAFT',
              'REJECTED',
              'PENDING_REVIEW',
              'WITHDRAWN',
              'RESERVED',
              'REMOVED',
              'SOLD',
            ])
            .optional(),
        }),
      }),
      req.query,
    );
    if (query.minPriceMinor > query.maxPriceMinor)
      throw denied(422, 'INVALID_FILTER', 'Check the price range.');
    const filter = {};
    if (catalog) {
      filter.status = 'ACTIVE';
      filter.$expr = { $eq: ['$approvedRevision', '$contentRevision'] };
    } else if (query.status) filter.status = query.status;
    if (scope === 'owner') filter.sellerId = req.actor._id;
    if (query.q?.trim()) filter.$text = { $search: query.q.trim() };
    if (query.categoryId) filter.categoryId = new mongoose.Types.ObjectId(query.categoryId);
    if (query.condition) filter.condition = query.condition;
    if (query.minPriceMinor !== undefined || query.maxPriceMinor !== undefined)
      filter.priceMinor = {
        ...(query.minPriceMinor !== undefined && { $gte: query.minPriceMinor }),
        ...(query.maxPriceMinor !== undefined && { $lte: query.maxPriceMinor }),
      };
    const sortField = query.sort.startsWith('price')
      ? 'priceMinor'
      : catalog
        ? 'publishedAt'
        : 'updatedAt';
    const dir = ['oldest', 'price_asc'].includes(query.sort) ? 1 : -1;
    const pipeline = [{ $match: filter }];
    if (catalog)
      pipeline.push(
        {
          $lookup: {
            from: User.collection.name,
            localField: 'sellerId',
            foreignField: '_id',
            as: 'owner',
            pipeline: [
              { $match: { status: 'ACTIVE', role: 'student', emailVerifiedAt: { $type: 'date' } } },
              { $project: { _id: 1 } },
            ],
          },
        },
        {
          $lookup: {
            from: Category.collection.name,
            localField: 'categoryId',
            foreignField: '_id',
            as: 'category',
            pipeline: [{ $match: { enabled: true } }, { $project: { _id: 1 } }],
          },
        },
        { $match: { 'owner.0': { $exists: true }, 'category.0': { $exists: true } } },
      );
    const [result] = await Listing.aggregate([
      ...pipeline,
      {
        $facet: {
          rows: [
            { $sort: { [sortField]: dir, _id: dir } },
            { $skip: (query.page - 1) * query.limit },
            { $limit: query.limit },
          ],
          total: [{ $count: 'count' }],
        },
      },
    ]);
    const total = result.total[0]?.count ?? 0;
    send(
      res,
      await projectMany(req.actor, result.rows.map((row) => Listing.hydrate(row))),
      200,
      {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
        hasMore: query.page * query.limit < total,
      },
    );
  };
  router.get('/listings', student, browse('market'));
  router.get('/catalog', browse('guest'));
  router.get('/catalog/:id', async (req,res) =>
    send(res, await project(null, await currentListing(null, req.params.id)))
  );
  router.get('/media/catalog/:id/images/:index', async (req,res) => {
    const item = await currentListing(null, req.params.id);
    if (!/^[0-4]$/.test(req.params.index)) throw missing();
    res.setHeader('Cache-Control', 'public, max-age=300');
    await stream(req,res,item.images[Number(req.params.index)]);
  });
  router.get('/me/listings', student, browse('owner'));
  router.get('/admin/listings', admin, browse('admin'));
  for (const [path, access] of [
    ['/listings/:id', student],
    ['/admin/listings/:id', admin],
  ])
    router.get(path, access, async (req, res) =>
      send(res, await project(req.actor, await currentListing(req.actor, req.params.id))),
    );
  const mutation = (action, schema) => async (req, res) => {
    const body = parsed(
      z.strictObject(schema),
      action === 'withdraw' ? { expectedVersion: Number(req.query.expectedVersion) } : req.body,
    );
    const key =
      req.get('Idempotency-Key') ?? (action === 'withdraw' ? `withdraw-${body.expectedVersion}` : undefined);
    const result = await command(req.actor, `${action}:${req.params.id ?? ''}`, key, body, (session) =>
      mutateListing(req.actor, req.params.id, action, body, session, res.locals.meta.requestId),
    );
    send(
      res,
      await project(req.actor, await currentListing(req.actor, result.id)),
      action === 'create' && !result.replayed ? 201 : 200,
    );
  };
  const createLimit = rateLimit({
    windowMs: 3600000,
    limit: config?.rateLimits?.listingCreatePerHour ?? 10,
    keyGenerator: (req) => `${req.actor.id}:listing-create`,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many listings created. Try again later.')),
  });
  const uploadLimit = rateLimit({
    windowMs: 60000,
    limit: config?.rateLimits?.uploadPerMin ?? 10,
    keyGenerator: (req) => `${req.actor.id}:upload`,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res, next) => next(denied(429, 'RATE_LIMITED', 'Too many image uploads. Try again shortly.')),
  });
  router.post('/listings', student, createLimit, mutation('create', fields));
  router.patch('/listings/:id', student, mutation('edit', { ...fields, expectedVersion: version }));
  router.post('/listings/:id/submit', student, mutation('submit', { expectedVersion: version }));
  router.delete('/listings/:id', student, mutation('withdraw', { expectedVersion: version }));
  for (const action of ['approve', 'reject', 'remove'])
    router.post(
      `/admin/listings/:id/${action}`,
      admin,
      mutation(action, {
        expectedVersion: version,
        ...(action !== 'remove' && { contentRevision: version }),
        ...(action !== 'approve' && { reason: z.string().trim().min(1).max(500) }),
      }),
    );
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5242880, files: 1, fields: 1, parts: 2 },
  });
  router.put('/me/avatar', auth(), uploadLimit, upload.single('image'), async (req, res) =>
    send(res, self(await attach(req.actor, null, req.get('Idempotency-Key'), null, req.file, provider))),
  );
  router.delete('/me/avatar', auth(), async (req, res) => send(res, await clearAvatar(req.actor)));
  for (const [method, path] of [
    ['delete', '/listings/:id/images/:ref'],
    ['put', '/listings/:id/image-order'],
  ]) {
    router[method](path, student, async (req, res) => {
      const remove = method === 'delete';
      const body = remove
        ? {
            expectedVersion: parsed(z.coerce.number().int().nonnegative(), req.query.expectedVersion),
            ref: req.params.ref,
          }
        : parsed(
            z.strictObject({ expectedVersion: version, imagePublicIds: z.array(z.string().max(128)).max(5) }),
            req.body,
          );
      const result = await command(
        req.actor,
        `${path}:${req.params.id}`,
        req.get('Idempotency-Key') ??
          (remove ? `remove-${req.params.ref}-${body.expectedVersion}` : undefined),
        body,
        async (session) => {
          const item = await Listing.findOne({ _id: req.params.id, sellerId: req.actor.id }).session(session);
          if (!item) throw missing();
          editable(item, body.expectedVersion);
          if (remove) {
            const i = item.images.findIndex(
              (i) => Buffer.from(i.publicId).toString('base64url') === body.ref,
            );
            if (i === -1) throw missing();
            await scheduleCleanup(item.images[i].publicId, session);
            item.images.splice(i, 1);
          } else {
            const ids = body.imagePublicIds,
              byId = new Map(item.images.map((i) => [i.publicId, i.toObject()]));
            if (
              ids.length !== item.images.length ||
              new Set(ids).size !== ids.length ||
              ids.some((i) => !byId.has(i))
            )
              throw denied(422, 'INVALID_IMAGE_ORDER', 'Supply the current images exactly once each.');
            item.images = ids.map((i) => byId.get(i));
          }
          await revise(item, session);
          return item._id;
        },
      );
      send(res, await project(req.actor, await currentListing(req.actor, result.id)));
    });
  }
  async function stream(req, res, image) {
    if (!image?.publicId) throw missing();
    if (!provider) throw denied(503, 'MEDIA_UNAVAILABLE', 'Image provider unavailable.');
    res
      .type('image/webp')
      .send(
        await provider.read(
          image,
          parsed(z.enum(['thumbnail', 'display']).default('display'), req.query.size),
        ),
      );
  }
  router.get('/media/orders/:id/image', auth(), async (req, res) => {
    const o = await Order.findOne({
      _id: req.params.id,
      ...(req.actor.role !== 'admin' && { $or: [{ buyerId: req.actor.id }, { sellerId: req.actor.id }] }),
    });
    if (!o) throw missing();
    await stream(req, res, o.itemSnapshot.image);
  });
  router.get('/media/users/:id/avatar', auth(), async (req, res) => {
    const u = await User.findById(req.params.id);
    if (!u) throw missing();
    if (u.id !== req.actor.id && req.actor.role !== 'admin') {
      if (u.status !== 'ACTIVE') throw missing();
      if (
        !(await Conversation.exists({ participantIds: { $all: [req.actor.id, u.id] } })) &&
        !(await Order.exists({
          $or: [
            { buyerId: req.actor.id, sellerId: u.id },
            { buyerId: u.id, sellerId: req.actor.id },
          ],
        }))
      ) {
        const item = await Listing.findOne({
          sellerId: u.id,
          status: 'ACTIVE',
          $expr: { $eq: ['$approvedRevision', '$contentRevision'] },
        });
        if (!item) throw missing();
        await currentListing(req.actor, item.id);
      }
    }
    await stream(req, res, u.avatar);
  });
  router.get('/admin/reports/:id/media/:ref', admin, async (req, res) => {
    const r = await Report.findById(req.params.id);
    const image = r?.evidenceImages.find(
      (i) => Buffer.from(i.publicId).toString('base64url') === req.params.ref,
    );
    await stream(req, res, image);
  });
  for (const [path, access] of [
    ['/me/listings/:id/reviews', student],
    ['/admin/listings/:id/reviews', admin],
  ])
    router.get(path, access, async (req, res) => {
      const item = await currentListing(req.actor, req.params.id);
      if (req.actor.role !== 'admin' && !item.sellerId.equals(req.actor._id)) throw missing();
      const { page, limit } = parsed(z.strictObject({ ...pageQuery }), req.query);
      const total = await Review.countDocuments({ listingId: item.id });
      send(
        res,
        (
          await Review.find({ listingId: item.id })
            .sort({ _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
        ).map((r) => ({
          id: r.id,
          contentRevision: r.contentRevision,
          action: r.action,
          reason: r.reason,
          createdAt: r.createdAt,
        })),
        200,
        pageMeta(page, limit, total),
      );
    });
  router.post(
    '/listings/:id/images',
    student,
    uploadLimit,
    async (req, res, next) => {
      if (!/^[\w-]{8,128}$/.test(req.get('Idempotency-Key') ?? ''))
        throw denied(422, 'INVALID_UPLOAD', 'Select an image and supply a request key.');
      const item = await currentListing(req.actor, req.params.id);
      if (!item.sellerId.equals(req.actor._id)) throw missing();
      next();
    },
    upload.single('image'),
    async (req, res) =>
      send(
        res,
        await project(
          req.actor,
          await attach(
            req.actor,
            req.params.id,
            req.get('Idempotency-Key'),
            parsed(z.coerce.number().int().nonnegative(), req.body.expectedVersion),
            req.file,
            provider,
          ),
        ),
        201,
      ),
  );
  router.get('/media/listings/:id/images/:ref', auth(), async (req, res) => {
    const item = await currentListing(req.actor, req.params.id);
    const image = item.images.find((i) => Buffer.from(i.publicId).toString('base64url') === req.params.ref);
    if (!image) throw missing();
    if (!provider) throw denied(503, 'MEDIA_UNAVAILABLE', 'Private image storage unavailable.');
    res
      .type('image/webp')
      .send(
        await provider.read(
          image,
          parsed(z.enum(['thumbnail', 'display']).default('display'), req.query.size),
        ),
      );
  });
  router.get('/listings/:id/contact', student, async (req, res) => {
    const item = await currentListing(req.actor, req.params.id);
    if (item.sellerId.equals(req.actor._id)) return send(res, {});
    const seller = await User.findOne({ _id: item.sellerId, status: 'ACTIVE' });
    send(res, {
      ...(seller?.contact.emailContactEnabled && { email: seller.email }),
      ...(seller?.contact.whatsappEnabled && { whatsappNumber: seller.contact.whatsappNumber }),
    });
  });
  router.put('/me/wishlist/:id', student, async (req, res) => {
    const item = await currentListing(req.actor, req.params.id);
    if (item.status !== 'ACTIVE') throw missing();
    const r = await Wish.updateOne(
      { userId: req.actor.id, listingId: item.id },
      { $setOnInsert: { listingId: item.id } },
      { upsert: true },
    );
    send(res, { listingId: item.id, saved: true }, r.upsertedCount ? 201 : 200);
  });
  router.delete('/me/wishlist/:id', student, async (req, res) => {
    await Wish.deleteOne({ userId: req.actor.id, listingId: req.params.id });
    send(res, { listingId: req.params.id, saved: false });
  });
  router.get('/me/wishlist', student, async (req, res) => {
    const { page, limit } = parsed(z.strictObject({ ...pageQuery }), req.query);
    const filter = { userId: req.actor.id };
    const total = await Wish.countDocuments(filter);
    const entries = await Wish.find(filter)
      .sort({ _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    const listingIds = entries.map((e) => e.listingId);
    const items = listingIds.length
      ? await Listing.find({ _id: { $in: listingIds }, status: 'ACTIVE' })
      : [];
    const approved = items.filter((item) => item.approvedRevision === item.contentRevision);
    const sellerIds = [...new Set(approved.map((i) => String(i.sellerId)))];
    const categoryIds = [...new Set(approved.map((i) => String(i.categoryId)))];
    const [activeSellers, enabledCategories] = await Promise.all([
      sellerIds.length
        ? User.find({ _id: { $in: sellerIds }, status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } }).select('_id')
        : [],
      categoryIds.length
        ? Category.find({ _id: { $in: categoryIds }, enabled: true }).select('_id')
        : [],
    ]);
    const okSellers = new Set(activeSellers.map((s) => s.id));
    const okCategories = new Set(enabledCategories.map((c) => c.id));
    const visible = approved.filter(
      (item) => okSellers.has(String(item.sellerId)) && okCategories.has(String(item.categoryId)),
    );
    const projected = await projectMany(req.actor, visible);
    const byId = new Map(projected.map((p) => [p.id, p]));
    send(
      res,
      entries.map((e) => {
        const listing = byId.get(String(e.listingId));
        return listing
          ? { listingId: e.listingId, availability: 'AVAILABLE', listing }
          : { listingId: e.listingId, availability: 'UNAVAILABLE' };
      }),
      200,
      pageMeta(page, limit, total),
    );
  });
  return router;
}
