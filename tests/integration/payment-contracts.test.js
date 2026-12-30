import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import request from 'supertest';
import { boot } from '../helpers/fixture.js';
import { createApp } from '../../server/src/app.js';
import { Order, OrderEvent } from '../../server/src/modules/orders/models.js';
import { Listing } from '../../server/src/modules/listings/models.js';
import { Checkout, Attempt, Inbox } from '../../server/src/modules/payments/models.js';
import { paymentTick } from '../../server/src/modules/payments/service.js';
import { Outbox } from '../../server/src/database.js';

const sigFor = (secret, orderId, paymentId) =>
  createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

test('concurrent checkout, delayed capture, retained claim, verify guards, mismatched evidence and distinct webhook events', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_payment_contracts' });
  const { app, config, provider, providerState } = ctx;
  const { admin, seller, buyer, other } = ctx.actors;
  const { newActive, reserve } = ctx;
  const verifyBody = (orderId, paymentId) => ({
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: sigFor(config.payments.secret, orderId, paymentId),
  });
  const signWebhook = (raw) => createHmac('sha256', config.payments.webhook).update(raw).digest('hex');
  const postHook = (raw, eventId, sig = signWebhook(raw)) =>
    request(app)
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-event-id', eventId)
      .set('X-Razorpay-Signature', sig)
      .send(raw);

  // Two concurrent checkout requests create one provider order with exact paise/receipt identity.
  const item = await newActive('Concurrent checkout item', 21000);
  const order = await reserve(item, 'ONLINE_TEST', buyer);
  const [checkoutA, checkoutB] = await Promise.all([
    buyer('post', `/orders/${order.id}/payment/checkout`, randomUUID()).send({}),
    buyer('post', `/orders/${order.id}/payment/checkout`, randomUUID()).send({}),
  ]);
  for (const response of [checkoutA, checkoutB])
    assert.ok(
      [200, 202].includes(response.status),
      `unexpected checkout status ${response.status}: ${JSON.stringify(response.body)}`,
    );
  assert.ok([checkoutA, checkoutB].some((response) => response.status === 200));
  assert.equal(providerState.creates.length, 1);
  assert.equal(providerState.creates[0].receipt, `cc_t_${order.id}`);
  assert.equal(providerState.creates[0].amount, 21000);
  const retried = await buyer('post', `/orders/${order.id}/payment/checkout`, randomUUID())
    .send({})
    .expect(200);
  assert.equal(retried.body.data.state, 'READY');
  assert.equal(retried.body.data.checkout.amount, 21000);
  assert.equal(providerState.creates.length, 1);
  const checkout = await Checkout.findOne({ orderId: order.id });
  assert.equal(checkout.state, 'READY');
  assert.equal(checkout.expectedAmountMinor, 21000);
  assert.equal(checkout.merchantReference, `cc_t_${order.id}`);
  const providerOrderId = checkout.providerOrderId;
  assert.equal(providerState.orders.get(providerOrderId).receipt, `cc_t_${order.id}`);
  assert.equal(providerState.orders.get(providerOrderId).amount, 21000);
  await buyer('post', `/orders/${order.id}/payment/checkout`).send({ amount: 1 }).expect(422);

  // Authorized-only capture is pending, returns 202, and keeps the reservation claim intact.
  providerState.payments.set('pay_delayed', {
    id: 'pay_delayed',
    order_id: providerOrderId,
    amount: 21000,
    currency: 'INR',
    status: 'authorized',
    captured: false,
    amount_refunded: 0,
  });
  const authorized = await buyer('post', `/orders/${order.id}/payment/verify`)
    .send(verifyBody(providerOrderId, 'pay_delayed'))
    .expect(202);
  assert.equal(authorized.body.data.status, 'RESERVED');
  assert.equal(authorized.body.data.paymentStatus, 'TEST_PROCESSING');
  const pendingAttempt = await Attempt.findOne({ providerPaymentId: 'pay_delayed' });
  assert.equal(pendingAttempt.status, 'PENDING');
  assert.equal(pendingAttempt.acceptedForOrder, false);
  assert.equal(await Attempt.countDocuments({ orderId: order.id, acceptedForOrder: true }), 0);
  let storedOrder = await Order.findById(order.id);
  assert.equal(storedOrder.status, 'RESERVED');
  let storedListing = await Listing.findById(item.id);
  assert.equal(storedListing.status, 'RESERVED');
  assert.equal(storedListing.claimOrderId.toString(), order.id);

  // Malformed, tampered and provider-order-substituted verification attempts mutate nothing.
  for (const payload of [
    { ...verifyBody(providerOrderId, 'pay_delayed'), razorpay_signature: '0'.repeat(64) },
    { ...verifyBody(providerOrderId, 'pay_delayed'), razorpay_signature: '0'.repeat(63) },
    verifyBody('order_other_mapping', 'pay_delayed'),
    { ...verifyBody(providerOrderId, 'pay_delayed'), razorpay_payment_id: 'bad' },
    { ...verifyBody(providerOrderId, 'pay_delayed'), extra: true },
    {},
  ])
    await buyer('post', `/orders/${order.id}/payment/verify`).send(payload).expect(400);
  assert.equal(await Attempt.countDocuments({ orderId: order.id }), 1);
  assert.equal(await Attempt.countDocuments({ orderId: order.id, acceptedForOrder: true }), 0);
  storedOrder = await Order.findById(order.id);
  assert.equal(storedOrder.status, 'RESERVED');
  assert.equal(storedOrder.paymentStatus, 'TEST_PROCESSING');

  // Trusted captured facts confirm once and retain the item claim after confirmation.
  providerState.orders.set(providerOrderId, {
    ...providerState.orders.get(providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 21000,
  });
  providerState.payments.set('pay_delayed', {
    ...providerState.payments.get('pay_delayed'),
    status: 'captured',
    captured: true,
  });
  const confirmed = await buyer('post', `/orders/${order.id}/payment/verify`)
    .send(verifyBody(providerOrderId, 'pay_delayed'))
    .expect(200);
  assert.equal(confirmed.body.data.status, 'CONFIRMED');
  assert.equal(confirmed.body.data.paymentStatus, 'TEST_SUCCEEDED');
  storedOrder = await Order.findById(order.id);
  const confirmedVersion = storedOrder.version;
  assert.equal(await Attempt.countDocuments({ orderId: order.id, acceptedForOrder: true }), 1);
  storedListing = await Listing.findById(item.id);
  assert.equal(storedListing.status, 'RESERVED');
  assert.equal(storedListing.claimOrderId.toString(), order.id);
  assert.equal(storedListing.soldOrderId, undefined);
  const replayVerify = await buyer('post', `/orders/${order.id}/payment/verify`)
    .send(verifyBody(providerOrderId, 'pay_delayed'))
    .expect(200);
  assert.equal(replayVerify.body.data.status, 'CONFIRMED');
  assert.equal((await Order.findById(order.id)).version, confirmedVersion);
  assert.equal(await Attempt.countDocuments({ orderId: order.id, acceptedForOrder: true }), 1);

  // Distinct signed webhook events for the same accepted attempt are no-ops without duplicate notices.
  const eventsBefore = await OrderEvent.countDocuments({ orderId: order.id });
  const noticesBefore = await Outbox.countDocuments({
    type: 'NOTICE',
    'payload.targetType': 'ORDER',
    'payload.targetId': order.id,
  });
  for (const [eventName, eventId] of [
    ['payment.authorized', 'evt_distinct_authorized'],
    ['payment.captured', 'evt_distinct_captured'],
    ['payment.failed', 'evt_distinct_failed'],
  ]) {
    const raw = JSON.stringify({
      account_id: 'fixture',
      event: eventName,
      payload: {
        payment: { entity: { id: 'pay_delayed', order_id: providerOrderId } },
      },
    });
    await postHook(raw, eventId).expect(202);
    await paymentTick(provider, 0);
    const inbox = await Inbox.findOne({ eventKey: `id:${eventId}` });
    assert.equal(inbox.state, 'PROCESSED');
    assert.equal((await Order.findById(order.id)).status, 'CONFIRMED');
  }
  assert.equal(await Attempt.countDocuments({ orderId: order.id, acceptedForOrder: true }), 1);
  assert.equal(await OrderEvent.countDocuments({ orderId: order.id }), eventsBefore);
  assert.equal(
    await Outbox.countDocuments({
      type: 'NOTICE',
      'payload.targetType': 'ORDER',
      'payload.targetId': order.id,
    }),
    noticesBefore,
  );

  // A verified payment whose provider record carries a different payment ID enters review, never accepted.
  const mismatchItem = await newActive('Mismatched payment ID item', 22000);
  const mismatchOrder = await reserve(mismatchItem, 'ONLINE_TEST', buyer);
  await buyer('post', `/orders/${mismatchOrder.id}/payment/checkout`).send({}).expect(200);
  const mismatchCheckout = await Checkout.findOne({ orderId: mismatchOrder.id });
  providerState.orders.set(mismatchCheckout.providerOrderId, {
    ...providerState.orders.get(mismatchCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 22000,
  });
  providerState.payments.set('pay_requested_mismatch', {
    id: 'pay_provider_mismatch',
    order_id: mismatchCheckout.providerOrderId,
    amount: 22000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  });
  const mismatchResponse = await buyer('post', `/orders/${mismatchOrder.id}/payment/verify`)
    .send(verifyBody(mismatchCheckout.providerOrderId, 'pay_requested_mismatch'))
    .expect(200);
  assert.equal(mismatchResponse.body.data.status, 'REVIEW_REQUIRED');
  assert.equal(mismatchResponse.body.data.paymentStatus, 'TEST_REVIEW_REQUIRED');
  assert.equal(await Attempt.countDocuments({ orderId: mismatchOrder.id, acceptedForOrder: true }), 0);
  assert.equal(
    (await Attempt.findOne({ providerPaymentId: 'pay_requested_mismatch' })).status,
    'REVIEW_REQUIRED',
  );

  // Out-of-order failure then capture for the same attempt recovers from TEST_FAILED to confirmed.
  const flipItem = await newActive('Out of order payment item', 23000);
  const flipOrder = await reserve(flipItem, 'ONLINE_TEST', buyer);
  await buyer('post', `/orders/${flipOrder.id}/payment/checkout`).send({}).expect(200);
  const flipCheckout = await Checkout.findOne({ orderId: flipOrder.id });
  providerState.payments.set('pay_flip', {
    id: 'pay_flip',
    order_id: flipCheckout.providerOrderId,
    amount: 23000,
    currency: 'INR',
    status: 'failed',
    captured: false,
    amount_refunded: 0,
  });
  const failed = await buyer('post', `/orders/${flipOrder.id}/payment/verify`)
    .send(verifyBody(flipCheckout.providerOrderId, 'pay_flip'))
    .expect(200);
  assert.equal(failed.body.data.status, 'RESERVED');
  assert.equal(failed.body.data.paymentStatus, 'TEST_FAILED');
  const flipAttempt = await Attempt.findOne({ providerPaymentId: 'pay_flip' });
  assert.equal(flipAttempt.status, 'FAILED');
  assert.ok(flipAttempt.firstFailedAt);
  assert.equal(await Attempt.countDocuments({ orderId: flipOrder.id, acceptedForOrder: true }), 0);
  providerState.orders.set(flipCheckout.providerOrderId, {
    ...providerState.orders.get(flipCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 23000,
  });
  providerState.payments.set('pay_flip', {
    ...providerState.payments.get('pay_flip'),
    status: 'captured',
    captured: true,
  });
  const rawCapture = JSON.stringify({
    account_id: 'fixture',
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_flip', order_id: flipCheckout.providerOrderId } } },
  });
  await postHook(rawCapture, 'evt_flip_capture').expect(202);
  await paymentTick(provider, 0);
  storedOrder = await Order.findById(flipOrder.id);
  assert.equal(storedOrder.status, 'CONFIRMED');
  assert.equal(storedOrder.paymentStatus, 'TEST_SUCCEEDED');
  assert.equal(await Attempt.countDocuments({ orderId: flipOrder.id, acceptedForOrder: true }), 1);
  assert.equal((await Attempt.findOne({ providerPaymentId: 'pay_flip' })).status, 'SUCCEEDED');
  assert.equal((await Inbox.findOne({ eventKey: 'id:evt_flip_capture' })).state, 'PROCESSED');

  // Missing payment configuration disables checkout and webhook availability without crashing.
  const noPayConfig = { ...config, payments: undefined };
  const noPayApp = createApp({
    ready: async () => true,
    identity: ctx.identity,
    config: noPayConfig,
    media: ctx.media,
    payments: undefined,
  });
  const unavailable = await request(noPayApp)
    .get(`/api/v1/orders/${order.id}/payment`)
    .set('Authorization', `Bearer ${ctx.tokens.buyer}`)
    .expect(503);
  assert.equal(unavailable.body.error.code, 'PAYMENT_UNAVAILABLE');
  await request(noPayApp)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', '0'.repeat(64))
    .send('{}')
    .expect(503);
  await admin('get', '/admin/dashboard').expect(200);
  await seller('get', `/orders/${order.id}`).expect(200);
  assert.ok(other);
});

test('cancellation and checkout close reconciliation release only after trusted provider facts', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_payment_close' });
  const { providerState } = ctx;
  const { admin, seller, buyer, other } = ctx.actors;
  const { newActive, reserve } = ctx;

  // Cancel before any checkout releases immediately; only the buyer may cancel.
  const item = await newActive('Pre-checkout cancellation item', 15000);
  const order = await reserve(item, 'ONLINE_TEST', buyer);
  await seller('post', `/orders/${order.id}/cancel`).send({}).expect(409);
  await admin('post', `/orders/${order.id}/cancel`).send({}).expect(403);
  await other('post', `/orders/${order.id}/cancel`).send({}).expect(404);
  await buyer('post', `/orders/${order.id}/cancel`).send({ reasonCode: 7 }).expect(422);
  const cancelKey = randomUUID();
  const cancelled = await buyer('post', `/orders/${order.id}/cancel`, cancelKey)
    .send({ reasonCode: 'CHANGED_MIND', note: 'Found another copy' })
    .expect(200);
  assert.equal(cancelled.body.data.status, 'CANCELLED');
  const stored = await Order.findById(order.id);
  assert.equal(stored.status, 'CANCELLED');
  assert.equal(stored.holdsClaim, false);
  let listing = await Listing.findById(item.id);
  assert.equal(listing.status, 'ACTIVE');
  assert.equal(listing.claimOrderId, undefined);
  assert.equal(await Checkout.countDocuments({ orderId: order.id }), 0);
  const replayCancel = await buyer('post', `/orders/${order.id}/cancel`, cancelKey)
    .send({ reasonCode: 'CHANGED_MIND', note: 'Found another copy' })
    .expect(200);
  assert.equal(replayCancel.body.data.status, 'CANCELLED');
  await buyer('post', `/orders/${order.id}/cancel`, cancelKey)
    .send({ reasonCode: 'CHANGED_MIND', note: 'Altered reason' })
    .expect(409);
  await buyer('post', `/orders/${order.id}/cancel`).send({}).expect(409);
  assert.equal(await OrderEvent.countDocuments({ orderId: order.id, eventType: 'cancel' }), 1);

  // Cancel after a ready checkout enters review and only releases after provider-safe close.
  const item2 = await newActive('Checkout cancellation item', 16000);
  const order2 = await reserve(item2, 'ONLINE_TEST', buyer);
  await buyer('post', `/orders/${order2.id}/payment/checkout`).send({}).expect(200);
  const reviewCancel = await buyer('post', `/orders/${order2.id}/cancel`).send({}).expect(200);
  assert.equal(reviewCancel.body.data.status, 'REVIEW_REQUIRED');
  const stored2 = await Order.findById(order2.id);
  assert.equal(stored2.holdsClaim, true);
  assert.equal(stored2.reviewReason, 'CHECKOUT_CLOSE_RECONCILIATION');
  listing = await Listing.findById(item2.id);
  assert.equal(listing.status, 'RESERVED');
  assert.equal(listing.claimOrderId.toString(), order2.id);
  await buyer('post', `/orders/${order2.id}/cancel`).send({}).expect(409);
  await Checkout.updateOne({ orderId: order2.id }, { nextCheckAt: new Date(0) });
  await paymentTick(ctx.provider, 0);
  const closed = await Order.findById(order2.id);
  assert.equal(closed.status, 'CANCELLED');
  assert.equal(closed.holdsClaim, false);
  listing = await Listing.findById(item2.id);
  assert.equal(listing.status, 'ACTIVE');
  assert.equal(listing.claimOrderId, undefined);
  assert.equal((await Checkout.findOne({ orderId: order2.id })).state, 'CLOSED');
  assert.ok(
    await OrderEvent.exists({
      orderId: order2.id,
      eventType: 'SAFE_PROVIDER_CLOSE',
      toStatus: 'CANCELLED',
    }),
  );
  const reReserved = await reserve(item2, 'OFFLINE', other);
  assert.equal(reReserved.status, 'RESERVED');

  // Close intent never releases a claim when provider evidence shows a captured payment.
  const item3 = await newActive('Captured during close item', 17000);
  const order3 = await reserve(item3, 'ONLINE_TEST', buyer);
  await buyer('post', `/orders/${order3.id}/payment/checkout`).send({}).expect(200);
  const checkout3 = await Checkout.findOne({ orderId: order3.id });
  providerState.orders.set(checkout3.providerOrderId, {
    ...providerState.orders.get(checkout3.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 17000,
  });
  providerState.payments.set('pay_close_captured', {
    id: 'pay_close_captured',
    order_id: checkout3.providerOrderId,
    amount: 17000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  });
  const closeIntent = await buyer('post', `/orders/${order3.id}/cancel`).send({}).expect(200);
  assert.equal(closeIntent.body.data.status, 'REVIEW_REQUIRED');
  await Checkout.updateOne({ orderId: order3.id }, { nextCheckAt: new Date(0) });
  await paymentTick(ctx.provider, 0);
  const held = await Order.findById(order3.id);
  assert.equal(held.status, 'REVIEW_REQUIRED');
  assert.equal(held.holdsClaim, true);
  assert.equal(held.paymentStatus, 'TEST_REVIEW_REQUIRED');
  assert.equal(held.acceptedPaymentAttemptId, undefined);
  const attempt = await Attempt.findOne({ providerPaymentId: 'pay_close_captured' });
  assert.equal(attempt.acceptedForOrder, false);
  listing = await Listing.findById(item3.id);
  assert.equal(listing.status, 'RESERVED');
  assert.equal(listing.claimOrderId.toString(), order3.id);
  assert.equal((await Checkout.findOne({ orderId: order3.id })).state, 'READY');
});
