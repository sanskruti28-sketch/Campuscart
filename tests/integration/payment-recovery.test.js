import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Category } from '../../server/src/database.js';
import { User } from '../../server/src/modules/auth/models.js';
import { Listing } from '../../server/src/modules/listings/models.js';
import { command } from '../../server/src/modules/listings/service.js';
import { Order } from '../../server/src/modules/orders/models.js';
import { reserve, expireOne } from '../../server/src/modules/orders/service.js';
import { Checkout, Attempt } from '../../server/src/modules/payments/models.js';
import { paymentTick, reconcile, startCheckout } from '../../server/src/modules/payments/service.js';

test('reservation races, ambiguous checkout create, safe close and late capture after reassignment', async (t) => {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name: 'campuscart_ci_recovery' });
  await migrate();
  const category = await Category.findOne(),
    users = [];
  for (const name of ['Seller', 'Buyer A', 'Buyer B'])
    users.push(
      await User.create({
        name,
        email: `${randomUUID()}@tcetmumbai.in`,
        role: 'student',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        passwordHash: 'unusable-test-fixture',
      }),
    );
  const [seller, buyer, other] = users;
  function listing() {
    return Listing.create({
      sellerId: seller.id,
      title: 'Reconciliation fixture',
      priceMinor: 1000,
      condition: 'GOOD',
      categoryId: category.id,
      status: 'ACTIVE',
      approvedRevision: 1,
    });
  }
  const config = { payments: { max: 10000 } };
  function claim(item, actor, paymentMethod = 'OFFLINE') {
    const body = { listingId: item.id, expectedContentRevision: 1, expectedPriceMinor: 1000, paymentMethod };
    return command(actor, 'reserve', randomUUID(), body, (session) => reserve(actor, body, session, config));
  }
  for (let i = 0; i < 20; i++) {
    const item = await listing();
    const outcomes = await Promise.allSettled([claim(item, buyer), claim(item, other)]);
    assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1);
    assert.equal(await Order.countDocuments({ listingId: item.id, holdsClaim: true }), 1);
    assert.ok(
      (await Listing.findById(item.id)).claimOrderId.equals(
        outcomes.find((o) => o.status === 'fulfilled').value.id,
      ),
    );
  }
  const item = await listing(),
    { id } = await claim(item, buyer, 'ONLINE_TEST');
  let external,
    creates = 0,
    payment;
  const provider = {
    create: async (receipt, amount) => {
      creates++;
      external = {
        id: 'order_recovery',
        receipt,
        amount,
        currency: 'INR',
        status: 'created',
        amount_due: amount,
        amount_paid: 0,
      };
      throw Error('Response lost');
    },
    find: async (receipt) => (external.receipt === receipt ? [external] : []),
    order: async () => external,
    payments: async () => (payment ? [payment] : []),
    payment: async () => payment,
  };
  assert.equal((await startCheckout(buyer, id, provider, config.payments)).state, 'PROCESSING');
  assert.equal((await Checkout.findOne({ orderId: id })).state, 'UNCERTAIN');
  await Checkout.updateOne({ orderId: id }, { nextCheckAt: new Date(0) });
  await paymentTick(provider);
  assert.equal((await Checkout.findOne({ orderId: id })).providerOrderId, external.id);
  assert.equal((await startCheckout(buyer, id, provider, config.payments)).state, 'READY');
  assert.equal(creates, 1);
  await Order.updateOne({ _id: id }, { 'reservation.expiresAt': new Date(0) });
  await expireOne(id);
  assert.equal((await Order.findById(id)).holdsClaim, true);
  await Checkout.updateOne({ orderId: id }, { nextCheckAt: new Date(0) });
  await paymentTick(provider, 0);
  assert.equal((await Order.findById(id)).status, 'EXPIRED');
  await expireOne(id);
  await paymentTick(provider, 0);
  assert.equal((await Order.findById(id)).status, 'EXPIRED');
  const fresh = await claim(item, other);
  external = { ...external, status: 'paid', amount_due: 0, amount_paid: 1000 };
  payment = {
    id: 'pay_late',
    order_id: external.id,
    status: 'captured',
    amount: 1000,
    currency: 'INR',
    captured: true,
    amount_refunded: 0,
  };
  const c = await Checkout.findOne({ orderId: id });
  await reconcile(c, payment.id, provider, 'WEBHOOK');
  assert.equal((await Order.findById(id)).status, 'REVIEW_REQUIRED');
  assert.equal((await Order.findById(id)).holdsClaim, false);
  assert.equal((await Attempt.findOne()).acceptedForOrder, false);
  assert.ok((await Listing.findById(item.id)).claimOrderId.equals(fresh.id));
});
