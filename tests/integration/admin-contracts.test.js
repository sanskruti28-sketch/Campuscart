import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { boot } from '../helpers/fixture.js';
import { Outbox } from '../../server/src/database.js';
import { Listing, Audit } from '../../server/src/modules/listings/models.js';
import { Order, OrderEvent } from '../../server/src/modules/orders/models.js';
import { Attempt } from '../../server/src/modules/payments/models.js';
import { Report } from '../../server/src/modules/admin/models.js';

test('report lifecycle, evidence authorization, idempotent admin decisions and admin session revocation', async (t) => {
  const ctx = await boot(t, {
    name: 'campuscart_ci_admin_contracts',
    users: ['admin', 'admin2', 'seller', 'buyer', 'other', 'reporter'],
  });
  const { app } = ctx;
  const { admin, admin2, seller, buyer, other, reporter } = ctx.actors;
  const item = await ctx.newActive('Reported listing item', 18000);

  // Guessed or malformed report targets are rejected without leaking records.
  await other('post', '/reports')
    .send({ targetType: 'LISTING', targetId: '000000000000000000000000', reasonCode: 'SPAM' })
    .expect(404);
  await other('post', '/reports')
    .send({ targetType: 'ORDER', targetId: '000000000000000000000000', reasonCode: 'ORDER_DISPUTE' })
    .expect(404);
  await other('post', '/reports')
    .send({ targetType: 'MESSAGE', targetId: '000000000000000000000000', reasonCode: 'SPAM' })
    .expect(404);
  await other('post', '/reports')
    .send({ targetType: 'USER', targetId: ctx.ids.buyer, reasonCode: 'SPAM' })
    .expect(404);
  await other('post', '/reports')
    .send({ targetType: 'LISTING', targetId: item.id, reasonCode: 'NOT_A_REASON' })
    .expect(422);
  await buyer('post', '/reports')
    .send({ targetType: 'LISTING', targetId: item.id, reasonCode: 'OTHER' })
    .expect(422);
  await admin('post', '/reports')
    .send({ targetType: 'LISTING', targetId: item.id, reasonCode: 'SPAM' })
    .expect(403);

  // Report creation is idempotent per request key, rejects changed payload replays and does not punish targets.
  const reportKey = randomUUID();
  const reportBody = {
    targetType: 'LISTING',
    targetId: item.id,
    reasonCode: 'SPAM',
    description: 'Synthetic suspicious listing report',
  };
  const created = await buyer('post', '/reports', reportKey).send(reportBody).expect(201);
  const reportId = created.body.data.id;
  assert.equal(created.body.data.status, 'OPEN');
  const replay = await buyer('post', '/reports', reportKey).send(reportBody).expect(200);
  assert.equal(replay.body.data.id, reportId);
  await buyer('post', '/reports', reportKey)
    .send({ ...reportBody, description: 'Altered report payload' })
    .expect(409);
  assert.equal(await Report.countDocuments({ targetId: item.id }), 1);
  assert.equal((await seller('get', `/listings/${item.id}`).expect(200)).body.data.status, 'ACTIVE');
  assert.equal((await buyer('get', `/listings/${item.id}`).expect(200)).body.data.status, 'ACTIVE');

  // Reporter projection is minimal; unrelated accounts are denied. Admin evidence media requires an admin.
  const reporterView = await buyer('get', `/me/reports/${reportId}`).expect(200);
  assert.equal(reporterView.body.data.reporterId, undefined);
  assert.equal(reporterView.body.data.evidenceImages, undefined);
  assert.equal(reporterView.body.data.assignedAdminId, undefined);
  await seller('get', `/me/reports/${reportId}`).expect(404);
  await other('get', `/me/reports/${reportId}`).expect(404);
  await buyer('get', `/admin/reports/${reportId}`).expect(403);
  await request(app).get(`/api/v1/admin/reports/${reportId}`).expect(401);
  const adminView = await admin('get', `/admin/reports/${reportId}`).expect(200);
  assert.equal(adminView.body.data.reporter.name, 'buyer');
  assert.equal(adminView.body.data.reporterId, ctx.ids.buyer);
  assert.equal(adminView.body.data.description, reportBody.description);
  assert.equal(adminView.body.data.evidenceImages.length, 1);
  const evidenceUrl = adminView.body.data.evidenceImages[0].secureUrl;
  assert.match(evidenceUrl, new RegExp(`^/api/v1/admin/reports/${reportId}/media/`));
  await request(app).get(evidenceUrl).expect(401);
  await buyer('get', evidenceUrl.replace('/api/v1', '')).expect(403);
  await seller('get', evidenceUrl.replace('/api/v1', '')).expect(403);
  const evidenceResponse = await admin2('get', evidenceUrl.replace('/api/v1', '')).expect(200);
  assert.match(evidenceResponse.headers['content-type'], /^image\/webp/);
  assert.ok(evidenceResponse.body.length > 0);
  const adminList = await admin('get', '/admin/reports?status=OPEN&targetType=LISTING&limit=10').expect(200);
  assert.equal(adminList.body.data.length, 1);
  assert.equal(adminList.body.data[0].id, reportId);
  assert.equal(adminList.body.meta.total, 1);

  // Claim, stale versions, takeover and resolution notices.
  await buyer('post', `/admin/reports/${reportId}/claim`).send({ expectedVersion: 0 }).expect(403);
  const claimKey = randomUUID();
  const claimed = await admin('post', `/admin/reports/${reportId}/claim`, claimKey)
    .send({ expectedVersion: 0 })
    .expect(200);
  assert.equal(claimed.body.data.status, 'IN_REVIEW');
  assert.equal(claimed.body.data.assignedAdminId, ctx.ids.admin);
  assert.equal(claimed.body.data.version, 1);
  const claimReplay = await admin('post', `/admin/reports/${reportId}/claim`, claimKey)
    .send({ expectedVersion: 0 })
    .expect(200);
  assert.equal(claimReplay.body.data.version, 1);
  assert.equal(
    await Audit.countDocuments({ action: 'REPORT_CLAIM', targetId: reportId }),
    1,
  );
  await admin('post', `/admin/reports/${reportId}/claim`, randomUUID())
    .send({ expectedVersion: 0 })
    .expect(409);
  await admin2('post', `/admin/reports/${reportId}/claim`)
    .send({ expectedVersion: 1 })
    .expect(409);
  const takeover = await admin2('post', `/admin/reports/${reportId}/claim`)
    .send({ expectedVersion: 1, takeoverReason: 'Balancing review queue' })
    .expect(200);
  assert.equal(takeover.body.data.assignedAdminId, ctx.ids.admin2);
  assert.equal(takeover.body.data.version, 2);
  await admin('post', `/admin/reports/${reportId}/dismiss`)
    .send({ expectedVersion: 2, reason: 'Previous reviewer cannot resolve' })
    .expect(409);
  await admin2('post', `/admin/reports/${reportId}/dismiss`)
    .send({ expectedVersion: 2 })
    .expect(422);
  await admin2('post', `/admin/reports/${reportId}/dismiss`)
    .send({ expectedVersion: 1, reason: 'Stale version' })
    .expect(409);
  const dismissBody = {
    expectedVersion: 2,
    reason: 'No violation identified in internal notes',
  };
  const dismissKey = randomUUID();
  const dismissed = await admin2('post', `/admin/reports/${reportId}/dismiss`, dismissKey)
    .send(dismissBody)
    .expect(200);
  assert.equal(dismissed.body.data.status, 'DISMISSED');
  assert.equal(dismissed.body.data.resolutionSummary, 'No action was taken on this report.');
  assert.ok(dismissed.body.data.resolvedAt);
  const dismissReplay = await admin2('post', `/admin/reports/${reportId}/dismiss`, dismissKey)
    .send(dismissBody)
    .expect(200);
  assert.equal(dismissReplay.body.data.status, 'DISMISSED');
  assert.equal(
    await Audit.countDocuments({ action: 'REPORT_DISMISS', targetId: reportId }),
    1,
  );
  await admin2('post', `/admin/reports/${reportId}/resolve`)
    .send({ expectedVersion: 3, resolutionCode: 'NO_VIOLATION', resolutionNotes: 'Too late' })
    .expect(409);
  const notice = await Outbox.findOne({
    type: 'NOTICE',
    'payload.targetType': 'REPORT',
    'payload.targetId': reportId,
    'payload.type': 'REPORT_DECISION',
  });
  assert.ok(notice);
  assert.equal(String(notice.payload.userId), ctx.ids.buyer);
  assert.match(notice.payload.body, /No action was taken/);
  assert.ok(!notice.payload.body.includes(dismissBody.reason));
  const email = await Outbox.findOne({
    type: 'EMAIL',
    'payload.template': 'REPORT_DECISION',
    'payload.data.reportId': reportId,
  });
  assert.ok(email);
  assert.equal(email.payload.data.status, 'DISMISSED');
  const dismissedReporterView = await buyer('get', `/me/reports/${reportId}`).expect(200);
  assert.equal(dismissedReporterView.body.data.status, 'DISMISSED');
  assert.equal(dismissedReporterView.body.data.resolutionSummary, 'No action was taken on this report.');
  assert.equal(dismissedReporterView.body.data.resolutionNotes, undefined);
  const adminAfter = await admin('get', `/admin/reports/${reportId}`).expect(200);
  assert.equal(adminAfter.body.data.resolutionNotes, dismissBody.reason);
  assert.equal(adminAfter.body.data.resolvedBy, ctx.ids.admin2);

  // Resolve path records outcome and resolution fields; remove-message refuses unrelated target types.
  const secondItem = await ctx.newActive('Second report target', 9000);
  const second = await buyer('post', '/reports')
    .send({ targetType: 'LISTING', targetId: secondItem.id, reasonCode: 'MISLEADING_LISTING' })
    .expect(201);
  const secondId = second.body.data.id;
  await admin('post', `/admin/reports/${secondId}/claim`).send({ expectedVersion: 0 }).expect(200);
  await admin('post', `/admin/reports/${secondId}/remove-message`)
    .send({ expectedVersion: 1, reason: 'Not a message report' })
    .expect(409);
  await admin('post', `/admin/reports/${secondId}/resolve`)
    .send({ expectedVersion: 1, resolutionCode: 'GUIDANCE', resolutionNotes: 'Seller asked to clarify details' })
    .expect(200);
  const resolvedNotice = await Outbox.findOne({
    type: 'NOTICE',
    'payload.targetId': secondId,
    'payload.type': 'REPORT_DECISION',
  });
  assert.ok(resolvedNotice);
  assert.match(resolvedNotice.payload.body, /Review is complete/);
  const resolvedAdmin = await admin('get', `/admin/reports/${secondId}`).expect(200);
  assert.equal(resolvedAdmin.body.data.status, 'RESOLVED');
  assert.equal(resolvedAdmin.body.data.resolutionCode, 'GUIDANCE');
  assert.equal(resolvedAdmin.body.data.resolutionNotes, 'Seller asked to clarify details');
  const resolvedReporter = await buyer('get', `/me/reports/${secondId}`).expect(200);
  assert.equal(resolvedReporter.body.data.resolutionSummary, 'Review completed. See the recorded outcome status.');
  assert.equal(resolvedReporter.body.data.resolutionNotes, undefined);

  // Concurrent resolution attempts with the same expectedVersion allow exactly one decision.
  const third = await reporter('post', '/reports')
    .send({
      targetType: 'LISTING',
      targetId: secondItem.id,
      reasonCode: 'SPAM',
      description: 'Concurrent resolution fixture',
    })
    .expect(201);
  const thirdId = third.body.data.id;
  await admin('post', `/admin/reports/${thirdId}/claim`).send({ expectedVersion: 0 }).expect(200);
  const [raceA, raceB] = await Promise.all([
    admin('post', `/admin/reports/${thirdId}/dismiss`).send({
      expectedVersion: 1,
      reason: 'Concurrent reviewer A',
    }),
    admin2('post', `/admin/reports/${thirdId}/dismiss`).send({
      expectedVersion: 1,
      reason: 'Concurrent reviewer B',
    }),
  ]);
  assert.deepEqual([raceA.status, raceB.status].sort(), [200, 409]);
  assert.equal(await Audit.countDocuments({ action: 'REPORT_DISMISS', targetId: thirdId }), 1);
  assert.equal(
    await Outbox.countDocuments({
      type: 'NOTICE',
      'payload.targetId': thirdId,
      'payload.type': 'REPORT_DECISION',
    }),
    1,
  );

  // Revoking the admin session denies further admin access while another admin remains active.
  await admin('get', '/admin/dashboard').expect(200);
  await ctx.identity.logout(ctx.sessions.admin.refreshToken);
  await admin('get', '/admin/dashboard').expect(401);
  await admin('get', '/admin/audit-logs').expect(401);
  await admin2('get', '/admin/dashboard').expect(200);
  await buyer('get', '/admin/dashboard').expect(403);
  await request(app).get('/api/v1/admin/dashboard').expect(401);
});

test('admin dashboard analytics timezone windows, empty ranges and transaction totals', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_analytics' });
  const { admin } = ctx.actors;
  const now = new Date();
  const order = await Order.create({
    listingId: new (await import('mongoose')).Types.ObjectId(),
    buyerId: ctx.ids.buyer,
    sellerId: ctx.ids.seller,
    itemSnapshot: {
      title: 'Analytics order',
      condition: 'GOOD',
      categoryId: ctx.category.id,
      categoryName: ctx.category.name,
      priceMinor: 12345,
      currency: 'INR',
      contentRevision: 1,
    },
    amountMinor: 12345,
    paymentMethod: 'OFFLINE',
    status: 'COMPLETED',
    paymentStatus: 'OFFLINE_ACKNOWLEDGED',
    holdsClaim: false,
    completedAt: now,
    offline: {
      arrangementConfirmedAt: now,
      buyerPaidAt: now,
      sellerReceivedAt: now,
    },
    handoff: { buyerReceivedAt: now, sellerHandedOverAt: now },
  });
  await Attempt.create({
    orderId: order.id,
    providerPaymentId: 'pay_analytics_ok',
    status: 'SUCCEEDED',
    providerStatus: 'captured',
    observedAmountMinor: 12345,
    observedCurrency: 'INR',
    acceptedForOrder: true,
    acceptedAmountMinor: 12345,
    verifiedAt: now,
  });
  await Attempt.create({
    orderId: order.id,
    providerPaymentId: 'pay_analytics_failed',
    status: 'FAILED',
    providerStatus: 'failed',
    observedAmountMinor: 12345,
    observedCurrency: 'INR',
    acceptedForOrder: false,
    firstFailedAt: now,
  });
  await OrderEvent.create({
    orderId: order.id,
    actorType: 'SYSTEM',
    eventType: 'CHECKOUT_TEST_REVIEW_REQUIRED',
    eventKey: 'analytics-review',
    fromStatus: 'RESERVED',
    toStatus: 'REVIEW_REQUIRED',
    createdAt: now,
  });
  const from = new Date(+now - 3600000).toISOString();
  const to = new Date(+now + 3600000).toISOString();
  const dashboard = await admin(
    'get',
    `/admin/dashboard?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&timezone=Asia%2FKolkata`,
  ).expect(200);
  assert.equal(dashboard.body.data.range.timezone, 'Asia/Kolkata');
  assert.equal(dashboard.body.data.period.testPayments.mode, 'TEST');
  assert.equal(dashboard.body.data.period.testPayments.currency, 'INR');
  assert.equal(dashboard.body.data.period.testPayments.acceptedCount, 1);
  assert.equal(dashboard.body.data.period.testPayments.acceptedAmountMinor, 12345);
  assert.equal(dashboard.body.data.period.testPayments.failedAttemptCount, 1);
  assert.equal(dashboard.body.data.period.testPayments.reviewCount, 1);
  assert.equal(dashboard.body.data.period.offlineAcknowledgedCount, 1);
  assert.ok(dashboard.body.data.period.newOrders >= 1);
  assert.ok(dashboard.body.data.period.completedOrders >= 1);
  const bucket = dashboard.body.data.daily.find((day) => day.newOrders === 1);
  assert.ok(bucket);
  assert.equal(bucket.testAcceptedCount, 1);
  assert.equal(bucket.testAcceptedAmountMinor, 12345);
  assert.equal(bucket.offlineAcknowledgedCount, 1);
  assert.equal(bucket.newReports, 0);
  assert.equal(bucket.completedOrders, 1);

  // Timezone assignment puts a late-UTC order into the next local calendar day.
  const fixed = new Date('2026-01-01T20:00:00.000Z');
  const historical = await Order.create({
    listingId: new (await import('mongoose')).Types.ObjectId(),
    buyerId: ctx.ids.buyer,
    sellerId: ctx.ids.seller,
    itemSnapshot: {
      title: 'Timezone order',
      condition: 'GOOD',
      categoryId: ctx.category.id,
      categoryName: ctx.category.name,
      priceMinor: 5000,
      currency: 'INR',
      contentRevision: 1,
    },
    amountMinor: 5000,
    paymentMethod: 'OFFLINE',
    status: 'CANCELLED',
    paymentStatus: 'OFFLINE_PENDING',
    holdsClaim: false,
  });
  await Order.collection.updateOne({ _id: historical._id }, { $set: { createdAt: fixed } });
  const historicalFrom = '2026-01-01T00:00:00.000Z';
  const historicalTo = '2026-01-02T00:00:00.000Z';
  const ist = await admin(
    'get',
    `/admin/dashboard?from=${historicalFrom}&to=${historicalTo}&timezone=Asia%2FKolkata`,
  ).expect(200);
  assert.equal(ist.body.data.period.newOrders, 1);
  assert.equal(ist.body.data.daily.find((day) => day.date === '2026-01-02').newOrders, 1);
  const utc = await admin(
    'get',
    `/admin/dashboard?from=${historicalFrom}&to=${historicalTo}&timezone=UTC`,
  ).expect(200);
  assert.equal(utc.body.data.period.newOrders, 1);
  assert.equal(utc.body.data.daily.find((day) => day.date === '2026-01-01').newOrders, 1);

  // Empty historical range returns zero buckets and zero period counts without leaking current totals.
  const empty = await admin(
    'get',
    `/admin/dashboard?from=2020-01-01T00:00:00.000Z&to=2020-01-03T00:00:00.000Z&timezone=UTC`,
  ).expect(200);
  assert.equal(empty.body.data.period.newOrders, 0);
  assert.equal(empty.body.data.period.testPayments.acceptedCount, 0);
  assert.equal(empty.body.data.period.testPayments.acceptedAmountMinor, 0);
  assert.equal(empty.body.data.period.offlineAcknowledgedCount, 0);
  assert.equal(empty.body.data.daily.length, 2);
  assert.ok(
    empty.body.data.daily.every(
      (day) =>
        day.newOrders === 0 &&
        day.completedOrders === 0 &&
        day.newListings === 0 &&
        day.testAcceptedCount === 0 &&
        day.testAcceptedAmountMinor === 0 &&
        day.offlineAcknowledgedCount === 0,
    ),
  );
  for (const query of [
    'timezone=Not%2FAZone',
    'from=2026-01-02T00:00:00.000Z&to=2026-01-01T00:00:00.000Z',
    'from=2024-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z',
    'unknown=1',
  ])
    await admin('get', `/admin/dashboard?${query}`).expect(422);
});

test('valid reviewed retained-claim completion and concurrent moderation races preserve one decision', async (t) => {
  const ctx = await boot(t, {
    name: 'campuscart_ci_admin_races',
    users: ['admin', 'admin2', 'seller', 'buyer'],
  });
  const { admin, admin2, seller, buyer } = ctx.actors;

  const item = await ctx.newActive('Reviewed completion item', 14000);
  const order = await ctx.reserve(item, 'OFFLINE', buyer);
  const completedAt = new Date();
  const handoffUpdate = await Order.updateOne(
    { _id: order.id, holdsClaim: true, status: 'RESERVED' },
    {
      $set: {
        status: 'REVIEW_REQUIRED',
        reviewReason: 'LISTING_REMOVED',
        paymentStatus: 'OFFLINE_ACKNOWLEDGED',
        'offline.arrangementConfirmedAt': completedAt,
        'offline.buyerPaidAt': completedAt,
        'offline.sellerReceivedAt': completedAt,
        'handoff.buyerReceivedAt': completedAt,
        'handoff.sellerHandedOverAt': completedAt,
      },
    },
  );
  assert.equal(handoffUpdate.modifiedCount, 1);
  const review = await admin('get', `/admin/orders/${order.id}`).expect(200);
  assert.equal(review.body.data.status, 'REVIEW_REQUIRED');
  assert.equal(review.body.data.holdsClaim, true);
  const completed = await admin('post', `/admin/orders/${order.id}/resolve-review`)
    .send({
      expectedVersion: review.body.data.version,
      decision: 'COMPLETE_ORDER',
      reason: 'Both handoffs and offline payment verified in review',
    })
    .expect(200);
  assert.equal(completed.body.data.status, 'COMPLETED');
  assert.equal(completed.body.data.paymentStatus, 'OFFLINE_ACKNOWLEDGED');
  assert.equal(completed.body.data.holdsClaim, false);
  assert.equal(completed.body.data.offline.arrangementConfirmedAt.slice(0, 10), completedAt.toISOString().slice(0, 10));
  assert.ok(completed.body.data.handoff.buyerReceivedAt);
  assert.ok(completed.body.data.handoff.sellerHandedOverAt);
  const sold = await seller('get', `/listings/${item.id}`).expect(200);
  assert.equal(sold.body.data.status, 'SOLD');
  assert.equal(sold.body.data.soldOrderId, order.id);
  assert.equal(sold.body.data.claimOrderId, null);
  const storedOrder = await Order.findById(order.id);
  assert.equal(storedOrder.itemSnapshot.title, 'Reviewed completion item');
  assert.equal(storedOrder.holdsClaim, false);
  assert.ok(
    await Audit.exists({
      action: 'COMPLETE_ORDER',
      targetType: 'ORDER',
      targetId: order.id,
    }),
  );
  assert.ok(
    await OrderEvent.exists({
      orderId: order.id,
      eventType: 'REVIEW_RESOLVED',
      toStatus: 'COMPLETED',
    }),
  );
  assert.ok(
    await Outbox.exists({
      type: 'NOTICE',
      'payload.targetType': 'ORDER',
      'payload.targetId': order.id,
      'payload.title': /completed/i,
    }),
  );
  await admin('post', `/admin/orders/${order.id}/resolve-review`)
    .send({ expectedVersion: completed.body.data.version, decision: 'COMPLETE_ORDER', reason: 'Repeat' })
    .expect(409);

  // Concurrent admin approval vs student edit: one wins, the other gets a guarded conflict.
  const pendingEdit = await ctx.newSubmitted('Concurrent edit item', 15000);
  const editVersion = pendingEdit.submitted.version;
  const [approveOutcome, editOutcome] = await Promise.all([
    admin('post', `/admin/listings/${pendingEdit.id}/approve`)
      .send({
        expectedVersion: editVersion,
        contentRevision: pendingEdit.submitted.contentRevision,
      }),
    seller('patch', `/listings/${pendingEdit.id}`)
      .send({ expectedVersion: editVersion, description: 'Edited during moderation' }),
  ]);
  assert.ok([approveOutcome.status, editOutcome.status].includes(200));
  assert.ok([approveOutcome.status, editOutcome.status].includes(409));
  assert.ok([approveOutcome.status, editOutcome.status].every((s) => s < 500));
  const afterEditRace = await seller('get', `/listings/${pendingEdit.id}`).expect(200);
  assert.ok(['ACTIVE', 'PENDING_REVIEW'].includes(afterEditRace.body.data.status));
  assert.equal(
    await Audit.countDocuments({ targetId: pendingEdit.id, action: 'APPROVE' }),
    afterEditRace.body.data.status === 'ACTIVE' ? 1 : 0,
  );

  // Concurrent admin approval vs seller withdraw uses the same single-winner guard.
  const pendingWithdraw = await ctx.newSubmitted('Concurrent withdraw item', 16000);
  const withdrawVersion = pendingWithdraw.submitted.version;
  const [approveWithdraw, withdrawOutcome] = await Promise.all([
    admin('post', `/admin/listings/${pendingWithdraw.id}/approve`)
      .send({
        expectedVersion: withdrawVersion,
        contentRevision: pendingWithdraw.submitted.contentRevision,
      }),
    seller('delete', `/listings/${pendingWithdraw.id}?expectedVersion=${withdrawVersion}`),
  ]);
  assert.ok([approveWithdraw.status, withdrawOutcome.status].includes(200));
  assert.ok([approveWithdraw.status, withdrawOutcome.status].includes(409));
  assert.ok([approveWithdraw.status, withdrawOutcome.status].every((s) => s < 500));
  const afterWithdrawRace = await seller('get', `/listings/${pendingWithdraw.id}`).expect(200);
  assert.ok(['ACTIVE', 'WITHDRAWN'].includes(afterWithdrawRace.body.data.status));

  // Two reviewers approving the same revision cannot both succeed.
  const pendingDouble = await ctx.newSubmitted('Double reviewer item', 17000);
  const reviewVersion = pendingDouble.submitted.version;
  const doubleBody = {
    expectedVersion: reviewVersion,
    contentRevision: pendingDouble.submitted.contentRevision,
  };
  const [firstApprove, secondApprove] = await Promise.all([
    admin('post', `/admin/listings/${pendingDouble.id}/approve`).send(doubleBody),
    admin2('post', `/admin/listings/${pendingDouble.id}/approve`).send(doubleBody),
  ]);
  assert.deepEqual([firstApprove.status, secondApprove.status].sort(), [200, 409]);
  assert.equal(
    await Audit.countDocuments({ targetId: pendingDouble.id, action: 'APPROVE' }),
    1,
  );
  assert.equal((await Listing.findById(pendingDouble.id)).status, 'ACTIVE');
});
