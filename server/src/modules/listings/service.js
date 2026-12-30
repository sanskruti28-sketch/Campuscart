import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { Listing, Review, Wish, Receipt, Audit } from './models.js';
import { User } from '../auth/models.js';
import { denied } from '../auth/service.js';
import { Category } from '../../database.js';
import { enqueue } from '../../lib/outbox.js';
import { enqueueEmail } from '../../lib/emailOutbox.js';
import { Order } from '../orders/models.js';
import { recordOrder } from '../orders/service.js';

export const missing = () => denied(404, 'NOT_FOUND', 'Resource not found.');
export const conflict = () => denied(409, 'VERSION_CONFLICT', 'The item changed. Refresh before continuing.');
export async function command(actor, operation, key, body, fn) {
  if (!/^[\w-]{8,128}$/.test(key ?? ''))
    throw denied(400, 'MISSING_IDEMPOTENCY_KEY', 'A stable request key is required.');
  const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return mongoose.connection.transaction(async (session) => {
    const guard = await User.findOneAndUpdate(
      { _id: actor.id, status: 'ACTIVE', role: actor.role, authVersion: actor.authVersion },
      { $inc: { eligibilityVersion: 1 } },
      { session },
    );
    if (!guard) throw denied(403, 'ACCOUNT_RESTRICTED', 'Account is unavailable.');
    const filter = { actorId: actor.id, operation, key };
    const prior = await Receipt.findOne(filter).session(session);
    if (prior) {
      if (prior.digest !== digest)
        throw denied(409, 'IDEMPOTENCY_CONFLICT', 'This key was used for another request.');
      return { id: prior.resourceId, replayed: true };
    }
    const id = await fn(session);
    await Receipt.create([{ ...filter, digest, resourceId: id }], { session });
    return { id, replayed: false };
  });
}
export async function currentListing(actor, id, session = null) {
  const item = await Listing.findById(id).session(session);
  if (!item) throw missing();
  if (actor && (actor.role === 'admin' || item.sellerId.equals(actor._id))) return item;
  if (item.status !== 'ACTIVE' || item.approvedRevision !== item.contentRevision) throw missing();
  if (
    !(await User.exists({ _id: item.sellerId, status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } }).session(
      session,
    )) ||
    !(await Category.exists({ _id: item.categoryId, enabled: true }).session(session))
  )
    throw missing();
  return item;
}
function formatListing(actor, item, { categoryMap, sellerMap, wishSet, reviewMap }) {
  if (!actor) {
    const category = item.categoryId && categoryMap.get(String(item.categoryId));
    const images = item.images.map((_, index) => ({
      secureUrl: `/api/v1/media/catalog/${item.id}/images/${index}`,
    }));
    return {
      id: item.id,
      title: item.title,
      description: item.description,
      condition: item.condition,
      category: category && { id: category.id, name: category.name, slug: category.slug },
      priceMinor: item.priceMinor,
      currency: item.currency,
      status: item.status,
      images,
      thumbnailUrl: images[0]?.secureUrl,
    };
  }
  const owner = item.sellerId.equals(actor._id),
    privileged = owner || actor.role === 'admin';
  const category = item.categoryId && categoryMap.get(String(item.categoryId));
  const sellerName = sellerMap.get(String(item.sellerId));
  const images = item.images.map((i) => ({
    publicId: i.publicId,
    width: i.width,
    height: i.height,
    secureUrl:
      i.secureUrl ??
      `/api/v1/media/listings/${item.id}/images/${Buffer.from(i.publicId).toString('base64url')}`,
  }));
  const moderation = privileged ? reviewMap.get(String(item._id)) : null;
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    category: category && { id: category.id, slug: category.slug, name: category.name },
    condition: item.condition,
    priceMinor: item.priceMinor,
    currency: 'INR',
    images,
    thumbnailUrl: images[0]?.secureUrl,
    status: item.status,
    seller: { id: item.sellerId, name: sellerName },
    contentRevision: item.contentRevision,
    publishedAt: item.publishedAt,
    updatedAt: item.updatedAt,
    viewer: {
      isOwner: owner,
      isWishlisted: wishSet.has(String(item._id)),
      canReserve: !owner && actor.role === 'student' && item.status === 'ACTIVE',
    },
    ...(privileged && {
      version: item.version,
      claimOrderId: item.claimOrderId?.toString() ?? null,
      soldOrderId: item.soldOrderId?.toString() ?? null,
      moderation: moderation
        ? {
            action: moderation.action,
            reason: moderation.reason,
            contentRevision: moderation.contentRevision,
            createdAt: moderation.createdAt,
          }
        : null,
    }),
  };
}
export async function projectMany(actor, items) {
  if (!items.length) return [];
  const categoryIds = [...new Set(items.map((i) => i.categoryId && String(i.categoryId)).filter(Boolean))];
  const categories = categoryIds.length
    ? await Category.find({ _id: { $in: categoryIds } }).select('name slug')
    : [];
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  if (!actor)
    return items.map((item) =>
      formatListing(null, item, { categoryMap, sellerMap: new Map(), wishSet: new Set(), reviewMap: new Map() }),
    );
  const sellerIds = [...new Set(items.map((i) => String(i.sellerId)))];
  const listingIds = items.map((i) => i._id);
  const privilegedIds = items
    .filter((i) => actor.role === 'admin' || i.sellerId.equals(actor._id))
    .map((i) => i._id);
  const [sellers, wishes, reviews] = await Promise.all([
    User.find({ _id: { $in: sellerIds } }).select('name'),
    Wish.find({ userId: actor.id, listingId: { $in: listingIds } }).select('listingId'),
    privilegedIds.length
      ? Review.aggregate([
          { $match: { listingId: { $in: privilegedIds } } },
          { $sort: { _id: -1 } },
          { $group: { _id: '$listingId', doc: { $first: '$$ROOT' } } },
        ])
      : [],
  ]);
  const sellerMap = new Map(sellers.map((s) => [s.id, s.name]));
  const wishSet = new Set(wishes.map((w) => String(w.listingId)));
  const reviewMap = new Map(reviews.map((r) => [String(r._id), r.doc]));
  return items.map((item) => formatListing(actor, item, { categoryMap, sellerMap, wishSet, reviewMap }));
}
export async function project(actor, item) {
  return (await projectMany(actor, [item]))[0];
}
export async function validContent(item, session) {
  if (
    !item.title ||
    !item.description ||
    !item.priceMinor ||
    !item.condition ||
    !item.images.length ||
    !(await Category.exists({ _id: item.categoryId, enabled: true }).session(session))
  )
    throw denied(
      422,
      'INCOMPLETE_LISTING',
      'Add a title, description, category, condition, positive price and at least one image.',
    );
}
export function editable(item, version) {
  if (
    !['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'ACTIVE'].includes(item.status) ||
    item.claimOrderId ||
    item.soldOrderId ||
    item.version !== version
  )
    throw conflict();
}
export async function revise(item, session) {
  if (['ACTIVE', 'PENDING_REVIEW'].includes(item.status)) {
    await validContent(item, session);
    item.status = 'PENDING_REVIEW';
  }
  item.approvedRevision = undefined;
  item.contentRevision++;
  item.version++;
  await item.save({ session });
}
export async function mutateListing(actor, id, action, body, session, requestId) {
  let item;
  if (action === 'create') {
    item = new Listing({ ...body, sellerId: actor.id });
    if (body.categoryId && !(await Category.exists({ _id: body.categoryId, enabled: true }).session(session)))
      throw missing();
    await item.save({ session });
    return item._id;
  }
  item = await currentListing(actor, id, session);
  const previousStatus = item.status;
  if (actor.role === 'student') {
    if (!item.sellerId.equals(actor._id)) throw missing();
    editable(item, body.expectedVersion);
    if (action === 'edit') {
      const changes = { ...body };
      delete changes.expectedVersion;
      if (
        changes.categoryId &&
        !(await Category.exists({ _id: changes.categoryId, enabled: true }).session(session))
      )
        throw missing();
      item.set(changes);
      await revise(item, session);
      return item._id;
    }
    if (action === 'submit') {
      if (!['DRAFT', 'REJECTED', 'PENDING_REVIEW'].includes(item.status)) throw conflict();
      await validContent(item, session);
      item.status = 'PENDING_REVIEW';
    } else if (action === 'withdraw') item.status = 'WITHDRAWN';
    else throw missing();
  } else {
    if (
      item.version !== body.expectedVersion ||
      (action !== 'remove' &&
        (item.status !== 'PENDING_REVIEW' || item.contentRevision !== body.contentRevision))
    )
      throw conflict();
    if (action === 'approve') {
      await validContent(item, session);
      if (
        !(await User.findOneAndUpdate(
          { _id: item.sellerId, status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } },
          { $inc: { eligibilityVersion: 1 } },
          { session },
        ))
      )
        throw conflict();
      item.approvedRevision = item.contentRevision;
      item.publishedAt = new Date();
      item.status = 'ACTIVE';
    } else if (action === 'reject') item.status = 'REJECTED';
    else if (action === 'remove') {
      if (!['ACTIVE', 'RESERVED', 'SOLD'].includes(item.status)) throw conflict();
      item.status = 'REMOVED';
      if (item.claimOrderId) {
        const order = await Order.findOne({
          _id: item.claimOrderId,
          listingId: item.id,
          holdsClaim: true,
        }).session(session);
        if (!order) throw conflict();
        const from = order.status;
        order.status = 'REVIEW_REQUIRED';
        order.reviewReason = 'LISTING_REMOVED';
        order.version++;
        await order.save({ session });
        await recordOrder(order, actor, 'LISTING_REMOVED', from, session);
      }
    } else throw conflict();
    item.reviewedAt = new Date();
    await Review.create(
      [
        {
          listingId: id,
          adminId: actor.id,
          action: action.toUpperCase(),
          contentRevision: item.contentRevision,
          reason: body.reason,
          previousStatus,
          resultingStatus: item.status,
        },
      ],
      { session },
    );
    await Audit.create(
      [
        {
          actorId: actor.id,
          action: action.toUpperCase(),
          targetType: 'LISTING',
          targetId: id,
          reason: body.reason,
          correlationId: requestId,
          before: previousStatus,
          after: item.status,
        },
      ],
      { session },
    );
    await enqueue(session, `review:${id}:${item.version}`, 'NOTICE', {
      userId: item.sellerId,
      type: 'LISTING_REVIEW',
      targetId: id,
      targetType: 'LISTING',
      title: `Listing ${action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'removed'}`,
      body:
        action === 'approve'
          ? 'Your listing passed review and is now published.'
          : action === 'reject'
            ? `Changes were requested: ${body.reason}`
            : 'Your listing was removed by moderation.',
    });
    await enqueueEmail(session, `email:review:${id}:${item.version}`, item.sellerId, 'LISTING_REVIEW', {
      listingId: id,
      title: item.title,
      action,
      status: item.status,
    });
  }
  item.version++;
  await item.save({ session });
  return item._id;
}
