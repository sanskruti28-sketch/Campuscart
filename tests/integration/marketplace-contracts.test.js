import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { boot } from '../helpers/fixture.js';
import { Order, OrderEvent } from '../../server/src/modules/orders/models.js';
import { Wish } from '../../server/src/modules/listings/models.js';
import { Outbox } from '../../server/src/database.js';

test('listing validation, filters, private wishlist, contact consent and guarded offline transitions', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_marketplace_contracts' });
  const { app } = ctx;
  const { seller, buyer, other } = ctx.actors;

  // Draft and publication validation.
  await seller('post', '/listings').send({ title: 'Bad price', priceMinor: -1 }).expect(422);
  await seller('post', '/listings').send({ title: 'Bad condition', condition: 'BROKEN' }).expect(422);
  await seller('post', '/listings').send({ title: 'Unknown field', surprise: true }).expect(422);
  const incomplete = await seller('post', '/listings').send({ title: 'Incomplete draft' }).expect(201);
  assert.equal(incomplete.body.data.status, 'DRAFT');
  await seller('post', `/listings/${incomplete.body.data.id}/submit`)
    .send({ expectedVersion: incomplete.body.data.version })
    .expect(422);
  const badCategory = await seller('post', '/listings')
    .send({ categoryId: '000000000000000000000000', title: 'No category' })
    .expect(404);
  assert.equal(badCategory.body.error.code, 'NOT_FOUND');
  const guardDraft = await ctx.newDraft('Category guard draft', 4800);
  await seller('patch', `/listings/${guardDraft.id}`)
    .send({ expectedVersion: guardDraft.uploaded.version, categoryId: '000000000000000000000000' })
    .expect(404);
  await seller('patch', `/listings/${guardDraft.id}`)
    .send({ expectedVersion: guardDraft.uploaded.version, condition: 'UNKNOWN' })
    .expect(422);
  await buyer('patch', `/listings/${guardDraft.id}`)
    .send({ expectedVersion: guardDraft.uploaded.version, title: 'Hijacked draft' })
    .expect(404);
  await buyer('post', `/listings/${guardDraft.id}/submit`)
    .send({ expectedVersion: guardDraft.uploaded.version })
    .expect(404);
  await buyer('delete', `/listings/${guardDraft.id}?expectedVersion=${guardDraft.uploaded.version}`)
    .expect(404);

  // Published catalog condition/price/sort filters and strict query validation.
  const cheap = await ctx.newActive('Cheap filter item', 5000);
  const pricier = await ctx.newActive('Expensive filter item', 15000);
  await ctx.newActive('Outside filter item', 9000);
  const filtered = await request(app)
    .get(
      `/api/v1/catalog?categoryId=${ctx.category.id}&condition=GOOD&minPriceMinor=5000&maxPriceMinor=15000&sort=price_asc&page=1&limit=10`,
    )
    .expect(200);
  assert.deepEqual(
    filtered.body.data.map((item) => item.priceMinor),
    [5000, 9000, 15000],
  );
  assert.ok(filtered.body.data.every((item) => item.condition === 'GOOD'));
  for (const [sort, prices] of [
    ['price_desc', [15000, 9000, 5000]],
  ]) {
    const sorted = await request(app)
      .get(
        `/api/v1/catalog?categoryId=${ctx.category.id}&condition=GOOD&minPriceMinor=5000&maxPriceMinor=15000&sort=${sort}&page=1&limit=10`,
      )
      .expect(200);
    assert.deepEqual(sorted.body.data.map((item) => item.priceMinor), prices);
  }
  for (const sort of ['newest', 'oldest']) {
    const sorted = await request(app)
      .get(`/api/v1/catalog?categoryId=${ctx.category.id}&sort=${sort}&limit=10`)
      .expect(200);
    assert.equal(sorted.body.data.length, 3);
  }
  assert.ok(filtered.body.data.every((item) => item.seller === undefined && item.viewer === undefined));
  assert.equal(filtered.body.meta.page, 1);
  assert.equal(filtered.body.meta.limit, 10);
  assert.equal(filtered.body.meta.total, 3);
  await request(app).get('/api/v1/catalog?minPriceMinor=15000&maxPriceMinor=5000').expect(422);
  await request(app).get('/api/v1/catalog?sort=random').expect(422);
  await request(app).get('/api/v1/catalog?page=0').expect(422);
  await request(app).get('/api/v1/catalog?limit=101').expect(422);

  // Wishlist creation is idempotent and private; removing is idempotent and unavailable items are redacted.
  const wishKey = randomUUID();
  const saved = await buyer('put', `/me/wishlist/${cheap.id}`, wishKey).expect(201);
  assert.deepEqual(saved.body.data, { listingId: cheap.id, saved: true });
  const replay = await buyer('put', `/me/wishlist/${cheap.id}`, wishKey).expect(200);
  assert.equal(replay.body.data.saved, true);
  assert.equal(await Wish.countDocuments({ listingId: cheap.id }), 1);
  const wishes = await buyer('get', '/me/wishlist').expect(200);
  assert.equal(wishes.body.data.length, 1);
  assert.equal(wishes.body.data[0].availability, 'AVAILABLE');
  assert.equal(wishes.body.data[0].listing.id, cheap.id);
  assert.equal((await other('get', '/me/wishlist').expect(200)).body.data.length, 0);
  const edited = await seller('patch', `/listings/${cheap.id}`)
    .send({ expectedVersion: cheap.listing.version, title: 'Cheap item under review' })
    .expect(200);
  assert.equal(edited.body.data.status, 'PENDING_REVIEW');
  const unavailable = await buyer('get', '/me/wishlist').expect(200);
  assert.equal(unavailable.body.data[0].availability, 'UNAVAILABLE');
  assert.equal(unavailable.body.data[0].listing, undefined);
  await buyer('put', `/me/wishlist/${cheap.id}`).expect(404);
  assert.equal((await buyer('get', `/catalog/${cheap.id}`).expect(404)).body.error.code, 'NOT_FOUND');
  const removedWish = await buyer('delete', `/me/wishlist/${pricier.id}`).expect(200);
  assert.deepEqual(removedWish.body.data, { listingId: pricier.id, saved: false });
  await buyer('put', `/me/wishlist/${pricier.id}`).expect(201);
  await buyer('delete', `/me/wishlist/${pricier.id}`).expect(200);
  await buyer('delete', `/me/wishlist/${pricier.id}`).expect(200);
  assert.equal(await Wish.countDocuments({ userId: ctx.ids.buyer, listingId: pricier.id }), 0);

  // Contact details respect both opt-in flags, are self/guest safe and create no order or notification side effect.
  const contactItem = await ctx.newActive('Contact consent item', 7000);
  assert.deepEqual((await buyer('get', `/listings/${contactItem.id}/contact`).expect(200)).body.data, {});
  await request(app).get(`/api/v1/listings/${contactItem.id}/contact`).expect(401);
  assert.deepEqual((await seller('get', `/listings/${contactItem.id}/contact`).expect(200)).body.data, {});
  await seller('patch', '/me').send({ contact: { whatsappEnabled: true } }).expect(422);
  await seller('patch', '/me')
    .send({ contact: { whatsappNumber: '+919876543210' } })
    .expect(200);
  assert.deepEqual((await buyer('get', `/listings/${contactItem.id}/contact`).expect(200)).body.data, {});
  await seller('patch', '/me').send({ contact: { emailContactEnabled: true } }).expect(200);
  assert.deepEqual((await buyer('get', `/listings/${contactItem.id}/contact`).expect(200)).body.data, {
    email: 'seller@tcetmumbai.in',
  });
  await seller('patch', '/me').send({ contact: { whatsappEnabled: true } }).expect(200);
  assert.deepEqual((await buyer('get', `/listings/${contactItem.id}/contact`).expect(200)).body.data, {
    email: 'seller@tcetmumbai.in',
    whatsappNumber: '+919876543210',
  });
  await seller('patch', '/me')
    .send({ contact: { whatsappEnabled: false, emailContactEnabled: false } })
    .expect(200);
  assert.deepEqual((await buyer('get', `/listings/${contactItem.id}/contact`).expect(200)).body.data, {});
  const createsBeforeOffline = ctx.providerState.creates.length;
  const outboxBeforeOffline = await Outbox.countDocuments();

  // Offline order guards: only the correct party/state can act, duplicates conflict, and one sale completes.
  const item = await ctx.newActive('Guarded offline item', 12500);
  const order = await ctx.reserve(item, 'OFFLINE', buyer);
  await other('get', `/orders/${order.id}`).expect(404);
  await other('post', `/orders/${order.id}/offline/confirm-arrangement`).send({}).expect(404);
  await buyer('post', `/orders/${order.id}/handoff/confirm-receipt`).send({}).expect(409);
  await seller('post', `/orders/${order.id}/handoff/confirm-delivery`).send({}).expect(409);
  const arrangeKey = randomUUID();
  const arranged = await seller('post', `/orders/${order.id}/offline/confirm-arrangement`, arrangeKey)
    .send({})
    .expect(200);
  assert.equal(arranged.body.data.status, 'CONFIRMED');
  assert.equal(arranged.body.data.paymentStatus, 'OFFLINE_PENDING');
  const arrangeReplay = await seller('post', `/orders/${order.id}/offline/confirm-arrangement`, arrangeKey)
    .send({})
    .expect(200);
  assert.equal(arrangeReplay.body.data.version, arranged.body.data.version);
  await seller('post', `/orders/${order.id}/offline/confirm-arrangement`).send({}).expect(409);
  await buyer('post', `/orders/${order.id}/offline/acknowledge-payment`).send({}).expect(409);
  const reported = await buyer('post', `/orders/${order.id}/offline/report-payment`).send({}).expect(200);
  assert.equal(reported.body.data.paymentStatus, 'OFFLINE_BUYER_REPORTED');
  await buyer('post', `/orders/${order.id}/offline/report-payment`).send({}).expect(409);
  await buyer('post', `/orders/${order.id}/handoff/confirm-receipt`).send({}).expect(409);
  const acknowledged = await seller('post', `/orders/${order.id}/offline/acknowledge-payment`).send({}).expect(200);
  assert.equal(acknowledged.body.data.paymentStatus, 'OFFLINE_ACKNOWLEDGED');
  await seller('post', `/orders/${order.id}/offline/acknowledge-payment`).send({}).expect(409);
  await seller('post', `/orders/${order.id}/handoff/confirm-receipt`).send({}).expect(409);
  const receipt = await buyer('post', `/orders/${order.id}/handoff/confirm-receipt`).send({}).expect(200);
  assert.equal(receipt.body.data.status, 'CONFIRMED');
  await buyer('post', `/orders/${order.id}/handoff/confirm-receipt`).send({}).expect(409);
  await buyer('post', `/orders/${order.id}/handoff/confirm-delivery`).send({}).expect(409);
  const delivered = await seller('post', `/orders/${order.id}/handoff/confirm-delivery`).send({}).expect(200);
  assert.equal(delivered.body.data.status, 'COMPLETED');
  await seller('post', `/orders/${order.id}/handoff/confirm-delivery`).send({}).expect(409);
  assert.equal(await Order.countDocuments({ listingId: item.id, status: 'COMPLETED' }), 1);
  assert.equal(await Order.countDocuments({ listingId: item.id }), 1);
  const sold = await seller('get', `/listings/${item.id}`).expect(200);
  assert.equal(sold.body.data.status, 'SOLD');
  assert.equal(sold.body.data.claimOrderId, null);
  assert.equal(sold.body.data.soldOrderId, order.id);
  await other('post', '/orders')
    .send({
      listingId: item.id,
      expectedPriceMinor: item.listing.priceMinor,
      expectedContentRevision: item.listing.contentRevision,
      paymentMethod: 'OFFLINE',
    })
    .expect(409);
  const events = await buyer('get', `/orders/${order.id}/events?limit=100`).expect(200);
  const counts = {};
  for (const event of events.body.data) {
    counts[event.eventType] = (counts[event.eventType] ?? 0) + 1;
  }
  for (const type of [
    'offline/confirm-arrangement',
    'offline/report-payment',
    'offline/acknowledge-payment',
    'handoff/confirm-receipt',
    'handoff/confirm-delivery',
  ])
    assert.equal(counts[type], 1, `expected one ${type} event`);
  const arrangeEvent = events.body.data.find((e) => e.eventType === 'offline/confirm-arrangement');
  assert.equal(arrangeEvent.actorType, 'STUDENT');
  const reportEvent = events.body.data.find((e) => e.eventType === 'offline/report-payment');
  assert.equal(reportEvent.actorType, 'STUDENT');
  assert.equal(
    (await OrderEvent.findOne({ orderId: order.id, eventType: 'offline/confirm-arrangement' })).actorId.toString(),
    ctx.ids.seller,
  );
  assert.equal(
    (await OrderEvent.findOne({ orderId: order.id, eventType: 'offline/report-payment' })).actorId.toString(),
    ctx.ids.buyer,
  );
  assert.equal(ctx.providerState.creates.length, createsBeforeOffline);
  assert.ok((await Outbox.countDocuments()) >= outboxBeforeOffline);
});
