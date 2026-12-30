import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { io } from 'socket.io-client';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Category, Outbox } from '../../server/src/database.js';
import { User } from '../../server/src/modules/auth/models.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { createApp } from '../../server/src/app.js';
import { Listing } from '../../server/src/modules/listings/models.js';
import { Order } from '../../server/src/modules/orders/models.js';
import { Checkout, Attempt, Inbox } from '../../server/src/modules/payments/models.js';
import { paymentTick } from '../../server/src/modules/payments/service.js';
import { realtime } from '../../server/src/modules/messaging/routes.js';

async function boot(t, { name = 'campuscart_ci_admin_lifecycle' } = {}) {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name });
  await migrate();
  const config = {
    origin: 'http://127.0.0.1:5173',
    domains: ['tcetmumbai.in'],
    outboxKey: randomBytes(32),
    keys: { access: randomBytes(32), refresh: randomBytes(32) },
  };
  config.payments = {
    key: 'rzp_test_fixture',
    secret: randomBytes(32).toString('hex'),
    webhook: randomBytes(32).toString('hex'),
    account: 'fixture',
    max: 1000000,
  };
  const identity = identityService(config);
  const blobs = new Map();
  const media = (() => {
    const ids = new Map();
    return {
      store: async (publicId, bytes) => {
        const id = randomUUID();
        blobs.set(publicId, bytes);
        ids.set(publicId, id);
        return { path: publicId, id, format: 'webp', version: '1' };
      },
      lookup: async (publicId) =>
        blobs.has(publicId)
          ? { path: publicId, id: ids.get(publicId), format: 'webp', version: '1' }
          : null,
      remove: async (publicId) => {
        blobs.delete(publicId);
        ids.delete(publicId);
      },
      read: async (image) => blobs.get(image.publicId),
    };
  })();
  const providerState = {
    orders: new Map(),
    receipts: new Map(),
    payments: new Map(),
    creates: [],
    failPaymentIds: new Set(),
  };
  let sequence = 0;
  const provider = {
    create: async (receipt, amount) => {
      const row = {
        id: `order_fixture_${++sequence}`,
        receipt,
        amount,
        currency: 'INR',
        status: 'created',
        amount_due: amount,
        amount_paid: 0,
      };
      providerState.creates.push({ receipt, amount });
      providerState.orders.set(row.id, row);
      providerState.receipts.set(receipt, row);
      return { ...row };
    },
    find: async (receipt) =>
      providerState.receipts.has(receipt) ? [{ ...providerState.receipts.get(receipt) }] : [],
    order: async (id) => {
      const row = providerState.orders.get(id);
      if (!row) throw Error('Unknown provider order');
      return { ...row };
    },
    payments: async (id) =>
      [...providerState.payments.values()].filter((p) => p.order_id === id).map((p) => ({ ...p })),
    payment: async (id) => {
      if (providerState.failPaymentIds.has(id)) throw Error('Provider unavailable');
      const row = providerState.payments.get(id);
      if (!row) throw Error('Unknown provider payment');
      return { ...row };
    },
  };
  const app = createApp({ ready: async () => true, identity, config, payments: provider, media });
  const password = randomBytes(24).toString('hex');
  const passwordHash = await bcrypt.hash(password, 10);
  const tokens = {};
  const sessions = {};
  const ids = {};
  const actors = {};
  for (const name of ['admin', 'seller', 'buyer', 'other']) {
    const email = `${name}@tcetmumbai.in`;
    const user = await User.create({
      email,
      name,
      passwordHash,
      role: name === 'admin' ? 'admin' : 'student',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    });
    ids[name] = user.id;
    const login = await identity.login({ email, password });
    sessions[name] = login;
    tokens[name] = login.accessToken;
    const agent = request(app);
    actors[name] = (method, path, key = randomUUID()) =>
      agent[method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${tokens[name]}`)
        .set('Idempotency-Key', key);
  }
  const { admin, seller, buyer, other } = actors;
  const category = await Category.findOne({ enabled: true });
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'green' } })
    .png()
    .toBuffer();
  async function newDraft(title, price = 24000) {
    const draft = await seller('post', '/listings')
      .send({
        categoryId: category.id,
        title,
        description: 'Admin lifecycle fixture listing',
        priceMinor: price,
        condition: 'GOOD',
      })
      .expect(201);
    const uploaded = await seller('post', `/listings/${draft.body.data.id}/images`)
      .field('expectedVersion', String(draft.body.data.version))
      .attach('image', image, 'item.png')
      .expect(201);
    return { id: draft.body.data.id, uploaded: uploaded.body.data };
  }
  async function newSubmitted(title, price = 24000) {
    const { id, uploaded } = await newDraft(title, price);
    const submitted = await seller('post', `/listings/${id}/submit`)
      .send({ expectedVersion: uploaded.version })
      .expect(200);
    return { id, submitted: submitted.body.data };
  }
  async function newActive(title, price = 24000) {
    const { id, submitted } = await newSubmitted(title, price);
    const approved = await admin('post', `/admin/listings/${id}/approve`)
      .send({ expectedVersion: submitted.version, contentRevision: submitted.contentRevision })
      .expect(200);
    return { id, listing: approved.body.data };
  }
  async function reserveOnlineOrOffline(item, method = 'OFFLINE', actor = buyer) {
    const response = await actor('post', '/orders')
      .send({
        listingId: item.id,
        expectedPriceMinor: item.listing.priceMinor,
        expectedContentRevision: item.listing.contentRevision,
        paymentMethod: method,
      })
      .expect(201);
    return response.body.data;
  }
  return {
    app,
    config,
    identity,
    provider,
    providerState,
    password,
    tokens,
    sessions,
    ids,
    actors,
    admin,
    seller,
    buyer,
    other,
    category,
    newDraft,
    newSubmitted,
    newActive,
    reserveOnlineOrOffline,
  };
}

test('admin moderation, suspension, restoration, audit and guarded order review lifecycle', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_admin_moderation' });
  const { app, config, identity, admin, seller, buyer, other, tokens, sessions, ids, newSubmitted, newActive } = ctx;

  // Reject -> revise -> resubmit -> approve, with stale revision and withdraw guards.
  const pending = await newSubmitted('Accounting notes');
  await admin('post', `/admin/listings/${pending.id}/reject`)
    .send({ expectedVersion: pending.submitted.version, contentRevision: pending.submitted.contentRevision })
    .expect(422);
  const rejected = await admin('post', `/admin/listings/${pending.id}/reject`)
    .send({
      expectedVersion: pending.submitted.version,
      contentRevision: pending.submitted.contentRevision,
      reason: 'Add clearer cover details',
    })
    .expect(200);
  assert.equal(rejected.body.data.status, 'REJECTED');
  const rejectionNotice = await Outbox.findOne({
    type: 'NOTICE',
    'payload.targetId': pending.id,
    'payload.title': /rejected/i,
  }).sort({ _id: -1 });
  assert.match(rejectionNotice.payload.body, /Add clearer cover details/);
  const rejectedHistory = await seller('get', `/me/listings/${pending.id}/reviews`).expect(200);
  assert.equal(rejectedHistory.body.data[0].action, 'REJECT');

  const edited = await seller('patch', `/listings/${pending.id}`)
    .send({ expectedVersion: rejected.body.data.version, description: 'Slightly worn cover, clean pages.' })
    .expect(200);
  assert.equal(edited.body.data.status, 'REJECTED');
  const resubmitted = await seller('post', `/listings/${pending.id}/submit`)
    .send({ expectedVersion: edited.body.data.version })
    .expect(200);
  assert.equal(resubmitted.body.data.status, 'PENDING_REVIEW');
  await admin('post', `/admin/listings/${pending.id}/approve`)
    .send({
      expectedVersion: pending.submitted.version,
      contentRevision: pending.submitted.contentRevision,
    })
    .expect(409);
  const approved = await admin('post', `/admin/listings/${pending.id}/approve`)
    .send({
      expectedVersion: resubmitted.body.data.version,
      contentRevision: resubmitted.body.data.contentRevision,
    })
    .expect(200);
  assert.equal(approved.body.data.status, 'ACTIVE');

  // Editing an active listing withdraws publication until reviewed again.
  const hidden = await seller('patch', `/listings/${pending.id}`)
    .send({ expectedVersion: approved.body.data.version, title: 'Accounting notes revised' })
    .expect(200);
  assert.equal(hidden.body.data.status, 'PENDING_REVIEW');
  await request(app).get(`/api/v1/listings/${pending.id}`).expect(401);
  await buyer('get', `/listings/${pending.id}`).expect(404);
  await request(app).get('/api/v1/catalog?q=Accounting').expect(200).expect((r) => {
    assert.equal(r.body.data.length, 0);
  });
  await admin('post', `/admin/listings/${pending.id}/approve`)
    .send({ expectedVersion: approved.body.data.version, contentRevision: approved.body.data.contentRevision })
    .expect(409);
  const republished = await admin('post', `/admin/listings/${pending.id}/approve`)
    .send({ expectedVersion: hidden.body.data.version, contentRevision: hidden.body.data.contentRevision })
    .expect(200);
  assert.equal(republished.body.data.status, 'ACTIVE');

  // Withdrawn listings cannot be edited or resubmitted by their owner.
  const toWithdraw = await newActive('Withdrawn geometry set');
  const withdrawn = await seller('delete', `/listings/${toWithdraw.id}?expectedVersion=${toWithdraw.listing.version}`).expect(200);
  assert.equal(withdrawn.body.data.status, 'WITHDRAWN');
  await seller('patch', `/listings/${toWithdraw.id}`)
    .send({ expectedVersion: withdrawn.body.data.version, title: 'No longer editable' })
    .expect(409);
  await seller('post', `/listings/${toWithdraw.id}/submit`)
    .send({ expectedVersion: withdrawn.body.data.version })
    .expect(409);

  // Remove an active listing: hidden, audited, and repeat removal rejected.
  const active = await newActive('Active statistics guide');
  await admin('post', `/admin/listings/${active.id}/remove`)
    .send({ expectedVersion: active.listing.version + 1, reason: 'Policy test' })
    .expect(409);
  await admin('post', `/admin/listings/${active.id}/remove`)
    .send({ expectedVersion: active.listing.version })
    .expect(422);
  const removed = await admin('post', `/admin/listings/${active.id}/remove`)
    .send({ expectedVersion: active.listing.version, reason: 'Prohibited commercial promotion' })
    .expect(200);
  assert.equal(removed.body.data.status, 'REMOVED');
  await buyer('get', `/listings/${active.id}`).expect(404);
  await request(app).get(`/api/v1/catalog/${active.id}`).expect(404);
  const ownerRemoved = await seller('get', `/listings/${active.id}`).expect(200);
  assert.equal(ownerRemoved.body.data.status, 'REMOVED');
  assert.equal(ownerRemoved.body.data.moderation.reason, 'Prohibited commercial promotion');
  await admin('post', `/admin/listings/${active.id}/remove`)
    .send({ expectedVersion: removed.body.data.version, reason: 'Repeat' })
    .expect(409);

  // Removing a sold listing keeps the completed order and sold pointer intact.
  const soldItem = await newActive('Sold lab manual');
  const soldOrder = await ctx.reserveOnlineOrOffline(soldItem, 'OFFLINE');
  for (const [actor, action] of [
    [seller, 'offline/confirm-arrangement'],
    [seller, 'offline/acknowledge-payment'],
    [buyer, 'offline/report-payment'],
    [buyer, 'handoff/confirm-receipt'],
    [seller, 'handoff/confirm-delivery'],
  ]) {
    await actor('post', `/orders/${soldOrder.id}/${action}`).send({}).expect(200);
  }
  const soldListing = await seller('get', `/listings/${soldItem.id}`).expect(200);
  assert.equal(soldListing.body.data.status, 'SOLD');
  const removedSold = await admin('post', `/admin/listings/${soldItem.id}/remove`)
    .send({ expectedVersion: soldListing.body.data.version, reason: 'Historical removal test' })
    .expect(200);
  assert.equal(removedSold.body.data.status, 'REMOVED');
  assert.equal(removedSold.body.data.soldOrderId, soldOrder.id);
  assert.equal((await Order.findById(soldOrder.id)).status, 'COMPLETED');
  assert.deepEqual((await Order.findById(soldOrder.id)).itemSnapshot.title, 'Sold lab manual');

  // Removing a reserved listing enters order review and preserves the exact claim.
  const claimedItem = await newActive('Claimed chemistry notes');
  const claimedOrder = await ctx.reserveOnlineOrOffline(claimedItem, 'OFFLINE');
  const claimedFresh = await seller('get', `/listings/${claimedItem.id}`).expect(200);
  const removedClaimed = await admin('post', `/admin/listings/${claimedItem.id}/remove`)
    .send({ expectedVersion: claimedFresh.body.data.version, reason: 'Reported established issue' })
    .expect(200);
  assert.equal(removedClaimed.body.data.status, 'REMOVED');
  assert.equal(removedClaimed.body.data.claimOrderId, claimedOrder.id);
  const reviewView = await admin('get', `/admin/orders/${claimedOrder.id}`).expect(200);
  assert.equal(reviewView.body.data.status, 'REVIEW_REQUIRED');
  assert.equal(reviewView.body.data.reviewReason, 'LISTING_REMOVED');
  assert.equal(reviewView.body.data.holdsClaim, true);
  await buyer('post', `/orders/${claimedOrder.id}/handoff/confirm-receipt`).send({}).expect(409);
  await seller('post', `/orders/${claimedOrder.id}/offline/confirm-arrangement`).send({}).expect(409);
  await admin('post', `/admin/orders/${claimedOrder.id}/resolve-review`)
    .send({ expectedVersion: reviewView.body.data.version, decision: 'COMPLETE_ORDER', reason: 'No evidence' })
    .expect(409);
  await admin('post', `/admin/orders/${claimedOrder.id}/resolve-review`)
    .send({ expectedVersion: reviewView.body.data.version - 1, decision: 'CANCEL_ORDER', reason: 'Stale' })
    .expect(409);
  const cancelledReview = await admin('post', `/admin/orders/${claimedOrder.id}/resolve-review`)
    .send({
      expectedVersion: reviewView.body.data.version,
      decision: 'CANCEL_ORDER',
      reason: 'Reviewed safe non-fulfilment before release',
    })
    .expect(200);
  assert.equal(cancelledReview.body.data.status, 'CANCELLED');
  assert.equal(cancelledReview.body.data.holdsClaim, false);
  const afterRemoval = await seller('get', `/listings/${claimedItem.id}`).expect(200);
  assert.equal(afterRemoval.body.data.status, 'REMOVED');
  assert.equal(afterRemoval.body.data.claimOrderId, null);
  await other('post', '/orders')
    .send({
      listingId: claimedItem.id,
      expectedPriceMinor: claimedItem.listing.priceMinor,
      expectedContentRevision: claimedItem.listing.contentRevision,
      paymentMethod: 'OFFLINE',
    })
    .expect(409);

  // Suspension revokes access and live sockets, hides listings and routes claims into review.
  const server = createServer(app);
  const gateway = realtime(server, identity, config.origin);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await gateway.io.close();
    await new Promise((resolve) => server.close(resolve));
  });
  const suspendItem = await newActive('Suspended seller textbook');
  const suspendOrder = await ctx.reserveOnlineOrOffline(suspendItem, 'OFFLINE');
  const activeDuringSuspension = await newActive('Active but hidden during suspension', 19000);
  const withdrawnBeforeSuspension = await newActive('Withdrawn before suspension', 11000);
  await seller('delete', `/listings/${withdrawnBeforeSuspension.id}?expectedVersion=${withdrawnBeforeSuspension.listing.version}`).expect(200);
  const soldBeforeSuspension = await newActive('Sold before suspension', 12000);
  const soldBeforeOrder = await ctx.reserveOnlineOrOffline(soldBeforeSuspension, 'OFFLINE');
  for (const [actor, action] of [
    [seller, 'offline/confirm-arrangement'],
    [seller, 'offline/acknowledge-payment'],
    [buyer, 'offline/report-payment'],
    [buyer, 'handoff/confirm-receipt'],
    [seller, 'handoff/confirm-delivery'],
  ]) {
    await actor('post', `/orders/${soldBeforeOrder.id}/${action}`).send({}).expect(200);
  }
  assert.equal((await seller('get', `/listings/${soldBeforeSuspension.id}`).expect(200)).body.data.status, 'SOLD');
  await seller('patch', '/me')
    .send({ contact: { emailContactEnabled: true } })
    .expect(200);
  const socket = io(`http://127.0.0.1:${server.address().port}`, {
    transports: ['websocket'],
    extraHeaders: { Origin: config.origin },
    auth: { accessToken: tokens.seller },
    reconnection: false,
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const disconnected = new Promise((resolve) => socket.once('disconnect', () => resolve(true)));
  await buyer('post', `/admin/users/${ids.seller}/suspend`).send({ reason: 'Test' }).expect(403);
  await admin('post', `/admin/users/${ids.admin}/suspend`)
    .send({ reasonCode: 'POLICY', reason: 'Not a student' })
    .expect(404);
  await admin('post', `/admin/users/${ids.admin}/restore`)
    .send({ reason: 'Privileged peer change denied' })
    .expect(404);
  await admin('post', `/admin/users/${ids.seller}/suspend`).send({ reason: 'Missing code' }).expect(422);
  const suspendKey = randomUUID();
  const suspendBody = { reasonCode: 'POLICY', reason: 'Repeated policy violation' };
  const suspended = await admin('post', `/admin/users/${ids.seller}/suspend`, suspendKey)
    .send(suspendBody)
    .expect(200);
  assert.equal(suspended.body.data.status, 'SUSPENDED');
  const replayed = await admin('post', `/admin/users/${ids.seller}/suspend`, suspendKey)
    .send(suspendBody)
    .expect(200);
  assert.equal(replayed.body.data.status, 'SUSPENDED');
  await admin('post', `/admin/users/${ids.seller}/suspend`)
    .send(suspendBody)
    .expect(409);
  await seller('get', '/me').expect(401);
  await seller('get', '/me/listings').expect(401);
  await assert.rejects(identity.login({ email: 'seller@tcetmumbai.in', password: ctx.password }), (e) => e.status === 403);
  await assert.rejects(identity.refresh(sessions.seller.refreshToken), (e) => e.status === 401);
  assert.equal(
    await Promise.race([
      disconnected,
      new Promise((_, reject) => setTimeout(() => reject(Error('socket was not disconnected')), 5000)),
    ]),
    true,
  );
  await buyer('get', `/listings/${suspendItem.id}`).expect(404);
  await buyer('get', `/listings/${activeDuringSuspension.id}`).expect(404);
  await buyer('post', '/orders')
    .send({
      listingId: activeDuringSuspension.id,
      expectedPriceMinor: activeDuringSuspension.listing.priceMinor,
      expectedContentRevision: activeDuringSuspension.listing.contentRevision,
      paymentMethod: 'OFFLINE',
    })
    .expect(409);
  const restrictedOrder = await admin('get', `/admin/orders/${suspendOrder.id}`).expect(200);
  assert.equal(restrictedOrder.body.data.status, 'REVIEW_REQUIRED');
  assert.equal(restrictedOrder.body.data.reviewReason, 'PARTICIPANT_RESTRICTED');
  assert.equal(restrictedOrder.body.data.holdsClaim, true);
  await buyer('post', `/orders/${suspendOrder.id}/cancel`).send({}).expect(409);
  const cancelledSuspended = await admin('post', `/admin/orders/${suspendOrder.id}/resolve-review`)
    .send({
      expectedVersion: restrictedOrder.body.data.version,
      decision: 'CANCEL_ORDER',
      reason: 'Seller suspended; reviewed safe release',
    })
    .expect(200);
  assert.equal(cancelledSuspended.body.data.status, 'CANCELLED');
  const hiddenDuringSuspension = await admin('get', `/admin/listings/${suspendItem.id}`).expect(200);
  assert.equal(hiddenDuringSuspension.body.data.status, 'PENDING_REVIEW');
  await buyer('get', `/listings/${suspendItem.id}`).expect(404);

  // Restoration refuses unverified accounts, never revives old sessions or removed listings.
  const unverified = await User.create({
    email: 'unverified@tcetmumbai.in',
    name: 'Unverified',
    passwordHash: await bcrypt.hash(randomUUID(), 10),
    role: 'student',
    status: 'SUSPENDED',
  });
  await admin('post', `/admin/users/${unverified.id}/restore`)
    .send({ reason: 'No verification on file' })
    .expect(409);
  const restored = await admin('post', `/admin/users/${ids.seller}/restore`)
    .send({ reason: 'Appeal reviewed and approved' })
    .expect(200);
  assert.equal(restored.body.data.status, 'ACTIVE');
  await seller('get', '/me').expect(401);
  await assert.rejects(identity.refresh(sessions.seller.refreshToken), (e) => e.status === 401);
  const fresh = await identity.login({ email: 'seller@tcetmumbai.in', password: ctx.password });
  tokens.seller = fresh.accessToken;
  assert.equal((await seller('get', '/me').expect(200)).body.data.status, 'ACTIVE');
  const stillRemoved = await seller('get', `/listings/${active.id}`).expect(200);
  assert.equal(stillRemoved.body.data.status, 'REMOVED');
  const stillPending = await seller('get', `/listings/${suspendItem.id}`).expect(200);
  assert.equal(stillPending.body.data.status, 'PENDING_REVIEW');
  const stillWithdrawn = await seller('get', `/listings/${withdrawnBeforeSuspension.id}`).expect(200);
  assert.equal(stillWithdrawn.body.data.status, 'WITHDRAWN');
  const stillSold = await seller('get', `/listings/${soldBeforeSuspension.id}`).expect(200);
  assert.equal(stillSold.body.data.status, 'SOLD');
  assert.equal(stillSold.body.data.soldOrderId, soldBeforeOrder.id);
  assert.equal((await Order.findById(soldBeforeOrder.id)).status, 'COMPLETED');
  await seller('patch', `/listings/${withdrawnBeforeSuspension.id}`)
    .send({ expectedVersion: stillWithdrawn.body.data.version, title: 'Do not revive withdrawn' })
    .expect(409);
  assert.equal((await buyer('get', `/listings/${activeDuringSuspension.id}`).expect(200)).body.data.status, 'ACTIVE');
  await admin('post', `/admin/listings/${suspendItem.id}/approve`)
    .send({ expectedVersion: stillPending.body.data.version, contentRevision: stillPending.body.data.contentRevision })
    .expect(200);

  // Admin audit trail records each decision and is not editable by ordinary clients.
  const audits = await admin('get', '/admin/audit-logs?limit=100').expect(200);
  for (const [action, targetId] of [
    ['REMOVE', active.id],
    ['USER_SUSPEND', ids.seller],
    ['USER_RESTORE', ids.seller],
    ['CANCEL_ORDER', claimedOrder.id],
  ]) {
    assert.ok(
      audits.body.data.some((entry) => entry.action === action && entry.targetId === targetId),
      `missing audit ${action} for ${targetId}`,
    );
  }
  await seller('get', '/admin/audit-logs').expect(403);
  await request(app).get('/api/v1/admin/audit-logs').expect(401);
  await admin('patch', '/admin/audit-logs').send({}).expect(404);
  await admin('delete', `/admin/audit-logs/${audits.body.data[0].id}`).expect(404);
});

test('test-payment failure retry, dismissal, mismatch, conflicting captures and unmatched webhook review', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_payment_review' });
  const { app, config, admin, buyer, seller, other, provider, providerState, newActive, reserveOnlineOrOffline } = ctx;
  const signature = (providerOrderId, paymentId) =>
    createHmac('sha256', config.payments.secret).update(`${providerOrderId}|${paymentId}`).digest('hex');
  const checkoutFor = async (order, method = 'POST', key = randomUUID()) => {
    const path = `/orders/${order.id}/payment/checkout`;
    const response = await buyer(method === 'GET' ? 'get' : 'post', path, key).send(method === 'GET' ? undefined : {}).expect((r) => {
      assert.ok([200, 202].includes(r.status));
    });
    return response.body.data;
  };
  const setCheckoutDue = () => Checkout.updateMany({}, { nextCheckAt: new Date(0) });

  // Failed attempt keeps the reservation, allows retry on the same provider order, then confirms.
  const retryItem = await newActive('Retryable payment item', 32000);
  const retryOrder = await reserveOnlineOrOffline(retryItem, 'ONLINE_TEST');
  const ready = await checkoutFor(retryOrder);
  assert.equal(ready.state, 'READY');
  assert.equal(ready.checkout.amount, 32000);
  assert.equal(providerState.creates.length, 1);
  const retryCheckout = await Checkout.findOne({ orderId: retryOrder.id });
  providerState.orders.get(retryCheckout.providerOrderId).status = 'attempted';
  providerState.payments.set('pay_failed_1', {
    id: 'pay_failed_1',
    order_id: retryCheckout.providerOrderId,
    amount: 32000,
    currency: 'INR',
    status: 'failed',
    captured: false,
    amount_refunded: 0,
  });
  await setCheckoutDue();
  await paymentTick(provider, 0);
  const failedOrder = await buyer('get', `/orders/${retryOrder.id}`).expect(200);
  assert.equal(failedOrder.body.data.status, 'RESERVED');
  assert.equal(failedOrder.body.data.paymentStatus, 'TEST_FAILED');
  const failedAttempt = await Attempt.findOne({ providerPaymentId: 'pay_failed_1' });
  assert.equal(failedAttempt.status, 'FAILED');
  assert.ok(failedAttempt.firstFailedAt);
  await setCheckoutDue();
  const retryReady = await checkoutFor(retryOrder);
  assert.equal(retryReady.state, 'READY');
  assert.equal(retryReady.checkout.order_id, retryCheckout.providerOrderId);
  assert.equal(providerState.creates.length, 1);
  providerState.orders.set(retryCheckout.providerOrderId, {
    ...providerState.orders.get(retryCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 32000,
  });
  providerState.payments.set('pay_ok_1', {
    id: 'pay_ok_1',
    order_id: retryCheckout.providerOrderId,
    amount: 32000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  });
  const verifiedRetry = await buyer('post', `/orders/${retryOrder.id}/payment/verify`).send({
    razorpay_order_id: retryCheckout.providerOrderId,
    razorpay_payment_id: 'pay_ok_1',
    razorpay_signature: signature(retryCheckout.providerOrderId, 'pay_ok_1'),
  });
  assert.equal(verifiedRetry.status, 200);
  assert.equal(verifiedRetry.body.data.status, 'CONFIRMED');
  assert.equal(verifiedRetry.body.data.paymentStatus, 'TEST_SUCCEEDED');
  assert.equal(await Attempt.countDocuments({ orderId: retryOrder.id, status: 'FAILED' }), 1);
  assert.equal(await Attempt.countDocuments({ orderId: retryOrder.id, acceptedForOrder: true }), 1);

  // Dismissal/client failure records an event only and leaves authoritative state pending.
  const dismissItem = await newActive('Dismissed checkout item', 40000);
  const dismissOrder = await reserveOnlineOrOffline(dismissItem, 'ONLINE_TEST');
  await checkoutFor(dismissOrder);
  const dismissCheckout = await Checkout.findOne({ orderId: dismissOrder.id });
  await buyer('post', `/orders/${dismissOrder.id}/payment/dismissed`)
    .send({ reason: 'FORCED' })
    .expect(422);
  await seller('post', `/orders/${dismissOrder.id}/payment/dismissed`)
    .send({ reason: 'DISMISSED' })
    .expect(404);
  await other('post', `/orders/${dismissOrder.id}/payment/dismissed`)
    .send({ reason: 'DISMISSED' })
    .expect(404);
  const dismissed = await buyer('post', `/orders/${dismissOrder.id}/payment/dismissed`)
    .send({ reason: 'DISMISSED' })
    .expect(200);
  assert.equal(dismissed.body.data.status, 'RESERVED');
  assert.equal(dismissed.body.data.paymentStatus, 'TEST_PROCESSING');
  const dismissEvents = await buyer('get', `/orders/${dismissOrder.id}/events`).expect(200);
  assert.ok(dismissEvents.body.data.some((e) => e.eventType === 'DISMISSED'));
  const clientFailure = await buyer('post', `/orders/${dismissOrder.id}/payment/dismissed`)
    .send({ reason: 'CLIENT_FAILURE', errorCode: 'NETWORK' })
    .expect(200);
  assert.equal(clientFailure.body.data.status, 'RESERVED');
  assert.equal(clientFailure.body.data.paymentStatus, 'TEST_PROCESSING');
  assert.ok(
    (await buyer('get', `/orders/${dismissOrder.id}/events`).expect(200)).body.data.some(
      (e) => e.eventType === 'CLIENT_FAILURE',
    ),
  );
  providerState.orders.set(dismissCheckout.providerOrderId, {
    ...providerState.orders.get(dismissCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 40000,
  });
  providerState.payments.set('pay_dismiss_ok', {
    id: 'pay_dismiss_ok',
    order_id: dismissCheckout.providerOrderId,
    amount: 40000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  });
  const dismissedVerified = await buyer('post', `/orders/${dismissOrder.id}/payment/verify`).send({
    razorpay_order_id: dismissCheckout.providerOrderId,
    razorpay_payment_id: 'pay_dismiss_ok',
    razorpay_signature: signature(dismissCheckout.providerOrderId, 'pay_dismiss_ok'),
  });
  assert.equal(dismissedVerified.status, 200);
  assert.equal(dismissedVerified.body.data.status, 'CONFIRMED');

  // Mismatched amount is retained for review and never accepts the attempt or steals the claim.
  const mismatchItem = await newActive('Mismatched amount item', 28000);
  const mismatchOrder = await reserveOnlineOrOffline(mismatchItem, 'ONLINE_TEST');
  await checkoutFor(mismatchOrder);
  const mismatchCheckout = await Checkout.findOne({ orderId: mismatchOrder.id });
  providerState.orders.set(mismatchCheckout.providerOrderId, {
    ...providerState.orders.get(mismatchCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 28000,
  });
  providerState.payments.set('pay_mismatch', {
    id: 'pay_mismatch',
    order_id: mismatchCheckout.providerOrderId,
    amount: 27000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  });
  const mismatch = await buyer('post', `/orders/${mismatchOrder.id}/payment/verify`).send({
    razorpay_order_id: mismatchCheckout.providerOrderId,
    razorpay_payment_id: 'pay_mismatch',
    razorpay_signature: signature(mismatchCheckout.providerOrderId, 'pay_mismatch'),
  });
  assert.equal(mismatch.status, 200);
  assert.equal(mismatch.body.data.status, 'REVIEW_REQUIRED');
  assert.equal(mismatch.body.data.paymentStatus, 'TEST_REVIEW_REQUIRED');
  assert.equal(await Attempt.countDocuments({ orderId: mismatchOrder.id, acceptedForOrder: true }), 0);
  const mismatchAttempt = await Attempt.findOne({ providerPaymentId: 'pay_mismatch' });
  assert.equal(mismatchAttempt.status, 'REVIEW_REQUIRED');
  assert.equal(mismatchAttempt.observedAmountMinor, 27000);
  const mismatchAdmin = await admin('get', `/admin/orders/${mismatchOrder.id}`).expect(200);
  assert.equal(mismatchAdmin.body.data.reviewReason, 'PROVIDER_EVIDENCE_REQUIRES_REVIEW');
  assert.equal(mismatchAdmin.body.data.holdsClaim, true);
  const mismatchCancelled = await admin('post', `/admin/orders/${mismatchOrder.id}/resolve-review`)
    .send({
      expectedVersion: mismatchAdmin.body.data.version,
      decision: 'CANCEL_ORDER',
      reason: 'Provider amount mismatch; release for eligible buyer',
    })
    .expect(200);
  assert.equal(mismatchCancelled.body.data.status, 'CANCELLED');
  const mismatchListing = await seller('get', `/listings/${mismatchItem.id}`).expect(200);
  assert.equal(mismatchListing.body.data.status, 'ACTIVE');
  assert.equal(mismatchListing.body.data.claimOrderId, null);
  await other('post', '/orders')
    .send({
      listingId: mismatchItem.id,
      expectedPriceMinor: mismatchItem.listing.priceMinor,
      expectedContentRevision: mismatchItem.listing.contentRevision,
      paymentMethod: 'OFFLINE',
    })
    .expect(201);

  async function expectMismatchReview(label, buildPayment, checkAttempt) {
    const item = await newActive(label, 26000);
    const order = await reserveOnlineOrOffline(item, 'ONLINE_TEST');
    await checkoutFor(order);
    const checkout = await Checkout.findOne({ orderId: order.id });
    providerState.orders.set(checkout.providerOrderId, {
      ...providerState.orders.get(checkout.providerOrderId),
      status: 'paid',
      amount_due: 0,
      amount_paid: 26000,
    });
    const pid = `pay_${label.replace(/\W/g, '')}`;
    providerState.payments.set(pid, buildPayment(pid, checkout.providerOrderId));
    const response = await buyer('post', `/orders/${order.id}/payment/verify`).send({
      razorpay_order_id: checkout.providerOrderId,
      razorpay_payment_id: pid,
      razorpay_signature: signature(checkout.providerOrderId, pid),
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.data.status, 'REVIEW_REQUIRED');
    assert.equal(response.body.data.paymentStatus, 'TEST_REVIEW_REQUIRED');
    assert.equal(await Attempt.countDocuments({ orderId: order.id, acceptedForOrder: true }), 0);
    const attempt = await Attempt.findOne({ orderId: order.id });
    assert.equal(attempt.status, 'REVIEW_REQUIRED');
    checkAttempt(attempt);
    const adminView = await admin('get', `/admin/orders/${order.id}`).expect(200);
    assert.equal(adminView.body.data.holdsClaim, true);
    const resolved = await admin('post', `/admin/orders/${order.id}/resolve-review`)
      .send({
        expectedVersion: adminView.body.data.version,
        decision: 'CANCEL_ORDER',
        reason: 'Provider evidence mismatch reviewed',
      })
      .expect(200);
    assert.equal(resolved.body.data.status, 'CANCELLED');
    assert.equal((await seller('get', `/listings/${item.id}`).expect(200)).body.data.status, 'ACTIVE');
  }
  await expectMismatchReview(
    'Currency mismatch item',
    (pid, oid) => ({
      id: pid,
      order_id: oid,
      amount: 26000,
      currency: 'USD',
      status: 'captured',
      captured: true,
      amount_refunded: 0,
    }),
    (attempt) => assert.equal(attempt.observedCurrency, 'USD'),
  );
  await expectMismatchReview(
    'Refunded capture item',
    (pid, oid) => ({
      id: pid,
      order_id: oid,
      amount: 26000,
      currency: 'INR',
      status: 'captured',
      captured: true,
      amount_refunded: 5000,
    }),
    (attempt) => assert.equal(attempt.amountRefundedMinor, 5000),
  );
  await expectMismatchReview(
    'Wrong provider order item',
    (pid) => ({
      id: pid,
      order_id: 'order_someone_else',
      amount: 26000,
      currency: 'INR',
      status: 'captured',
      captured: true,
      amount_refunded: 0,
    }),
    () => {},
  );

  // A second verified capture for one order never becomes accepted and enters review.
  const extraItem = await newActive('Conflicting capture item', 45000);
  const extraOrder = await reserveOnlineOrOffline(extraItem, 'ONLINE_TEST');
  await checkoutFor(extraOrder);
  const extraCheckout = await Checkout.findOne({ orderId: extraOrder.id });
  providerState.orders.set(extraCheckout.providerOrderId, {
    ...providerState.orders.get(extraCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 45000,
  });
  for (const id of ['pay_extra_a', 'pay_extra_b']) {
    providerState.payments.set(id, {
      id,
      order_id: extraCheckout.providerOrderId,
      amount: 45000,
      currency: 'INR',
      status: 'captured',
      captured: true,
      amount_refunded: 0,
    });
  }
  await buyer('post', `/orders/${extraOrder.id}/payment/verify`)
    .send({
      razorpay_order_id: extraCheckout.providerOrderId,
      razorpay_payment_id: 'pay_extra_a',
      razorpay_signature: signature(extraCheckout.providerOrderId, 'pay_extra_a'),
    })
    .expect(200);
  const extraSecond = await buyer('post', `/orders/${extraOrder.id}/payment/verify`)
    .send({
      razorpay_order_id: extraCheckout.providerOrderId,
      razorpay_payment_id: 'pay_extra_b',
      razorpay_signature: signature(extraCheckout.providerOrderId, 'pay_extra_b'),
    });
  assert.equal(extraSecond.status, 200);
  assert.equal(extraSecond.body.data.status, 'REVIEW_REQUIRED');
  assert.equal(await Attempt.countDocuments({ orderId: extraOrder.id, acceptedForOrder: true }), 1);
  assert.equal((await Attempt.findOne({ providerPaymentId: 'pay_extra_a' })).acceptedForOrder, true);
  assert.equal((await Attempt.findOne({ providerPaymentId: 'pay_extra_b' })).acceptedForOrder, false);
  assert.equal((await Attempt.findOne({ providerPaymentId: 'pay_extra_b' })).status, 'SUCCEEDED');
  const extraAdmin = await admin('get', `/admin/orders/${extraOrder.id}`).expect(200);
  assert.equal(extraAdmin.body.data.holdsClaim, true);
  const returned = await admin('post', `/admin/orders/${extraOrder.id}/resolve-review`)
    .send({
      expectedVersion: extraAdmin.body.data.version,
      decision: 'RETURN_TO_CONFIRMED',
      reason: 'Original accepted capture validated; extra capture retained for review',
    })
    .expect(200);
  assert.equal(returned.body.data.status, 'CONFIRMED');
  assert.equal(returned.body.data.paymentStatus, 'TEST_SUCCEEDED');
  assert.equal(await Attempt.countDocuments({ orderId: extraOrder.id, acceptedForOrder: true }), 1);
  await seller('post', `/orders/${extraOrder.id}/payment/verify`)
    .send({ razorpay_order_id: extraCheckout.providerOrderId, razorpay_payment_id: 'pay_extra_a', razorpay_signature: signature(extraCheckout.providerOrderId, 'pay_extra_a') })
    .expect(404);

  // Concurrent verification workers can accept at most one of two verified captures.
  const parallelItem = await newActive('Concurrent capture item', 29000);
  const parallelOrder = await reserveOnlineOrOffline(parallelItem, 'ONLINE_TEST');
  await checkoutFor(parallelOrder);
  const parallelCheckout = await Checkout.findOne({ orderId: parallelOrder.id });
  providerState.orders.set(parallelCheckout.providerOrderId, {
    ...providerState.orders.get(parallelCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 29000,
  });
  for (const id of ['pay_parallel_a', 'pay_parallel_b']) {
    providerState.payments.set(id, {
      id,
      order_id: parallelCheckout.providerOrderId,
      amount: 29000,
      currency: 'INR',
      status: 'captured',
      captured: true,
      amount_refunded: 0,
    });
  }
  const [parallelA, parallelB] = await Promise.all([
    buyer('post', `/orders/${parallelOrder.id}/payment/verify`).send({
      razorpay_order_id: parallelCheckout.providerOrderId,
      razorpay_payment_id: 'pay_parallel_a',
      razorpay_signature: signature(parallelCheckout.providerOrderId, 'pay_parallel_a'),
    }),
    buyer('post', `/orders/${parallelOrder.id}/payment/verify`).send({
      razorpay_order_id: parallelCheckout.providerOrderId,
      razorpay_payment_id: 'pay_parallel_b',
      razorpay_signature: signature(parallelCheckout.providerOrderId, 'pay_parallel_b'),
    }),
  ]);
  assert.ok(parallelA.status < 500, `unexpected status ${parallelA.status}`);
  assert.ok(parallelB.status < 500, `unexpected status ${parallelB.status}`);
  assert.equal(await Attempt.countDocuments({ orderId: parallelOrder.id, acceptedForOrder: true }), 1);
  assert.equal(
    await Attempt.countDocuments({
      providerPaymentId: { $in: ['pay_parallel_a', 'pay_parallel_b'] },
    }),
    2,
  );
  const parallelAccepted = await Attempt.findOne({ orderId: parallelOrder.id, acceptedForOrder: true });
  assert.equal(parallelAccepted.status, 'SUCCEEDED');

  // Signed webhook processing survives a transient provider failure, retries once, and ignores stale failures.
  const hookItem = await newActive('Webhook recovery item', 33000);
  const hookOrder = await reserveOnlineOrOffline(hookItem, 'ONLINE_TEST');
  await checkoutFor(hookOrder);
  const hookCheckout = await Checkout.findOne({ orderId: hookOrder.id });
  providerState.orders.set(hookCheckout.providerOrderId, {
    ...providerState.orders.get(hookCheckout.providerOrderId),
    status: 'paid',
    amount_due: 0,
    amount_paid: 33000,
  });
  providerState.payments.set('pay_hook_ok', {
    id: 'pay_hook_ok',
    order_id: hookCheckout.providerOrderId,
    amount: 33000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  });
  const signWebhook = (body) => createHmac('sha256', config.payments.webhook).update(body).digest('hex');
  const postHook = (body, sig, eventId = 'evt_unmatched') =>
    request(app)
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-event-id', eventId)
      .set('X-Razorpay-Signature', sig)
      .send(body);
  const rawHook = JSON.stringify({
    account_id: 'fixture',
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: 'pay_hook_ok', order_id: hookCheckout.providerOrderId } },
    },
  });
  await postHook(rawHook, signWebhook(rawHook), 'evt_hook_ok').expect(202);
  providerState.failPaymentIds.add('pay_hook_ok');
  await paymentTick(provider, 0);
  let hookEvent = await Inbox.findOne({ eventKey: 'id:evt_hook_ok' });
  assert.equal(hookEvent.state, 'RETRYABLE');
  assert.equal((await Order.findById(hookOrder.id)).status, 'RESERVED');
  providerState.failPaymentIds.delete('pay_hook_ok');
  await Inbox.updateOne({ _id: hookEvent.id }, { nextAttemptAt: new Date(0) });
  await paymentTick(provider, 0);
  hookEvent = await Inbox.findById(hookEvent.id);
  assert.equal(hookEvent.state, 'PROCESSED');
  let hookFresh = await Order.findById(hookOrder.id);
  assert.equal(hookFresh.status, 'CONFIRMED');
  assert.equal(hookFresh.paymentStatus, 'TEST_SUCCEEDED');
  assert.equal(await Attempt.countDocuments({ orderId: hookOrder.id, acceptedForOrder: true }), 1);
  providerState.payments.set('pay_hook_failed_second', {
    id: 'pay_hook_failed_second',
    order_id: hookCheckout.providerOrderId,
    amount: 33000,
    currency: 'INR',
    status: 'failed',
    captured: false,
    amount_refunded: 0,
  });
  const rawFailed = JSON.stringify({
    account_id: 'fixture',
    event: 'payment.failed',
    payload: {
      payment: { entity: { id: 'pay_hook_failed_second', order_id: hookCheckout.providerOrderId } },
    },
  });
  await postHook(rawFailed, signWebhook(rawFailed), 'evt_hook_failed').expect(202);
  await paymentTick(provider, 0);
  assert.equal((await Inbox.findOne({ eventKey: 'id:evt_hook_failed' })).state, 'PROCESSED');
  hookFresh = await Order.findById(hookOrder.id);
  assert.equal(hookFresh.status, 'CONFIRMED');
  assert.equal(hookFresh.paymentStatus, 'TEST_SUCCEEDED');
  assert.equal(await Attempt.countDocuments({ orderId: hookOrder.id, acceptedForOrder: true }), 1);
  const outboxAfterStaleFailure = await Outbox.countDocuments({ 'payload.targetId': hookOrder.id });
  await postHook(rawHook, signWebhook(rawHook), 'evt_hook_ok').expect(202);
  assert.equal(await Inbox.countDocuments({ eventKey: 'id:evt_hook_ok' }), 1);
  await paymentTick(provider, 0);
  assert.equal(
    await Outbox.countDocuments({ 'payload.targetId': hookOrder.id }),
    outboxAfterStaleFailure,
  );

  // Unmatched signed webhooks are stored, retried, surface in admin review and never create orders.
  const orderCountBefore = await Order.countDocuments();
  const rawUnmatched = JSON.stringify({
    account_id: 'fixture',
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_unknown', order_id: 'order_unknown_mapping' } } },
  });
  await postHook(rawUnmatched, signWebhook(rawUnmatched)).expect(202);
  const conflict = await postHook(rawUnmatched + ' ', signWebhook(rawUnmatched + ' ')).expect(409);
  assert.equal(conflict.body.error.code, 'EVENT_CONFLICT');
  await postHook(rawUnmatched + ' ', signWebhook(rawUnmatched) + ' ').expect(400);
  const modified = rawUnmatched.replace('order_unknown_mapping', 'order_other');
  await postHook(modified, signWebhook(modified)).expect(409);
  const inbox = await Inbox.findOne({ eventKey: 'id:evt_unmatched' });
  assert.equal(inbox.state, 'RECEIVED');
  await paymentTick(provider, 0);
  const retried = await Inbox.findById(inbox.id);
  assert.equal(retried.state, 'RETRYABLE');
  assert.equal(retried.attemptCount, 1);
  for (let n = 2; n <= 10; n++) {
    await Inbox.updateOne({ _id: inbox.id }, { nextAttemptAt: new Date(0) });
    await paymentTick(provider, 0);
  }
  const exhausted = await Inbox.findById(inbox.id);
  assert.equal(exhausted.state, 'REVIEW_REQUIRED');
  const reviewEvents = await admin('get', '/admin/payment-events?state=REVIEW_REQUIRED').expect(200);
  assert.ok(reviewEvents.body.data.some((row) => row.id === inbox.id));
  const detail = await admin('get', `/admin/payment-events/${inbox.id}`).expect(200);
  assert.equal(detail.body.data.eventType, 'payment.captured');
  await admin('post', `/admin/payment-events/${inbox.id}/reconcile`)
    .send({ reason: 'Provider mapping still unresolved; retry carefully' })
    .expect(202);
  const requeued = await Inbox.findById(inbox.id);
  assert.equal(requeued.state, 'RETRYABLE');
  assert.equal(await Order.countDocuments(), orderCountBefore);
  await admin('post', `/admin/orders/${extraOrder.id}/reconcile`).send({ reason: 'Recheck open checkout' }).expect(202);
  await seller('post', `/admin/payment-events/${inbox.id}/reconcile`).send({ reason: 'No' }).expect(403);
});
