import { Router } from 'express';
import { Server } from 'socket.io';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Conversation, Message, Notification } from './models.js';
import { command, missing } from '../listings/service.js';
import {
  conversationFor,
  startConversation,
  sendMessage,
  markRead,
  messageDTO,
  conversationDTO,
  parse,
  objectId,
} from './service.js';
import { denied } from '../auth/service.js';
import { anchor, position } from '../../cursors.js';
export function communicationRoutes(identity, config) {
  const router = Router();
  const authorize=(studentOnly)=>async (req, res, next) => {
    const { user } = await identity.authenticate(
      /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1],
    );
    if (studentOnly && user.role !== 'student') throw missing();
    req.actor = user;
    next();
  };
  router.use('/conversations',authorize(true));
  router.use('/me/notifications',authorize(false));
  const send = (res, data, status = 200, meta = {}) =>
    res.status(status).json({ success: true, data, meta: { ...res.locals.meta, ...meta } });
  router.post('/conversations', async (req, res) => {
    const body = parse(z.strictObject({ listingId: objectId, orderId: objectId.optional() }), req.body);
    const result = await command(req.actor, 'conversation', req.get('Idempotency-Key'), body, (s) =>
      startConversation(req.actor, body, s),
    );
    send(
      res,
      await conversationDTO(await conversationFor(req.actor, String(result.id)), req.actor),
      result.replayed ? 200 : 201,
    );
  });
  router.get('/conversations', async (req, res) =>
    send(
      res,
      await Promise.all(
        (
          await Conversation.find({ participantIds: req.actor.id }).sort({ lastMessageAt: -1 }).limit(100)
        ).map((c) => conversationDTO(c, req.actor)),
      ),
    ),
  );
  router.get('/conversations/:id', async (req, res) =>
    send(res, await conversationDTO(await conversationFor(req.actor, req.params.id), req.actor)),
  );
  router.get('/conversations/:id/messages', async (req, res) => {
    const c = await conversationFor(req.actor, req.params.id);
    const { after, cursor, limit } = parse(
      z
        .strictObject({
          after: z.string().max(1024).optional(),
          cursor: z.string().max(1024).optional(),
          limit: z.coerce.number().int().min(1).max(100).default(20),
        })
        .refine((x) => !(x.after !== undefined && x.cursor !== undefined)),
      req.query,
    );
    const scope = (direction) => [req.actor.id, c.id, direction];
    const filter = { conversationId: c.id };
    if (after !== undefined) filter.sequence = { $gt: position(config.cursorKey, scope('forward'), after) };
    if (cursor !== undefined) filter.sequence = { $lt: position(config.cursorKey, scope('older'), cursor) };
    const docs = await Message.find(filter)
        .sort({ sequence: after !== undefined ? 1 : -1 })
        .limit(limit + 1),
      rows = docs.slice(0, limit);
    send(
      res,
      rows.map((m) => ({
        ...messageDTO(m),
        forwardAnchor: anchor(config.cursorKey, scope('forward'), m.sequence),
      })),
      200,
      {
        hasMore: docs.length > limit,
        nextCursor:
          docs.length > limit
            ? anchor(config.cursorKey, scope(after ? 'forward' : 'older'), rows.at(-1).sequence)
            : null,
        forwardAnchor: rows.length
          ? anchor(config.cursorKey, scope('forward'), Math.max(...rows.map((m) => m.sequence)))
          : null,
      },
    );
  });
  router.post(
    '/conversations/:id/messages',
    rateLimit({ windowMs: 60000, limit: 30, keyGenerator: (req) => req.actor.id }),
    async (req, res) => {
      const result = await sendMessage(req.actor, req.params.id, req.body);
      send(res, result.message, result.replayed ? 200 : 201);
    },
  );
  router.put('/conversations/:id/read', async (req, res) =>
    send(res, await markRead(req.actor, req.params.id, req.body.lastReadMessageId)),
  );
  const note = (n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    targetType: n.targetType,
    targetId: n.targetId,
    createdAt: n.createdAt,
    readAt: n.readAt,
  });
  router.get('/me/notifications', async (req, res) =>
    send(
      res,
      (
        await Notification.find({
          userId: req.actor.id,
          ...(req.query.unreadOnly === 'true' && { readAt: null }),
        })
          .sort({ _id: -1 })
          .limit(100)
      ).map(note),
    ),
  );
  router.get('/me/notifications/unread-count', async (req, res) =>
    send(res, { unreadCount: await Notification.countDocuments({ userId: req.actor.id, readAt: null }) }),
  );
  router.put('/me/notifications/:id/read', async (req, res) => {
    const n = await Notification.findOneAndUpdate(
      { _id: parse(objectId, req.params.id), userId: req.actor.id },
      { $min: { readAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!n) throw missing();
    send(res, note(n));
  });
  router.post('/me/notifications/read-all', async (req, res) => {
    await command(req.actor, 'read-all', req.get('Idempotency-Key'), {}, async (session) => {
      await Notification.updateMany(
        { userId: req.actor.id, readAt: null, createdAt: { $lte: new Date() } },
        { readAt: new Date() },
        { session },
      );
      return req.actor._id;
    });
    send(res, { unreadCount: await Notification.countDocuments({ userId: req.actor.id, readAt: null }) });
  });
  return router;
}
export function realtime(server, identity, origin) {
  const io = new Server(server, {
    maxHttpBufferSize: 16384,
    allowRequest: (req, cb) => cb(null, req.headers.origin === origin),
    cors: { origin, credentials: true },
  });
  const auth = (s) => identity.authenticate(s.handshake.auth.accessToken);
  io.use(async (s, next) => {
    try {
      const { user } = await auth(s);
      s.data.userId = user.id;
      next();
    } catch {
      next(Error('AUTH_REQUIRED'));
    }
  });
  io.on('connection', (s) => {
    s.join(`user:${s.data.userId}`);
    const timer = setInterval(() => auth(s).catch(() => s.disconnect(true)), 1000);
    s.on('disconnect', () => clearInterval(timer));
    let count = 0,
      start = Date.now();
    function listen(event, fn) {
      s.on(event, async (input, ack) => {
        if (typeof ack !== 'function') return;
        const meta = { requestId: randomUUID(), serverTime: new Date().toISOString() };
        try {
          if (Date.now() - start >= 60000) {
            start = Date.now();
            count = 0;
          }
          if (++count > 60) throw denied(429, 'RATE_LIMITED', 'Too many chat actions.');
          const { user } = await auth(s),
            c = await conversationFor(user, input?.conversationId);
          ack({ success: true, data: await fn(user, c, input), meta });
        } catch (err) {
          ack({
            success: false,
            error: {
              code: err.publicError ? err.code : 'INVALID_REQUEST',
              message: err.publicError ? err.message : 'Request rejected.',
            },
            meta,
          });
        }
      });
    }
    listen('conversation:join', async (u, c) => {
      await s.join(`conversation:${c.id}`);
      return { conversationId: c.id, lastSequence: c.lastSequence, joined: true };
    });
    listen('conversation:leave', async (u, c) => {
      await s.leave(`conversation:${c.id}`);
      return { conversationId: c.id, joined: false };
    });
    listen('message:send', (u, c, input) =>
      sendMessage(u, c.id, { clientMessageId: input.clientMessageId, body: input.body }),
    );
    listen('conversation:read', (u, c, input) => markRead(u, c.id, input.lastReadMessageId));
  });
  async function notify(event) {
    const p = event.payload;
    const n = await Notification.findOneAndUpdate(
      { userId: p.userId, dedupeKey: event.eventKey },
      { $setOnInsert: { title: p.title, targetId: p.targetId, targetType: p.targetType, type: p.type } },
      { upsert: true, returnDocument: 'after' },
    );
    const sockets = await io.in(`user:${p.userId}`).fetchSockets();
    for (const s of sockets) {
      try {
        const { user } = await auth(s);
        s.emit('notification:new', { id: n.id, type: n.type, title: n.title });
        if (p.type === 'NEW_MESSAGE') {
          await conversationFor(user, p.targetId);
          s.emit('conversation:updated', { conversationId: p.targetId });
          if (s.rooms.has(`conversation:${p.targetId}`)) {
            const m = await Message.findOne({ _id: p.messageId, conversationId: p.targetId });
            if (m) s.emit('message:new', messageDTO(m));
          }
        }
      } catch {
        s.disconnect(true);
      }
    }
  }
  return { io, notify };
}
