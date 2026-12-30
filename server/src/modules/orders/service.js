import mongoose from 'mongoose';
import { Order, OrderEvent } from './models.js';
import { Listing } from '../listings/models.js';
import { User } from '../auth/models.js';
import { Category } from '../../database.js';
import { enqueue } from '../../lib/outbox.js';
import { enqueueEmail } from '../../lib/emailOutbox.js';
import { denied } from '../auth/service.js';
import { missing, conflict } from '../listings/service.js';
import { Report } from '../admin/models.js';

export async function recordOrder(
  order,
  actor,
  type,
  previous,
  session,
  { sendEmail = true, sendNotice = true } = {},
) {
  const eventKey = `${type}:${order.version}`;
  await OrderEvent.create(
    [
      {
        orderId: order.id,
        actorId: actor?._id,
        actorType: actor ? actor.role.toUpperCase() : 'SYSTEM',
        eventType: type,
        eventKey,
        fromStatus: previous,
        toStatus: order.status,
        createdAt: new Date(),
      },
    ],
    { session },
  );
  if (!sendNotice && !sendEmail) return;
  for (const userId of [order.buyerId, order.sellerId]) {
    const eventBase = `${order.id}:${eventKey}:${userId}`;
    if (sendNotice)
      await enqueue(session, eventBase, 'NOTICE', {
        userId,
        targetType: 'ORDER',
        targetId: order.id,
        type: 'ORDER_UPDATED',
        title: `Order ${order.status.toLowerCase().replaceAll('_', ' ')}`,
        body: `"${order.itemSnapshot.title}" is now ${order.status.toLowerCase().replaceAll('_', ' ')}. Open the order for payment and handoff next steps.`,
      });
    if (sendEmail)
      await enqueueEmail(session, `email:${eventBase}`, userId, 'ORDER_UPDATE', {
        orderId: order.id,
        side: userId.equals(order.buyerId) ? 'buyer' : 'seller',
        title: order.itemSnapshot.title,
        status: order.status,
        previousStatus: previous,
        eventType: type,
        amountMinor: order.amountMinor,
        currency: order.currency,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        reservationExpiresAt: order.reservation?.expiresAt?.toISOString?.() ?? null,
      });
  }
}
export async function reserve(actor, input, session, config) {
  const item = await Listing.findOne({
    _id: input.listingId,
    status: 'ACTIVE',
    claimOrderId: null,
    soldOrderId: null,
  }).session(session);
  if (!item || item.contentRevision !== item.approvedRevision)
    throw denied(409, 'LISTING_UNAVAILABLE', 'This item is unavailable.');
  if (item.sellerId.equals(actor._id)) throw denied(403, 'SELF_PURCHASE_NOT_ALLOWED', 'You own this item.');
  if (item.priceMinor !== input.expectedPriceMinor || item.contentRevision !== input.expectedContentRevision)
    throw denied(409, 'PRICE_CHANGED', 'Review the updated listing before reserving.');
  if (
    input.paymentMethod === 'ONLINE_TEST' &&
    (!config.payments || item.priceMinor < 100 || item.priceMinor > config.payments.max)
  )
    throw denied(503, 'PAYMENT_UNAVAILABLE', 'Test checkout is unavailable for this item.');
  const seller = await User.findOneAndUpdate(
    { _id: item.sellerId, status: 'ACTIVE', role: 'student', emailVerifiedAt: { $type: 'date' } },
    { $inc: { eligibilityVersion: 1 } },
    { session },
  );
  const category = await Category.findOneAndUpdate(
    { _id: item.categoryId, enabled: true },
    { $inc: { eligibilityVersion: 1 } },
    { session },
  );
  if (!seller || !category) throw conflict();
  const now = new Date();
  const order = new Order({
    listingId: item.id,
    buyerId: actor.id,
    sellerId: seller.id,
    itemSnapshot: {
      title: item.title,
      condition: item.condition,
      categoryId: category.id,
      categoryName: category.name,
      image: item.images[0],
      priceMinor: item.priceMinor,
      currency: 'INR',
      contentRevision: item.contentRevision,
    },
    amountMinor: item.priceMinor,
    currency: 'INR',
    paymentMethod: input.paymentMethod,
    status: 'RESERVED',
    paymentStatus: input.paymentMethod === 'OFFLINE' ? 'OFFLINE_PENDING' : 'TEST_PENDING',
    holdsClaim: true,
    reservation: { reservedAt: now, expiresAt: new Date(+now + (config.reservationSeconds ?? 900) * 1000) },
  });
  item.status = 'RESERVED';
  item.claimOrderId = order._id;
  item.version++;
  await item.save({ session });
  await order.save({ session });
  await recordOrder(order, actor, 'RESERVED', null, session);
  return order._id;
}
export function partyFilter(actor, id) {
  return { _id: id, $or: [{ buyerId: actor.id }, { sellerId: actor.id }] };
}
export function available(order, actor) {
  const buyer = order.buyerId.equals(actor._id),
    actions = [];
  if (
    order.status === 'RESERVED' &&
    order.reservation.expiresAt > new Date() &&
    !order.reservation.closeRequestedAt
  ) {
    if (buyer) actions.push('cancel');
    if (!buyer && order.paymentMethod === 'OFFLINE') actions.push('offline/confirm-arrangement');
    if (buyer && order.paymentMethod === 'ONLINE_TEST') actions.push('payment/checkout');
  }
  if (order.status === 'CONFIRMED') {
    if (order.paymentMethod === 'OFFLINE') {
      if (buyer && !order.offline.buyerPaidAt) actions.push('offline/report-payment');
      if (!buyer && !order.offline.sellerReceivedAt) actions.push('offline/acknowledge-payment');
    }
    if (['OFFLINE_ACKNOWLEDGED', 'TEST_SUCCEEDED'].includes(order.paymentStatus)) {
      if (buyer && !order.handoff.buyerReceivedAt) actions.push('handoff/confirm-receipt');
      if (!buyer && !order.handoff.sellerHandedOverAt) actions.push('handoff/confirm-delivery');
    }
  }
  if (['CONFIRMED', 'RESERVED'].includes(order.status)) actions.push('request-review');
  return actions;
}
function formatOrderDTO(order, actor, peopleMap) {
  const summary = (id) => ({ id, name: peopleMap.get(String(id)) });
  const { title, condition, categoryName, categoryId, priceMinor, currency, contentRevision } =
    order.itemSnapshot;
  return {
    id: order.id,
    listingId: order.listingId,
    itemSnapshot: { title, condition, categoryName, categoryId, priceMinor, currency, contentRevision },
    buyer: summary(order.buyerId),
    seller: summary(order.sellerId),
    paymentMethod: order.paymentMethod,
    amountMinor: order.amountMinor,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    offline: order.offline,
    handoff: order.handoff,
    reservation: order.reservation,
    version: order.version,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    permittedActions: available(order, actor),
  };
}
export async function orderDTO(order, actor) {
  const people = await User.find({ _id: { $in: [order.buyerId, order.sellerId] } }).select('name');
  return formatOrderDTO(order, actor, new Map(people.map((p) => [p.id, p.name])));
}
export async function orderDTOs(orders, actor) {
  if (!orders.length) return [];
  const ids = [...new Set(orders.flatMap((o) => [String(o.buyerId), String(o.sellerId)]))];
  const people = await User.find({ _id: { $in: ids } }).select('name');
  const peopleMap = new Map(people.map((p) => [p.id, p.name]));
  return orders.map((order) => formatOrderDTO(order, actor, peopleMap));
}
export async function release(order, item, expired, session, { reconciled = false } = {}) {
  if (!order.holdsClaim || !item.claimOrderId?.equals(order._id)) throw conflict();
  if (!reconciled && order.paymentMethod === 'ONLINE_TEST' && order.paymentStatus !== 'TEST_PENDING') {
    order.status = 'REVIEW_REQUIRED';
    order.reviewReason = 'CHECKOUT_CLOSE_RECONCILIATION';
    return;
  }
  const seller = await User.exists({
    _id: item.sellerId,
    status: 'ACTIVE',
    emailVerifiedAt: { $type: 'date' },
  }).session(session);
  const category = await Category.exists({ _id: item.categoryId, enabled: true }).session(session);
  order.status = expired ? 'EXPIRED' : 'CANCELLED';
  order[expired ? 'expiredAt' : 'cancelledAt'] = new Date();
  order.holdsClaim = false;
  order.reservation.releasedAt = new Date();
  item.claimOrderId = undefined;
  if (item.status === 'RESERVED')
    item.status =
      seller && category && item.contentRevision === item.approvedRevision ? 'ACTIVE' : 'PENDING_REVIEW';
  item.version++;
  await item.save({ session });
}
export async function expireOne(id) {
  return mongoose.connection.transaction(async (session) => {
    const order = await Order.findOne({
      _id: id,
      status: 'RESERVED',
      'reservation.expiresAt': { $lte: new Date() },
      holdsClaim: true,
    }).session(session);
    if (!order) return;
    const item = await Listing.findById(order.listingId).session(session);
    order.reservation.closeRequestedAt = new Date();
    order.reservation.closeReason = 'EXPIRE';
    await release(order, item, true, session);
    order.version++;
    await order.save({ session });
    await recordOrder(order, null, 'RESERVATION_EXPIRED', 'RESERVED', session);
  });
}
export async function transition(actor, id, action, body, session) {
  const order = await Order.findOne(partyFilter(actor, id)).session(session);
  if (!order) throw missing();
  if (!available(order, actor).includes(action))
    throw denied(409, 'INVALID_STATE', 'Refresh the order to see available actions.');
  const previous = order.status;
  const item = await Listing.findOne({ _id: order.listingId, claimOrderId: order.id }).session(session);
  if (!item || !order.holdsClaim) throw conflict();
  const otherId = order.buyerId.equals(actor._id) ? order.sellerId : order.buyerId;
  if (
    action !== 'request-review' &&
    action !== 'cancel' &&
    !(await User.findOneAndUpdate(
      { _id: otherId, status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } },
      { $inc: { eligibilityVersion: 1 } },
      { session },
    ))
  )
    throw conflict();
  const now = new Date();
  switch (action) {
    case 'cancel':
      order.reservation.closeRequestedAt = now;
      order.reservation.closeReason = 'CANCEL';
      await release(order, item, false, session);
      break;
    case 'request-review':
      order.status = 'REVIEW_REQUIRED';
      order.reviewReason = body.reasonCode;
      if (order.paymentMethod === 'OFFLINE') order.paymentStatus = 'OFFLINE_DISPUTED';
      await Report.create(
        [
          {
            reporterId: actor.id,
            targetType: 'ORDER',
            targetId: id,
            reasonCode: 'ORDER_DISPUTE',
            description: body.description,
          },
        ],
        { session },
      );
      break;
    case 'offline/confirm-arrangement':
      order.status = 'CONFIRMED';
      order.offline.arrangementConfirmedAt = now;
      order.reservation.confirmedAt = now;
      order.confirmedAt = now;
      break;
    case 'offline/report-payment':
      order.offline.buyerPaidAt = now;
      order.paymentStatus = order.offline.sellerReceivedAt
        ? 'OFFLINE_ACKNOWLEDGED'
        : 'OFFLINE_BUYER_REPORTED';
      break;
    case 'offline/acknowledge-payment':
      order.offline.sellerReceivedAt = now;
      if (order.offline.buyerPaidAt) order.paymentStatus = 'OFFLINE_ACKNOWLEDGED';
      break;
    case 'handoff/confirm-receipt':
      order.handoff.buyerReceivedAt = now;
      break;
    case 'handoff/confirm-delivery':
      order.handoff.sellerHandedOverAt = now;
      break;
    default:
      throw missing();
  }
  if (
    order.status === 'CONFIRMED' &&
    order.handoff.sellerHandedOverAt &&
    order.handoff.buyerReceivedAt &&
    ['TEST_SUCCEEDED', 'OFFLINE_ACKNOWLEDGED'].includes(order.paymentStatus)
  ) {
    order.completedAt = now;
    order.status = 'COMPLETED';
    order.holdsClaim = false;
    item.claimOrderId = undefined;
    item.soldOrderId = order._id;
    item.status = 'SOLD';
    item.version++;
    await item.save({ session });
  }
  order.version++;
  await order.save({ session });
  await recordOrder(order, actor, action, previous, session);
  return order._id;
}
