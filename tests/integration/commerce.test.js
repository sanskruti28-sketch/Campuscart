import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { io } from 'socket.io-client';
import { realtime } from '../../server/src/modules/messaging/routes.js';
import { paymentTick } from '../../server/src/modules/payments/service.js';
import { Inbox, Attempt } from '../../server/src/modules/payments/models.js';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { User } from '../../server/src/modules/auth/models.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { Category, connect, migrate, Outbox } from '../../server/src/database.js';
import { createApp } from '../../server/src/app.js';
import { Order } from '../../server/src/modules/orders/models.js';
import { Listing } from '../../server/src/modules/listings/models.js';

test('moderation, discovery, protected photo, concurrent reservations and offline handoff', async (t) => {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name: 'campuscart_ci_commerce' });
  await migrate();
  const config = {
    origin: 'http://127.0.0.1:5173',
    domains: ['tcetmumbai.in'],
    outboxKey: randomBytes(32),
    keys: { access: randomBytes(32), refresh: randomBytes(32) },
  };
  const identity = identityService(config);
  const blobs = new Map();
  config.payments = {
    key: 'rzp_test_fixture',
    secret: randomBytes(32).toString('hex'),
    webhook: randomBytes(32).toString('hex'),
    account: 'fixture',
    max: 1000000,
  };
  let providerOrder,
    payment,
    creates = 0;
  const provider = {
    create: async (receipt, amount) => {
      creates++;
      return (providerOrder = {
        id: 'order_fixture',
        receipt,
        amount,
        currency: 'INR',
        status: 'created',
        amount_due: amount,
        amount_paid: 0,
      });
    },
    order: async () => providerOrder,
    payments: async () => (payment ? [payment] : []),
    payment: async () => payment,
  };
  const app = createApp({
    ready: async () => true,
    identity,
    config,
    payments: provider,
    media: (() => {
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
    })(),
  });
  const password = randomBytes(24).toString('hex'),
    passwordHash = await bcrypt.hash(password, 10);
  const actors = {},
    tokens = {};
  for (const name of ['admin', 'seller', 'buyer', 'competitor']) {
    const email = `${name}@tcetmumbai.in`;
    await User.create({
      email,
      name,
      passwordHash,
      role: name === 'admin' ? 'admin' : 'student',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    });
    const { accessToken } = await identity.login({ email, password });
    tokens[name] = accessToken;
    const agent = request(app);
    actors[name] = (method, path, key = randomUUID()) =>
      agent[method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Idempotency-Key', key);
  }
  const { seller, buyer, admin, competitor } = actors;
  const category = await Category.findOne();
  const draft = await seller('post', '/listings')
    .send({
      categoryId: category.id,
      title: 'Calculus',
      description: 'Used textbook',
      priceMinor: 24000,
      condition: 'GOOD',
    })
    .expect(201);
  const id = draft.body.data.id;
  await buyer('get', `/listings/${id}`).expect(404);
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'green' } })
    .png()
    .toBuffer();
  const uploaded = await seller('post', `/listings/${id}/images`)
    .field('expectedVersion', '0')
    .attach('image', image, 'book.png')
    .expect(201);
  const photo = uploaded.body.data.images[0].secureUrl;
  await request(app).get(photo).expect(401);
  const guestItem = `/api/v1/catalog/${id}`;
  const guestImage = `/api/v1/media/catalog/${id}/images/0`;
  await request(app).get(guestItem).expect(404);
  await request(app).get(guestImage).expect(404);
  await seller('post', `/listings/${id}/submit`).send({ expectedVersion: 1 }).expect(200);
  await admin('post', `/admin/listings/${id}/approve`)
    .send({ expectedVersion: 1, contentRevision: 1 })
    .expect(409);
  await admin('post', `/admin/listings/${id}/approve`)
    .send({ expectedVersion: 2, contentRevision: 2 })
    .expect(200);
  const found = await buyer('get', '/listings?q=Calculus&minPriceMinor=100').expect(200);
  assert.equal(found.body.data[0].id, id);
  const catalog = await request(app).get('/api/v1/catalog?q=Calculus').expect(200);
  assert.deepEqual(catalog.body.data.map(row=>row.id), [id]);
  assert.equal(catalog.body.meta.page, 1);
  assert.equal(catalog.body.meta.total, 1);
  assert.equal(catalog.body.meta.hasMore, false);
  const emptyPage = await request(app).get('/api/v1/catalog?page=2&limit=1').expect(200);
  assert.deepEqual(emptyPage.body.data, []);
  assert.equal(emptyPage.body.meta.page, 2);
  await request(app).get('/api/v1/catalog?cursor=opaque').expect(422);
  await request(app).get('/api/v1/catalog?page=0').expect(422);
  const ownerPage = await seller('get', '/me/listings?limit=1&page=1').expect(200);
  assert.equal(ownerPage.body.meta.total, 1);
  const adminPage = await admin('get', '/admin/listings?limit=1&page=1').expect(200);
  assert.equal(adminPage.body.meta.total, 1);
  const published = (await request(app).get(guestItem).expect(200)).body.data;
  for (const field of ['seller','viewer','contact','moderation']) assert.equal(published[field], undefined);
  assert.deepEqual(published.images,[{secureUrl:guestImage}]);
  await request(app).get(guestImage).expect(200).expect('Content-Type', /webp/);
  await request(app).get(`/api/v1/listings/${id}/contact`).expect(401);
  await request(app).post('/api/v1/orders').send({listingId:id}).expect(401);
  await request(app).post('/api/v1/listings').send({title:'New listing'}).expect(401);
  await buyer('get', photo.slice(7)).expect(200).expect('Content-Type', /webp/);
  await buyer('put', `/me/wishlist/${id}`).expect(201);
  const started = await buyer('post', '/conversations').send({ listingId: id }).expect(201);
  const cid = started.body.data.id;
  await competitor('get', `/conversations/${cid}/messages`).expect(404);
  const server = createServer(app),
    gateway = realtime(server, identity, config.origin);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const socket = io(`http://127.0.0.1:${server.address().port}`, {
    transports: ['websocket'],
    extraHeaders: { Origin: config.origin },
    auth: { accessToken: tokens.buyer },
    reconnection: false,
  });
  t.after(async () => {
    socket.disconnect();
    await gateway.io.close();
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  const payload = { clientMessageId: randomUUID(), body: 'Is this book available?' };
  const ack = await socket.timeout(3000).emitWithAck('message:send', { conversationId: cid, ...payload });
  assert.equal(ack.success, true);
  await buyer('post', `/conversations/${cid}/messages`).send(payload).expect(200);
  const history = await seller('get', `/conversations/${cid}/messages`).expect(200);
  assert.equal(history.body.data.length, 1);
  await buyer('post', `/conversations/${cid}/messages`)
    .send({ ...payload, body: 'Different content' })
    .expect(409);
  const second = await buyer('post', `/conversations/${cid}/messages`)
    .send({ clientMessageId: randomUUID(), body: 'Can we meet on campus?' })
    .expect(201);
  const latest = await seller('get', `/conversations/${cid}/messages?limit=1&page=1`).expect(200);
  assert.deepEqual(
    latest.body.data.map((m) => m.id),
    [second.body.data.id],
  );
  const conversations = await seller('get', '/conversations?limit=10').expect(200);
  assert.equal(conversations.body.data[0].id, cid);
  assert.equal(conversations.body.data[0].lastMessagePreview.body, 'Can we meet on campus?');
  assert.equal(conversations.body.data[0].lastMessagePreview.sequence, 2);
  assert.equal(latest.body.meta.page, 1);
  assert.equal(latest.body.meta.total, 2);
  assert.equal(latest.body.meta.hasMore, true);
  const earlier = await seller('get', `/conversations/${cid}/messages?limit=1&page=2`).expect(200);
  assert.deepEqual(
    earlier.body.data.map((m) => m.id),
    [history.body.data[0].id],
  );
  assert.equal(earlier.body.meta.hasMore, false);
  await seller('get', `/conversations/${cid}/messages?cursor=opaque`).expect(422);
  await seller('get', `/conversations/${cid}/messages?after=opaque`).expect(422);
  await seller('get', `/conversations/${cid}/messages?page=0`).expect(422);
  assert.equal((await seller('get', `/conversations/${cid}`)).body.data.unreadCount, 2);
  assert.equal((await buyer('get', `/conversations/${cid}`)).body.data.unreadCount, 0);
  const reported = await seller('post', '/reports')
    .send({
      targetType: 'MESSAGE',
      targetId: ack.data.message.id,
      reasonCode: 'OTHER',
      description: 'Synthetic moderation example',
    })
    .expect(201);
  const reportPath = `/admin/reports/${reported.body.data.id}`;
  await admin('post', `${reportPath}/claim`).send({ expectedVersion: 0 }).expect(200);
  await admin('post', `${reportPath}/remove-message`)
    .send({ expectedVersion: 1, reason: 'Synthetic review' })
    .expect(200);
  const redacted = await buyer('get', `/conversations/${cid}/messages`).expect(200);
  assert.equal(redacted.body.data.find((m) => m.sequence === 1).body, 'Message removed');
  assert.equal((await seller('get', `/conversations/${cid}`)).body.data.unreadCount, 1);
  assert.deepEqual(
    (await seller('get', '/me/reports?status=OPEN').expect(200)).body.data,
    [],
  );
  const inReviewReports = await seller('get', '/me/reports?status=IN_REVIEW').expect(200);
  assert.equal(inReviewReports.body.data[0].id, reported.body.data.id);
  const adminInReview = await admin(
    'get',
    '/admin/reports?status=IN_REVIEW&targetType=MESSAGE',
  ).expect(200);
  assert.equal(adminInReview.body.data.length, 1);
  assert.equal(adminInReview.body.data[0].reporter.name, 'seller');
  const reporterView = await seller('get', `/me/reports/${reported.body.data.id}`).expect(200);
  assert.equal(reporterView.body.data.reporterId, undefined);
  assert.equal(reporterView.body.data.evidenceImages, undefined);
  await buyer('get', `/me/reports/${reported.body.data.id}`).expect(404);
  await buyer('get', `/admin/reports/${reported.body.data.id}`).expect(403);
  assert.deepEqual(
    (await admin('get', '/admin/users?status=SUSPENDED&q=tcetmumbai').expect(200)).body.data,
    [],
  );
  for (const lastReadMessageId of [second.body.data.id, ack.data.message.id]) {
    const read = await seller('put', `/conversations/${cid}/read`).send({ lastReadMessageId }).expect(200);
    assert.equal(read.body.data.lastReadSequence, 2);
    assert.equal(read.body.data.unreadCount, 0);
  }
  const input = {
    listingId: id,
    expectedPriceMinor: 24000,
    expectedContentRevision: 2,
    paymentMethod: 'OFFLINE',
  };
  await seller('post', '/orders').send(input).expect(403);
  await buyer('post', '/orders')
    .send({ ...input, expectedContentRevision: 1 })
    .expect(409);
  const key = randomUUID();
  const race = await Promise.all([
    buyer('post', '/orders', key).send(input),
    competitor('post', '/orders', key).send(input),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const win = race[0].status === 201 ? buyer : competitor,
    other = win === buyer ? competitor : buyer;
  const order = race.find((r) => r.status === 201).body.data.id;
  await win('post', '/orders', key).send(input).expect(200);
  const activeBuyer = await win('get', '/me/dashboard').expect(200);
  assert.ok(activeBuyer.body.data.buying.activeOrders.some((o) => o.id === order && o.status === 'RESERVED'));
  const activeSeller = await seller('get', '/me/dashboard').expect(200);
  assert.ok(activeSeller.body.data.selling.activeOrders.some((o) => o.id === order && o.status === 'RESERVED'));
  const claimedListing = await seller('get', `/listings/${id}`).expect(200);
  assert.equal(claimedListing.body.data.claimOrderId, order);
  assert.equal(claimedListing.body.data.soldOrderId, null);
  const moderationHistory = await seller('get', `/me/listings/${id}/reviews`).expect(200);
  assert.equal(moderationHistory.body.data.length, 1);
  assert.equal(moderationHistory.body.data[0].action, 'APPROVE');
  assert.ok(moderationHistory.body.data[0].createdAt);
  assert.ok(claimedListing.body.data.moderation.createdAt);
  await buyer('get', `/me/listings/${id}/reviews`).expect(404);
  await request(app).get(guestItem).expect(404);
  await request(app).get(guestImage).expect(404);
  await win('post', '/orders', key)
    .send({ ...input, expectedPriceMinor: 25000 })
    .expect(409);
  await other('get', `/orders/${order}`).expect(404);
  for (const [actor, action] of [
    [seller, 'offline/confirm-arrangement'],
    [seller, 'offline/acknowledge-payment'],
    [win, 'offline/report-payment'],
    [win, 'handoff/confirm-receipt'],
    [seller, 'handoff/confirm-delivery'],
  ]) {
    await actor('post', `/orders/${order}/${action}`).send({}).expect(200);
  }
  assert.equal((await Listing.findById(id)).status, 'SOLD');
  assert.equal((await Order.findById(order)).paymentStatus, 'OFFLINE_ACKNOWLEDGED');
  assert.equal(await Order.countDocuments({ holdsClaim: true }), 0);
  assert.equal(creates, 0);
  const soldListing = await seller('get', `/listings/${id}`).expect(200);
  assert.equal(soldListing.body.data.soldOrderId, order);
  assert.equal(soldListing.body.data.claimOrderId, null);
  const buyerAccount = await User.findOne({ email: 'buyer@tcetmumbai.in' });
  const completedNotice = await Outbox.findOne({
    type: 'NOTICE',
    'payload.userId': buyerAccount._id,
    'payload.targetType': 'ORDER',
    'payload.targetId': order,
  }).sort({ _id: -1 });
  assert.ok(completedNotice);
  await gateway.notify(completedNotice);
  const notifications = await buyer('get', '/me/notifications?limit=20').expect(200);
  const completed = notifications.body.data.find(
    (n) => n.title === 'Order completed' && n.targetId === order,
  );
  assert.ok(completed);
  assert.match(completed.body, /is now completed/i);
  const original = await Listing.findById(id);
  const onlineItem = await Listing.create({
    sellerId: original.sellerId,
    title: 'Second book',
    description: 'Test fixture',
    priceMinor: 24000,
    condition: 'GOOD',
    categoryId: category.id,
    images: original.images,
    status: 'ACTIVE',
    contentRevision: 1,
    approvedRevision: 1,
  });
  const online = await buyer('post', '/orders')
    .send({ ...input, listingId: onlineItem.id, expectedContentRevision: 1, paymentMethod: 'ONLINE_TEST' })
    .expect(201);
  const oid = online.body.data.id,
    path = `/orders/${oid}/payment`;
  const sales = await seller('get', '/me/orders?side=selling&limit=1&page=1').expect(200);
  assert.deepEqual(
    sales.body.data.map((o) => o.id),
    [oid],
  );
  assert.equal(sales.body.meta.page, 1);
  assert.equal(sales.body.meta.total, 2);
  assert.equal(sales.body.meta.hasMore, true);
  const older = await seller('get', '/me/orders?side=selling&limit=1&page=2').expect(200);
  assert.deepEqual(
    older.body.data.map((o) => o.id),
    [order],
  );
  assert.equal(older.body.meta.hasMore, false);
  await seller('get', '/me/orders?side=selling&page=0').expect(422);
  await seller('get', '/me/orders?side=selling&limit=101').expect(422);
  await seller('get', '/me/orders?side=selling&cursor=opaque').expect(422);
  const filtered = await seller(
    'get',
    '/me/orders?side=selling&paymentMethod=OFFLINE&status=COMPLETED',
  ).expect(200);
  assert.deepEqual(
    filtered.body.data.map((o) => o.id),
    [order],
  );
  const timeline = await seller('get', `/orders/${order}/events?limit=1&page=1`).expect(200);
  const next = await seller('get', `/orders/${order}/events?limit=1&page=2`).expect(200);
  assert.notEqual(timeline.body.data[0].id, next.body.data[0].id);
  assert.equal(timeline.body.meta.page, 1);
  assert.equal(timeline.body.meta.hasMore, true);
  assert.equal(next.body.meta.page, 2);
  await buyer('post', `${path}/checkout`).send({}).expect(200);
  await buyer('post', `${path}/checkout`).send({}).expect(200);
  assert.equal(creates, 1);
  const raw = JSON.stringify({
    account_id: 'fixture',
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_fixture', order_id: 'order_fixture' } } },
  });
  const hook = (body, sig) =>
    request(app)
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-event-id', 'fixture-event')
      .set('X-Razorpay-Signature', sig)
      .send(body);
  const sig = createHmac('sha256', config.payments.webhook).update(raw).digest('hex');
  await hook(raw + ' ', sig).expect(400);
  await hook(raw, sig).expect(202);
  await hook(raw, sig).expect(202);
  assert.equal(await Inbox.countDocuments(), 1);
  providerOrder = { ...providerOrder, status: 'paid', amount_due: 0, amount_paid: 24000 };
  payment = {
    id: 'pay_fixture',
    order_id: 'order_fixture',
    amount: 24000,
    currency: 'INR',
    status: 'captured',
    captured: true,
    amount_refunded: 0,
  };
  await paymentTick(provider);
  assert.equal((await Order.findById(oid)).status, 'CONFIRMED');
  const verify = {
    razorpay_order_id: 'order_fixture',
    razorpay_payment_id: 'pay_fixture',
    razorpay_signature: createHmac('sha256', config.payments.secret)
      .update('order_fixture|pay_fixture')
      .digest('hex'),
  };
  await buyer('post', `${path}/verify`)
    .send({ ...verify, razorpay_signature: '0'.repeat(64) })
    .expect(400);
  await buyer('post', `${path}/verify`).send(verify).expect(200);
  assert.equal(await Attempt.countDocuments({ acceptedForOrder: true }), 1);
  const metrics = await admin('get', '/admin/dashboard').expect(200);
  assert.equal(metrics.body.data.period.testPayments.acceptedAmountMinor, 24000);
  assert.equal(metrics.body.data.period.offlineAcknowledgedCount, 1);
  const completedOrders = await admin(
    'get',
    '/admin/orders?paymentMethod=OFFLINE&status=COMPLETED',
  ).expect(200);
  assert.deepEqual(completedOrders.body.data.map((o) => o.id), [order]);
  const processedEvents = await admin('get', '/admin/payment-events?state=PROCESSED').expect(200);
  assert.equal(processedEvents.body.data.length, 1);
  await buyer('get', '/admin/dashboard').expect(403);
});
