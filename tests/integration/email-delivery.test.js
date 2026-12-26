import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Outbox, Category } from '../../server/src/database.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { User } from '../../server/src/modules/auth/models.js';
import { Listing } from '../../server/src/modules/listings/models.js';
import { reserve, transition } from '../../server/src/modules/orders/service.js';
import { dispatchOne } from '../../server/src/outbox.js';
import { createEmailService } from '../../server/src/email.js';
import { createEmailHandlers, enqueueEmail } from '../../server/src/emailOutbox.js';

test('outbox email delivery uses dynamic recipients, retries transient SMTP errors and dead-letters exhausted attempts', async (t) => {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name: 'campuscart_ci_email' });
  await migrate();
  const config = {
    origin: 'http://127.0.0.1:5173',
    domains: ['campus-cart.test'],
    outboxKey: randomBytes(32),
    keys: { access: randomBytes(32), refresh: randomBytes(32) },
    reservationSeconds: 900,
  };
  const identity = identityService(config);
  const sent = [];
  let failuresRemaining = 0;
  const transport = {
    sendMail: async (message) => {
      if (failuresRemaining > 0) {
        failuresRemaining--;
        throw Error('SMTP temporary failure');
      }
      sent.push(message);
      return { messageId: `<${randomUUID()}@campus-cart.test>` };
    },
  };
  const email = createEmailService({ from: 'cyph3r.spam@gmail.com' }, { transport });
  const handlers = createEmailHandlers({ email, identity, origin: config.origin });
  const password = `A1!${randomBytes(16).toString('hex')}`;
  const sellerEmail = 'seller@campus-cart.test';
  await identity.register({
    name: 'Seller Student',
    email: sellerEmail,
    password,
    passwordConfirmation: password,
    acceptTerms: true,
  });
  assert.equal(await dispatchOne(handlers), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, 'cyph3r.spam@gmail.com');
  assert.equal(sent[0].to, sellerEmail);
  assert.equal(sent[0].subject, 'Verify your Campus Cart email');
  const verifyToken = sent[0].text.match(/#token=([A-Za-z0-9_-]{43})/)[1];
  await identity.consume({ token: verifyToken, password }, 'verify');
  const seller = await User.findOne({ email: sellerEmail });
  assert.equal(seller.status, 'ACTIVE');

  const buyer = await User.create({
    name: 'Buyer Student',
    email: 'buyer@campus-cart.test',
    passwordHash: await bcrypt.hash(password, 4),
    role: 'student',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
  });
  const category = await Category.findOne();
  const listing = await Listing.create({
    sellerId: seller._id,
    title: 'Calculus Book',
    description: 'Used textbook',
    categoryId: category._id,
    condition: 'GOOD',
    priceMinor: 24000,
    images: [],
    status: 'ACTIVE',
    contentRevision: 1,
    approvedRevision: 1,
  });
  const orderId = await mongoose.connection.transaction((session) =>
    reserve(
      buyer,
      {
        listingId: listing.id,
        expectedPriceMinor: 24000,
        expectedContentRevision: 1,
        paymentMethod: 'OFFLINE',
      },
      session,
      config,
    ),
  );
  const renamedBuyerEmail = 'buyer-renamed@campus-cart.test';
  await User.updateOne({ _id: buyer._id }, { $set: { email: renamedBuyerEmail } });
  assert.equal(await dispatchOne(handlers), true);
  assert.equal(await dispatchOne(handlers), true);
  assert.equal(sent.length, 3);
  const reservationMails = sent.slice(1);
  assert.deepEqual(
    reservationMails.map((message) => message.to).sort(),
    [renamedBuyerEmail, sellerEmail].sort(),
  );
  for (const message of reservationMails) {
    assert.equal(message.subject, 'Reservation confirmed: Calculus Book');
    assert.match(message.text, /INR 240\.00/);
    assert.match(message.text, /awaiting offline payment/);
    assert.match(message.text, /not processed by Campus Cart/);
    assert.match(message.text, new RegExp(`${config.origin}/order/${orderId}`));
  }
  assert.equal(await Outbox.countDocuments({ type: 'EMAIL', state: 'DELIVERED' }), 2);

  await mongoose.connection.transaction((session) =>
    transition(seller, orderId, 'offline/confirm-arrangement', {}, session),
  );
  failuresRemaining = 1;
  assert.equal(await dispatchOne(handlers), true);
  const retrying = await Outbox.findOne({ type: 'EMAIL', state: 'RETRYABLE' });
  assert.ok(retrying);
  assert.equal(retrying.attemptCount, 1);
  assert.equal(retrying.lastErrorCode, 'DELIVERY_FAILED');
  assert.equal(sent.length, 3);
  const retryAt = new Date(+retrying.nextAttemptAt + 1);
  assert.equal(await dispatchOne(handlers, retryAt), true);
  assert.equal(await dispatchOne(handlers, retryAt), true);
  assert.equal(sent.length, 5);
  const updateMails = sent.slice(3);
  assert.deepEqual(
    updateMails.map((message) => message.to).sort(),
    [renamedBuyerEmail, sellerEmail].sort(),
  );
  for (const message of updateMails) {
    assert.equal(message.subject, 'Order update: Calculus Book (confirmed)');
    assert.match(message.text, /Offline payments are made directly between the two students/);
  }
  assert.equal(
    await Outbox.countDocuments({ type: 'EMAIL', state: { $in: ['PENDING', 'RETRYABLE'] } }),
    0,
  );

  await mongoose.connection.transaction((session) =>
    enqueueEmail(session, 'test:dead-letter', buyer._id, 'ORDER_UPDATE', {
      orderId,
      status: 'COMPLETED',
      title: 'Calculus Book',
      paymentMethod: 'OFFLINE',
      paymentStatus: 'OFFLINE_ACKNOWLEDGED',
      amountMinor: 24000,
      currency: 'INR',
    }),
  );
  failuresRemaining = 10;
  let clock = new Date();
  for (let attempt = 1; attempt <= 10; attempt++) {
    assert.equal(await dispatchOne(handlers, clock), true);
    const event = await Outbox.findOne({ eventKey: 'test:dead-letter' });
    assert.equal(event.attemptCount, attempt);
    if (attempt < 10) {
      assert.equal(event.state, 'RETRYABLE');
      clock = new Date(+event.nextAttemptAt + 1);
    } else {
      assert.equal(event.state, 'DEAD_LETTER');
    }
  }
  assert.equal(failuresRemaining, 0);
  assert.equal(sent.length, 5);

  const newPassword = `B2#${randomBytes(16).toString('hex')}`;
  await identity.changePassword(seller, {
    currentPassword: password,
    password: newPassword,
    passwordConfirmation: newPassword,
  });
  assert.equal(await dispatchOne(handlers), true);
  assert.equal(sent.length, 6);
  assert.equal(sent.at(-1).to, sellerEmail);
  assert.equal(sent.at(-1).subject, 'Campus Cart security notice: password changed');
  assert.match(sent.at(-1).text, /signed out/);
  assert.doesNotMatch(sent.at(-1).text, new RegExp(newPassword));
});
