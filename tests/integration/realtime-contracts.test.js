import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io } from 'socket.io-client';
import { boot, attachRealtime } from '../helpers/fixture.js';
import { Notification, Message } from '../../server/src/modules/messaging/models.js';
import { Session } from '../../server/src/modules/auth/models.js';
import { Outbox } from '../../server/src/database.js';

function connect(url, origin, token) {
  return io(url, {
    transports: ['websocket'],
    extraHeaders: { Origin: origin },
    auth: { accessToken: token },
    reconnection: false,
    forceNew: true,
  });
}
function opened(socket, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('socket connect timeout')), ms);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
function disconnected(socket, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('socket disconnect timeout')), ms);
    socket.once('disconnect', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}
const ackOf = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);

test('private chat authorization, realtime origin/session guards, reconnect catch-up and notification read states', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_realtime_contracts' });
  const { app, ids } = ctx;
  const { seller, buyer, other, admin } = ctx.actors;
  const item = await ctx.newActive('Realtime chat contract item', 14500);

  // Conversation creation guards, idempotency and participant-only reads.
  await request(app).post('/api/v1/conversations').send({ listingId: item.id }).expect(401);
  await seller('post', '/conversations').send({ listingId: item.id }).expect(404);
  await admin('post', '/conversations').send({ listingId: item.id }).expect(404);
  await buyer('post', '/conversations')
    .send({ listingId: '000000000000000000000000' })
    .expect(404);
  await buyer('post', '/conversations').send({ listingId: item.id, extra: true }).expect(422);
  const pendingItem = await ctx.newSubmitted('Pending realtime item', 9000);
  await buyer('post', '/conversations').send({ listingId: pendingItem.id }).expect(404);
  const convKey = randomUUID();
  const created = await buyer('post', '/conversations', convKey)
    .send({ listingId: item.id })
    .expect(201);
  const cid = created.body.data.id;
  const replayConv = await buyer('post', '/conversations', convKey)
    .send({ listingId: item.id })
    .expect(200);
  assert.equal(replayConv.body.data.id, cid);
  await buyer('post', '/conversations', convKey)
    .send({ listingId: item.id, orderId: '000000000000000000000000' })
    .expect(409);
  await other('get', `/conversations/${cid}`).expect(404);
  await other('get', `/conversations/${cid}/messages`).expect(404);
  await other('post', `/conversations/${cid}/messages`)
    .send({ clientMessageId: randomUUID(), body: 'Sneaking in' })
    .expect(404);
  await other('put', `/conversations/${cid}/read`)
    .send({ lastReadMessageId: '000000000000000000000000' })
    .expect(404);
  await seller('get', '/conversations/not-a-valid-id').expect(404);
  await buyer('get', '/conversations?page=0').expect(422);
  await buyer('get', '/conversations?cursor=opaque').expect(422);

  // Message validation and idempotent REST retry.
  for (const body of [
    {},
    { clientMessageId: randomUUID() },
    { clientMessageId: 'not-a-uuid', body: 'hello' },
    { clientMessageId: randomUUID(), body: '   ' },
    { clientMessageId: randomUUID(), body: 'x'.repeat(2001) },
    { clientMessageId: randomUUID(), body: 'hello', extra: true },
  ])
    await buyer('post', `/conversations/${cid}/messages`).send(body).expect(422);
  assert.equal(await Message.countDocuments({ conversationId: cid }), 0);

  const { url, gateway } = await attachRealtime(ctx, t);
  const sockets = [];
  const track = (socket) => {
    sockets.push(socket);
    return socket;
  };
  t.after(() => sockets.forEach((s) => s.disconnect()));

  // Protocol-level connection guards: bad origin and invalid token never connect.
  await assert.rejects(
    opened(track(connect(url, 'http://evil.example', ctx.tokens.buyer))),
    () => true,
  );
  await assert.rejects(opened(track(connect(url, ctx.config.origin, 'not-a-token'))), () => true);
  await assert.rejects(opened(track(connect(url, ctx.config.origin, undefined))), () => true);

  const buyerSocket = track(connect(url, ctx.config.origin, ctx.tokens.buyer));
  const sellerSocket = track(connect(url, ctx.config.origin, ctx.tokens.seller));
  const otherSocket = track(connect(url, ctx.config.origin, ctx.tokens.other));
  await Promise.all([opened(buyerSocket), opened(sellerSocket), opened(otherSocket)]);

  // Guessed or foreign conversation rooms are denied on join, send and read.
  const guessedJoin = await ackOf(otherSocket, 'conversation:join', { conversationId: cid });
  assert.equal(guessedJoin.success, false);
  assert.equal(guessedJoin.error.code, 'NOT_FOUND');
  const guessedSend = await ackOf(otherSocket, 'message:send', {
    conversationId: cid,
    clientMessageId: randomUUID(),
    body: 'Not allowed',
  });
  assert.equal(guessedSend.success, false);
  assert.equal(guessedSend.error.code, 'NOT_FOUND');
  const malformed = await ackOf(buyerSocket, 'conversation:join', { conversationId: 'bogus' });
  assert.equal(malformed.success, false);
  assert.equal(malformed.error.code, 'NOT_FOUND');

  // Joined sockets receive live messages and dedupe retries with changed content rejected.
  const buyerJoin = await ackOf(buyerSocket, 'conversation:join', { conversationId: cid });
  assert.equal(buyerJoin.success, true);
  assert.equal(buyerJoin.data.joined, true);
  const sellerJoin = await ackOf(sellerSocket, 'conversation:join', { conversationId: cid });
  assert.equal(sellerJoin.success, true);
  assert.equal(sellerJoin.data.lastSequence, 0);
  const firstPayload = { clientMessageId: randomUUID(), body: 'Is the item still available?' };
  const sent = await ackOf(buyerSocket, 'message:send', { conversationId: cid, ...firstPayload });
  assert.equal(sent.success, true);
  assert.equal(sent.data.message.sequence, 1);
  const liveMessage = new Promise((resolve) => sellerSocket.once('message:new', resolve));
  const messageNotice = await Outbox.findOne({ 'payload.messageId': sent.data.message.id });
  assert.ok(messageNotice);
  assert.match(messageNotice.payload.body, /sent you a message/);
  await gateway.notify(messageNotice);
  assert.equal((await liveMessage).id, sent.data.message.id);
  const retried = await ackOf(buyerSocket, 'message:send', { conversationId: cid, ...firstPayload });
  assert.equal(retried.success, true);
  assert.equal(retried.data.message.id, sent.data.message.id);
  assert.equal(retried.data.replayed, true);
  const altered = await ackOf(buyerSocket, 'message:send', {
    conversationId: cid,
    clientMessageId: firstPayload.clientMessageId,
    body: 'Altered content',
  });
  assert.equal(altered.success, false);
  assert.equal(altered.error.code, 'VERSION_CONFLICT');
  assert.equal(await Message.countDocuments({ conversationId: cid }), 1);

  // Notification delivery uses the outbox body; read endpoints are private and idempotent.
  const buyerNotice = {
    eventKey: `notice:buyer:order:${item.id}`,
    payload: {
      userId: ids.buyer,
      title: 'Order update',
      body: 'Your reserved item is ready for handoff.',
      targetType: 'ORDER',
      targetId: item.id,
      type: 'ORDER_UPDATE',
    },
  };
  const liveNotice = new Promise((resolve) => buyerSocket.once('notification:new', resolve));
  await gateway.notify(buyerNotice);
  await gateway.notify(buyerNotice);
  const receivedNotice = await liveNotice;
  assert.equal(receivedNotice.title, 'Order update');
  assert.equal(receivedNotice.body, 'Your reserved item is ready for handoff.');
  assert.equal(await Notification.countDocuments({ userId: ids.buyer }), 1);
  const unreadList = await buyer('get', '/me/notifications?unreadOnly=true&limit=10').expect(200);
  assert.equal(unreadList.body.data.length, 1);
  assert.equal(unreadList.body.data[0].body, 'Your reserved item is ready for handoff.');
  assert.equal(unreadList.body.meta.total, 1);
  assert.equal((await buyer('get', '/me/notifications/unread-count').expect(200)).body.data.unreadCount, 1);
  const noticeId = unreadList.body.data[0].id;
  await other('put', `/me/notifications/${noticeId}/read`).expect(404);
  await seller('put', `/me/notifications/${noticeId}/read`).expect(404);
  await buyer('put', `/me/notifications/not-an-id/read`).expect(422);
  const marked = await buyer('put', `/me/notifications/${noticeId}/read`).expect(200);
  assert.ok(marked.body.data.readAt);
  const markedAgain = await buyer('put', `/me/notifications/${noticeId}/read`).expect(200);
  assert.equal(markedAgain.body.data.readAt, marked.body.data.readAt);
  assert.equal((await buyer('get', '/me/notifications/unread-count').expect(200)).body.data.unreadCount, 0);
  assert.equal(
    (await buyer('get', '/me/notifications?unreadOnly=true').expect(200)).body.data.length,
    0,
  );
  assert.equal(await Notification.countDocuments({ userId: ids.buyer }), 1);

  // Mark-all-read applies only to caller's unread notices and replays safely.
  await gateway.notify({
    eventKey: `notice:buyer:second:${item.id}`,
    payload: {
      userId: ids.buyer,
      title: 'Second update',
      body: 'Second notice body.',
      targetType: 'LISTING',
      targetId: item.id,
      type: 'ORDER_UPDATE',
    },
  });
  await gateway.notify({
    eventKey: `notice:other:second:${item.id}`,
    payload: {
      userId: ids.other,
      title: 'Other student update',
      body: 'Other student notice body.',
      targetType: 'LISTING',
      targetId: item.id,
      type: 'ORDER_UPDATE',
    },
  });
  assert.equal((await buyer('get', '/me/notifications/unread-count').expect(200)).body.data.unreadCount, 1);
  const readAllKey = randomUUID();
  const readAll = await buyer('post', '/me/notifications/read-all', readAllKey).send({}).expect(200);
  assert.equal(readAll.body.data.unreadCount, 0);
  await buyer('post', '/me/notifications/read-all', readAllKey).send({}).expect(200);
  assert.equal((await other('get', '/me/notifications/unread-count').expect(200)).body.data.unreadCount, 1);
  assert.equal(await Notification.countDocuments({ userId: ids.buyer, readAt: null }), 0);

  // Offline disconnect then reconnect catches up through lastSequence and page history.
  sellerSocket.disconnect();
  const secondPayload = { clientMessageId: randomUUID(), body: 'Sent while seller was offline' };
  const second = await ackOf(buyerSocket, 'message:send', { conversationId: cid, ...secondPayload });
  assert.equal(second.success, true);
  assert.equal(second.data.message.sequence, 2);
  const sellerAgain = track(connect(url, ctx.config.origin, ctx.tokens.seller));
  await opened(sellerAgain);
  const rejoined = await ackOf(sellerAgain, 'conversation:join', { conversationId: cid });
  assert.equal(rejoined.success, true);
  assert.equal(rejoined.data.lastSequence, 2);
  const latestPage = await seller('get', `/conversations/${cid}/messages?limit=1&page=1`).expect(200);
  assert.deepEqual(
    latestPage.body.data.map((m) => [m.sequence, m.id]),
    [[2, second.data.message.id]],
  );
  const earlierPage = await seller('get', `/conversations/${cid}/messages?limit=1&page=2`).expect(200);
  assert.deepEqual(
    earlierPage.body.data.map((m) => [m.sequence, m.id]),
    [[1, sent.data.message.id]],
  );
  const socketRead = await ackOf(sellerAgain, 'conversation:read', {
    conversationId: cid,
    lastReadMessageId: second.data.message.id,
  });
  assert.equal(socketRead.success, true);
  assert.equal(socketRead.data.lastReadSequence, 2);
  assert.equal(socketRead.data.unreadCount, 0);

  // Per-socket spam limit trips after 60 actions within the window.
  const spamSocket = track(connect(url, ctx.config.origin, ctx.tokens.buyer));
  await opened(spamSocket);
  let spamAck;
  for (let n = 1; n <= 61; n++) {
    spamAck = await ackOf(spamSocket, 'conversation:join', { conversationId: cid });
    if (n < 61) assert.equal(spamAck.success, true, `action ${n} failed`);
  }
  assert.equal(spamAck.success, false);
  assert.equal(spamAck.error.code, 'RATE_LIMITED');

  // Logout revokes the live socket and further REST access; fresh login is required.
  const logoutSocket = track(connect(url, ctx.config.origin, ctx.tokens.buyer));
  await opened(logoutSocket);
  const logoutDisconnect = disconnected(logoutSocket);
  await ctx.identity.logout(ctx.sessions.buyer.refreshToken);
  assert.equal(await logoutDisconnect, true);
  await buyer('get', '/me').expect(401);
  await buyer('get', `/conversations/${cid}/messages`).expect(401);

  // Session expiry is enforced by the periodic socket guard even before JWT expiry.
  const expiryLogin = await ctx.identity.login({ email: 'other@tcetmumbai.in', password: ctx.password });
  const expirySocket = track(connect(url, ctx.config.origin, expiryLogin.accessToken));
  await opened(expirySocket);
  const expiryDisconnect = disconnected(expirySocket);
  await Session.updateMany(
    { userId: ids.other, revokedAt: null },
    { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
  assert.equal(await expiryDisconnect, true);
  await request(app)
    .get('/api/v1/me')
    .set('Authorization', `Bearer ${expiryLogin.accessToken}`)
    .expect(401);
});
