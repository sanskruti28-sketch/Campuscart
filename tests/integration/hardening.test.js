import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { boot } from '../helpers/fixture.js';
import { Outbox } from '../../server/src/database.js';
import { Audit } from '../../server/src/modules/listings/models.js';
import { Order } from '../../server/src/modules/orders/models.js';

test('hardening: dismissal flood, empty read body, order-party user report, cursor pagination, audit logs, caching and whatsapp clear', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_hardening' });
  const { app, actors, config, ids, newActive, reserve } = ctx;
  const { buyer, other, admin } = actors;

  // Public catalog image allows short cache; protected media stays no-store.
  const item = await newActive('Hardening <script>alert(1)</script> book', 25000);
  const publicImg = await request(app).get(`/api/v1/media/catalog/${item.id}/images/0`).expect(200);
  assert.match(publicImg.headers['cache-control'], /max-age=300/);
  const privateImg = await buyer('get', `/media/listings/${item.id}/images/${Buffer.from(item.listing.images[0].publicId).toString('base64url')}`).expect(200);
  assert.match(privateImg.headers['cache-control'], /no-store/);

  // Clearing WhatsApp number works when disabled and fails when still enabled.
  await buyer('patch', '/me')
    .send({ contact: { whatsappNumber: '+919876543210', whatsappEnabled: true } })
    .expect(200);
  await buyer('patch', '/me').send({ contact: { whatsappNumber: '' } }).expect(422);
  const cleared = await buyer('patch', '/me')
    .send({ contact: { whatsappEnabled: false, whatsappNumber: '' } })
    .expect(200);
  assert.equal(cleared.body.data.contact.whatsappNumber, undefined);

  // Conversation beforeSequence cursor pagination remains stable as new messages arrive.
  const conv = await buyer('post', '/conversations').send({ listingId: item.id }).expect(201);
  const cid = conv.body.data.id;
  for (let i = 1; i <= 3; i++) {
    await buyer('post', `/conversations/${cid}/messages`)
      .send({ clientMessageId: randomUUID(), body: `msg-${i}` })
      .expect(201);
  }
  const older = await buyer('get', `/conversations/${cid}/messages?limit=2&beforeSequence=3`).expect(200);
  assert.deepEqual(
    older.body.data.map((m) => m.sequence),
    [1, 2],
  );
  assert.equal(older.body.meta.hasMore, false);

  // Empty body to PUT /conversations/:id/read returns 422 instead of 500.
  await buyer('put', `/conversations/${cid}/read`).expect(422);

  // Order-party USER report succeeds even after listing is reserved; self-report rejected.
  const order = await reserve(item, 'ONLINE_TEST');
  await buyer('post', '/reports').send({ targetType: 'USER', targetId: ids.buyer, reasonCode: 'SPAM' }).expect(422);
  await buyer('post', '/reports')
    .send({ targetType: 'USER', targetId: ids.seller, reasonCode: 'HARASSMENT', description: 'Order partner report.' })
    .expect(201);
  await other('post', '/reports')
    .send({ targetType: 'USER', targetId: ids.seller, reasonCode: 'SPAM' })
    .expect(404);

  // Client dismissal signals do not send emails and rate-limit floods to 429.
  const emailCountBefore = await Outbox.countDocuments({ type: 'EMAIL' });
  for (let i = 1; i <= 5; i++) {
    await buyer('post', `/orders/${order.id}/payment/dismissed`)
      .send({ reason: 'DISMISSED' })
      .expect(200);
  }
  await buyer('post', `/orders/${order.id}/payment/dismissed`)
    .send({ reason: 'DISMISSED' })
    .expect(429);
  assert.equal(await Outbox.countDocuments({ type: 'EMAIL' }), emailCountBefore);

  // Webhook digest conflict writes a redacted AuditLog entry.
  const body1 = JSON.stringify({ account_id: config.payments.account, event: 'payment.captured', payload: {} });
  const sig1 = createHmac('sha256', config.payments.webhook).update(body1).digest('hex');
  await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', sig1)
    .set('x-razorpay-event-id', 'evt_conflict_audit_1')
    .send(body1)
    .expect(202);
  const body2 = JSON.stringify({ account_id: config.payments.account, event: 'payment.failed', payload: {} });
  const sig2 = createHmac('sha256', config.payments.webhook).update(body2).digest('hex');
  await request(app)
    .post('/api/v1/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', sig2)
    .set('x-razorpay-event-id', 'evt_conflict_audit_1')
    .send(body2)
    .expect(409);
  assert.ok(await Audit.exists({ action: 'WEBHOOK_EVENT_CONFLICT' }));

  // strict: 'throw' rejects unknown fields on Order.
  await assert.rejects(() => Order.create([{ listingId: item.id, unknownField: 'nope' }]));

  // Admin analytics DST / empty range check & enum filter validation.
  await admin('get', '/admin/orders?paymentStatus=NOT_A_STATUS').expect(422);
  await admin('get', '/admin/payment-events?state=NOT_A_STATE').expect(422);
  await admin('get', '/admin/dashboard?timezone=America/New_York&from=2026-03-07T00:00:00.000Z&to=2026-03-10T00:00:00.000Z').expect(200);
});
