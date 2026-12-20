import { Order } from '../orders/models.js';
import { Checkout, Attempt, Inbox } from '../payments/models.js';
import { Audit, Listing } from '../listings/models.js';
import { User } from '../auth/models.js';
import { Category } from '../../database.js';
import { recordOrder, release } from '../orders/service.js';
import { conflict, missing } from '../listings/service.js';

export async function resolveOrder(actor, id, input, session, requestId) {
  const order = await Order.findById(id).session(session);
  if (!order) throw missing();
  if (order.status !== 'REVIEW_REQUIRED' || order.version !== input.expectedVersion) throw conflict();
  const item = await Listing.findById(order.listingId).session(session);
  const held = order.holdsClaim && item?.claimOrderId?.equals(order._id) && !item.soldOrderId;
  if (order.holdsClaim && !held) throw conflict();
  const online = order.paymentMethod === 'ONLINE_TEST';
  if (input.decision === 'CANCEL_ORDER') {
    if (held) {
      if (online) {
        const c = await Checkout.findOne({ orderId: id }).session(session);
        if (c && c.state !== 'CLOSED') throw conflict();
      }
      await release(order, item, false, session, { reconciled: true });
    } else {
      order.status = 'CANCELLED';
      order.cancelledAt = new Date();
    }
  } else {
    if (
      !held ||
      item.status !== 'RESERVED' ||
      item.approvedRevision !== item.contentRevision ||
      !(await Category.exists({ _id: item.categoryId, enabled: true }).session(session))
    )
      throw conflict();
    for (const uid of [order.buyerId, order.sellerId])
      if (
        !(await User.findOneAndUpdate(
          { _id: uid, status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } },
          { $inc: { eligibilityVersion: 1 } },
          { session },
        ))
      )
        throw conflict();
    if (online) {
      const paid = await Attempt.findOne({
        _id: order.acceptedPaymentAttemptId,
        orderId: id,
        status: 'SUCCEEDED',
        acceptedForOrder: true,
        amountRefundedMinor: 0,
      }).session(session);
      if (!paid || order.paymentStatus !== 'TEST_SUCCEEDED') throw conflict();
    } else {
      if (!order.offline.arrangementConfirmedAt) throw conflict();
      order.paymentStatus =
        order.offline.buyerPaidAt && order.offline.sellerReceivedAt
          ? 'OFFLINE_ACKNOWLEDGED'
          : order.offline.buyerPaidAt
            ? 'OFFLINE_BUYER_REPORTED'
            : 'OFFLINE_PENDING';
    }
    if (input.decision === 'COMPLETE_ORDER') {
      if (
        !order.handoff.buyerReceivedAt ||
        !order.handoff.sellerHandedOverAt ||
        !['OFFLINE_ACKNOWLEDGED', 'TEST_SUCCEEDED'].includes(order.paymentStatus)
      )
        throw conflict();
      item.status = 'SOLD';
      item.soldOrderId = order._id;
      item.claimOrderId = undefined;
      item.version++;
      await item.save({ session });
      order.status = 'COMPLETED';
      order.completedAt = new Date();
      order.holdsClaim = false;
    } else {
      order.status = 'CONFIRMED';
      order.confirmedAt ??= new Date();
    }
  }
  order.version++;
  await order.save({ session });
  await recordOrder(order, actor, 'REVIEW_RESOLVED', 'REVIEW_REQUIRED', session);
  await Audit.create(
    [
      {
        actorId: actor.id,
        action: input.decision,
        targetType: 'ORDER',
        targetId: id,
        reason: input.reason,
        before: 'REVIEW_REQUIRED',
        after: order.status,
        correlationId: requestId,
      },
    ],
    { session },
  );
  return order._id;
}
export async function queueReconciliation(actor, id, body, session, requestId, isEvent = false) {
  if (isEvent) {
    if (
      !(await Inbox.findOneAndUpdate(
        { _id: id, state: { $in: ['RECEIVED', 'RETRYABLE', 'REVIEW_REQUIRED'] } },
        { state: 'RETRYABLE', nextAttemptAt: new Date() },
        { session },
      ))
    )
      throw conflict();
  } else {
    if (!(await Order.exists({ _id: id, paymentMethod: 'ONLINE_TEST' }).session(session))) throw missing();
    if (
      !(await Checkout.findOneAndUpdate(
        { orderId: id, state: { $in: ['READY', 'CREATING', 'UNCERTAIN'] } },
        { nextCheckAt: new Date() },
        { session },
      ))
    )
      throw conflict();
  }
  await Audit.create(
    [
      {
        actorId: actor.id,
        action: 'REQUEST_RECONCILIATION',
        targetType: isEvent ? 'PAYMENT_EVENT' : 'ORDER',
        targetId: id,
        reason: body.reason,
        correlationId: requestId,
      },
    ],
    { session },
  );
  return id;
}
