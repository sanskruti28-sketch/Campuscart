import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Checkout, Attempt, Inbox } from './models.js';
import { Order } from '../orders/models.js';
import { Listing } from '../listings/models.js';
import { User } from '../auth/models.js';
import { Category } from '../../database.js';
import { recordOrder, release } from '../orders/service.js';
import { denied } from '../auth/service.js';
import { missing, conflict } from '../listings/service.js';
const tx = (fn) => mongoose.connection.transaction(fn);
const dateAfter = (ms) => new Date(Date.now() + ms);
export const processing = { state: 'PROCESSING', mode: 'TEST', pollAfterMs: 3000 };
const eligible = (o) =>
  o.status === 'RESERVED' &&
  o.paymentMethod === 'ONLINE_TEST' &&
  o.holdsClaim &&
  !o.reservation.closeRequestedAt &&
  o.reservation.expiresAt > new Date();
const matches = (c, p) =>
  p.receipt === c.merchantReference &&
  p.amount === c.expectedAmountMinor &&
  p.currency === 'INR' &&
  /^order_[\w]+$/.test(p.id);
export async function startCheckout(actor, id, provider, config) {
  if (!provider) throw denied(503, 'PAYMENT_UNAVAILABLE', 'Test checkout is not configured.');
  const owner = randomUUID();
  let checkout = await tx(async (session) => {
    const order = await Order.findOne({ _id: id, buyerId: actor.id }).session(session);
    if (!order) throw missing();
    if (!eligible(order)) throw conflict();
    if (
      !(await Listing.exists({ _id: order.listingId, status: 'RESERVED', claimOrderId: order.id }).session(
        session,
      ))
    )
      throw conflict();
    const current = await Checkout.findOne({ orderId: id }).session(session);
    if (current) return current;
    const [row] = await Checkout.create(
      [
        {
          orderId: id,
          expectedAmountMinor: order.amountMinor,
          merchantReference: `cc_t_${id}`,
          state: 'CREATING',
          leaseToken: owner,
          leaseUntil: dateAfter(30000),
          nextCheckAt: dateAfter(30000),
        },
      ],
      { session },
    );
    order.paymentStatus = 'TEST_PROCESSING';
    order.version++;
    await order.save({ session });
    return row;
  });
  if (checkout.leaseToken === owner) {
    try {
      const p = await provider.create(checkout.merchantReference, checkout.expectedAmountMinor);
      if (!matches(checkout, p)) throw Error();
      checkout = await Checkout.findOneAndUpdate(
        { _id: checkout.id, leaseToken: owner },
        {
          providerOrderId: p.id,
          state: 'READY',
          nextCheckAt: dateAfter(15000),
          $unset: { leaseToken: 1, leaseUntil: 1 },
        },
        { returnDocument: 'after' },
      );
    } catch {
      await Checkout.updateOne(
        { orderId: id, leaseToken: owner },
        { state: 'UNCERTAIN', nextCheckAt: dateAfter(10000), $unset: { leaseToken: 1, leaseUntil: 1 } },
      );
      return processing;
    }
  }
  if (checkout?.state !== 'READY') return processing;
  const external = await provider.order(checkout.providerOrderId);
  const attempts = await provider.payments(checkout.providerOrderId);
  if (
    !matches(checkout, external) ||
    external.id !== checkout.providerOrderId ||
    external.status === 'paid' ||
    attempts.some((p) => p.status !== 'failed')
  )
    return processing;
  const order = await Order.findOneAndUpdate(
    {
      _id: id,
      buyerId: actor.id,
      status: 'RESERVED',
      holdsClaim: true,
      'reservation.closeRequestedAt': null,
      'reservation.expiresAt': { $gt: new Date() },
    },
    { 'reservation.checkoutOfferedAt': new Date(), $inc: { version: 1 } },
    { returnDocument: 'after' },
  );
  if (!order) throw conflict();
  return {
    state: 'READY',
    mode: 'TEST',
    orderId: id,
    reservationExpiresAt: order.reservation.expiresAt,
    checkout: {
      order_id: checkout.providerOrderId,
      amount: order.amountMinor,
      currency: 'INR',
      key: config.key,
      name: 'CAMPUS CART (TEST MODE)',
    },
  };
}
export async function reconcile(checkout, pid, provider, source) {
  const p = await provider.payment(pid),
    external = await provider.order(checkout.providerOrderId);
  return tx(async (session) => {
    const order = await Order.findById(checkout.orderId).session(session);
    if (!order) throw missing();
    const previous = order.status;
    const match =
      p.id === pid &&
      p.order_id === checkout.providerOrderId &&
      matches(checkout, external) &&
      external.id === checkout.providerOrderId &&
      p.amount === order.amountMinor &&
      p.currency === 'INR';
    const captured =
      match &&
      p.status === 'captured' &&
      p.captured === true &&
      p.amount_refunded === 0 &&
      !p.refund_status &&
      external.status === 'paid' &&
      external.amount_due === 0 &&
      external.amount_paid === order.amountMinor;
    let attempt = await Attempt.findOne({ providerPaymentId: pid }).session(session);
    if (attempt && !attempt.orderId.equals(order._id)) throw conflict();
    attempt ??= new Attempt({
      providerPaymentId: pid,
      orderId: order.id,
      checkoutId: checkout.id,
      acceptedForOrder: false,
    });
    if (
      attempt.acceptedForOrder &&
      match &&
      !p.amount_refunded &&
      !p.refund_status &&
      p.status !== 'refunded'
    )
      return order;
    const originalSummary = order.paymentStatus;
    const oldAttemptState = attempt.status;
    attempt.providerStatus = p.status;
    attempt.observedAmountMinor = p.amount;
    attempt.observedCurrency = p.currency;
    attempt.amountRefundedMinor = p.amount_refunded;
    if (
      match &&
      !p.amount_refunded &&
      !p.refund_status &&
      ['authorized', 'created', 'failed'].includes(p.status) &&
      !attempt.acceptedForOrder &&
      oldAttemptState !== 'SUCCEEDED'
    ) {
      attempt.status = p.status === 'failed' ? 'FAILED' : 'PENDING';
      if (attempt.status === 'FAILED') attempt.firstFailedAt ??= new Date();
      if (!order.acceptedPaymentAttemptId && order.status === 'RESERVED')
        order.paymentStatus = attempt.status === 'FAILED' ? 'TEST_FAILED' : 'TEST_PROCESSING';
    } else {
      const item = await Listing.findOne({
        _id: order.listingId,
        status: 'RESERVED',
        claimOrderId: order.id,
      }).session(session);
      let valid =
        captured &&
        eligible(order) &&
        item &&
        item.approvedRevision === item.contentRevision &&
        !order.acceptedPaymentAttemptId;
      if (valid) {
        for (const userId of [order.buyerId, order.sellerId])
          if (
            !(await User.findOneAndUpdate(
              { _id: userId, status: 'ACTIVE', emailVerifiedAt: { $type: 'date' } },
              { $inc: { eligibilityVersion: 1 } },
              { session },
            ))
          )
            valid = false;
        if (!(await Category.exists({ _id: item.categoryId, enabled: true }).session(session))) valid = false;
      }
      attempt.status = captured || oldAttemptState === 'SUCCEEDED' ? 'SUCCEEDED' : 'REVIEW_REQUIRED';
      if (captured) attempt.verifiedAt ??= new Date();
      if (valid) {
        attempt.acceptedForOrder = true;
        attempt.acceptedAmountMinor=order.amountMinor;
        order.acceptedPaymentAttemptId = attempt._id;
        order.paymentStatus = 'TEST_SUCCEEDED';
        order.status = 'CONFIRMED';
        order.confirmedAt = new Date();
        order.reservation.confirmedAt = order.confirmedAt;
      } else {
        if (order.status !== 'COMPLETED') order.status = 'REVIEW_REQUIRED';
        order.paymentStatus = 'TEST_REVIEW_REQUIRED';
        order.reviewReason = 'PROVIDER_EVIDENCE_REQUIRES_REVIEW';
      }
    }
    await attempt.save({ session });
    if (
      previous !== order.status ||
      originalSummary !== order.paymentStatus ||
      oldAttemptState !== attempt.status
    ) {
      order.version++;
      await order.save({ session });
      await recordOrder(order, null, `${source}_${order.paymentStatus}`, previous, session);
    }
    return order;
  });
}
async function finishClose(checkout, token, provider, graceMs) {
  const order = await Order.findOne({
    _id: checkout.orderId,
    holdsClaim: true,
    status: 'REVIEW_REQUIRED',
    reviewReason: 'CHECKOUT_CLOSE_RECONCILIATION',
  });
  if (!order || !order.reservation.closeRequestedAt || order.acceptedPaymentAttemptId) return;
  const lastActivity = Math.max(
    +order.reservation.closeRequestedAt,
    +(order.reservation.checkoutOfferedAt ?? 0),
  );
  if (Date.now() - lastActivity < graceMs) return;
  const external = await provider.order(checkout.providerOrderId);
  const attempts = await provider.payments(checkout.providerOrderId);
  if (
    !matches(checkout, external) ||
    external.id !== checkout.providerOrderId ||
    !['created', 'attempted'].includes(external.status) ||
    external.amount_paid !== 0 ||
    external.amount_due !== order.amountMinor ||
    attempts.some((p) => p.status !== 'failed' || p.order_id !== external.id)
  )
    return;
  await tx(async (session) => {
    const fresh = await Order.findOne({
      _id: order.id,
      version: order.version,
      status: 'REVIEW_REQUIRED',
      holdsClaim: true,
      acceptedPaymentAttemptId: null,
    }).session(session);
    if (
      !fresh ||
      (await Attempt.exists({ orderId: fresh.id, status: { $ne: 'FAILED' } }).session(session)) ||
      (await Inbox.exists({
        providerOrderId: external.id,
        state: { $nin: ['PROCESSED', 'IGNORED'] },
      }).session(session))
    )
      return;
    if (
      !(await Checkout.findOneAndUpdate(
        { _id: checkout.id, leaseToken: token, state: 'READY' },
        { state: 'CLOSED' },
        { session },
      ))
    )
      return;
    const item = await Listing.findOne({ _id: fresh.listingId, claimOrderId: fresh.id }).session(session);
    if (!item) throw conflict();
    await release(fresh, item, fresh.reservation.closeReason === 'EXPIRE', session, { reconciled: true });
    fresh.reviewReason = undefined;
    fresh.version++;
    await fresh.save({ session });
    await recordOrder(fresh, null, 'SAFE_PROVIDER_CLOSE', 'REVIEW_REQUIRED', session);
  });
}
export async function paymentTick(provider, graceMs = 60000) {
  if (!provider) return;
  const token = randomUUID(),
    now = new Date();
  const event = await Inbox.findOneAndUpdate(
    {
      state: { $in: ['RECEIVED', 'RETRYABLE', 'PROCESSING'] },
      nextAttemptAt: { $lte: now },
      $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    },
    { state: 'PROCESSING', leaseToken: token, leaseUntil: dateAfter(60000), $inc: { attemptCount: 1 } },
    { returnDocument: 'after' },
  );
  if (event) {
    const guard = { _id: event.id, leaseToken: token };
    try {
      const mappedOrder =
        event.providerOrderId ??
        (event.providerPaymentId && (await provider.payment(event.providerPaymentId)).order_id);
      const checkout = mappedOrder && (await Checkout.findOne({ providerOrderId: mappedOrder }));
      if (!checkout) throw Error();
      const ids = event.providerPaymentId
        ? [event.providerPaymentId]
        : (await provider.payments(checkout.providerOrderId)).map((p) => p.id);
      if (!ids.length) throw Error();
      for (const id of ids) await reconcile(checkout, id, provider, 'WEBHOOK');
      await Inbox.updateOne(guard, { state: 'PROCESSED', $unset: { leaseUntil: 1, leaseToken: 1 } });
    } catch {
      await Inbox.updateOne(guard, {
        state: event.attemptCount >= 10 ? 'REVIEW_REQUIRED' : 'RETRYABLE',
        nextAttemptAt: dateAfter(Math.min(300000, 5000 * event.attemptCount)),
        $unset: { leaseUntil: 1, leaseToken: 1 },
      });
    }
  }
  const c = await Checkout.findOneAndUpdate(
    {
      state: { $in: ['CREATING', 'UNCERTAIN', 'READY'] },
      nextCheckAt: { $lte: now },
      $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
    },
    { leaseToken: token, leaseUntil: dateAfter(60000) },
    { returnDocument: 'after', sort: { nextCheckAt: 1 } },
  );
  if (!c) return;
  const guard = { _id: c.id, leaseToken: token };
  try {
    if (!c.providerOrderId) {
      const found = await provider.find(c.merchantReference);
      if (found.length !== 1 || !matches(c, found[0])) throw Error();
      await Checkout.updateOne(guard, { providerOrderId: found[0].id, state: 'READY' });
      c.providerOrderId = found[0].id;
    }
    for (const p of await provider.payments(c.providerOrderId))
      await reconcile(c, p.id, provider, 'RECONCILIATION');
    await finishClose(c, token, provider, graceMs);
  } finally {
    await Checkout.updateOne(guard, {
      nextCheckAt: dateAfter(60000),
      $unset: { leaseToken: 1, leaseUntil: 1 },
    });
  }
}
