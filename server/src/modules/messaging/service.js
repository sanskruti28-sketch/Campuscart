import mongoose from 'mongoose';
import { z } from 'zod';
import { Conversation, Message } from './models.js';
import { User } from '../auth/models.js';
import { Listing } from '../listings/models.js';
import { Order } from '../orders/models.js';
import { currentListing, missing, conflict } from '../listings/service.js';
import { denied } from '../auth/service.js';
import { enqueue } from '../../lib/outbox.js';
export const objectId = z.string().regex(/^[a-f0-9]{24}$/);
export function parse(schema, input) {
  const r = schema.safeParse(input);
  if (!r.success) throw denied(422, 'VALIDATION_ERROR', 'Invalid request fields.');
  return r.data;
}
export async function conversationFor(user, id, session = null) {
  if (!objectId.safeParse(id).success) throw missing();
  const conversation = await Conversation.findOne({ _id: id, participantIds: user._id }).session(session);
  if (!conversation || user.role !== 'student') throw missing();
  return conversation;
}
export async function startConversation(user, input, session) {
  let other, seller;
  if (input.orderId) {
    const order = await Order.findOne({
      _id: input.orderId,
      listingId: input.listingId,
      $or: [{ buyerId: user.id }, { sellerId: user.id }],
    }).session(session);
    if (!order) throw missing();
    seller = order.sellerId;
    other = order.buyerId.equals(user._id) ? seller : order.buyerId;
  } else {
    const item = await currentListing(user, input.listingId, session);
    if (item.status !== 'ACTIVE') throw missing();
    seller = item.sellerId;
    other = seller;
  }
  if (
    other.equals(user._id) ||
    !(await User.exists({ _id: other, status: 'ACTIVE', role: 'student' }).session(session))
  )
    throw missing();
  const participants = [String(other), user.id].sort();
  const row = await Conversation.findOneAndUpdate(
    { listingId: input.listingId, participantKey: participants.join(':') },
    {
      $setOnInsert: { sellerId: seller, participantIds: participants },
      ...(input.orderId && { $set: { orderId: input.orderId } }),
    },
    { upsert: true, returnDocument: 'after', session },
  );
  return row._id;
}
export function messageDTO(m) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    sequence: m.sequence,
    body: m.status === 'VISIBLE' ? m.body : 'Message removed',
    status: m.status,
    createdAt: m.createdAt,
  };
}
function formatConversation(c, user, { otherMap, unreadMap, latestMap }) {
  const otherId = String(c.participantIds.find((p) => !p.equals(user._id)));
  const latest = latestMap.get(c.id);
  return {
    id: c.id,
    listingId: c.listingId,
    orderId: c.orderId,
    lastSequence: c.lastSequence,
    lastMessageAt: c.lastMessageAt,
    lastMessagePreview: latest
      ? {
          senderId: latest.senderId,
          sequence: latest.sequence,
          body: latest.status === 'VISIBLE' ? latest.body : 'Message removed',
          createdAt: latest.createdAt,
        }
      : null,
    otherParticipant: { id: otherId, name: otherMap.get(otherId) },
    unreadCount: unreadMap.get(c.id) ?? 0,
  };
}
export async function conversationDTOs(rows, user) {
  if (!rows.length) return [];
  const otherIds = [...new Set(rows.map((c) => String(c.participantIds.find((p) => !p.equals(user._id)))))];
  const convIds = rows.map((c) => c._id);
  const cursorByConv = new Map(rows.map((c) => [c.id, c.readCursors.get(user.id) ?? 0]));
  const [others, latestRows, unreadRows] = await Promise.all([
    User.find({ _id: { $in: otherIds } }).select('name'),
    Message.aggregate([
      { $match: { conversationId: { $in: convIds } } },
      { $sort: { sequence: -1 } },
      { $group: { _id: '$conversationId', doc: { $first: '$$ROOT' } } },
    ]),
    Message.aggregate([
      {
        $match: {
          conversationId: { $in: convIds },
          senderId: { $ne: user._id },
          status: 'VISIBLE',
        },
      },
      { $project: { conversationId: 1, sequence: 1 } },
    ]),
  ]);
  const otherMap = new Map(others.map((o) => [o.id, o.name]));
  const latestMap = new Map(latestRows.map((r) => [String(r._id), r.doc]));
  const unreadMap = new Map();
  for (const m of unreadRows) {
    const cid = String(m.conversationId);
    if (m.sequence > (cursorByConv.get(cid) ?? 0)) unreadMap.set(cid, (unreadMap.get(cid) ?? 0) + 1);
  }
  return rows.map((c) => formatConversation(c, user, { otherMap, unreadMap, latestMap }));
}
export async function conversationDTO(c, user) {
  return (await conversationDTOs([c], user))[0];
}
export async function sendMessage(user, id, input) {
  const { clientMessageId, body } = parse(
    z.strictObject({ clientMessageId: z.uuid(), body: z.string().trim().min(1).max(2000) }),
    input,
  );
  return mongoose.connection.transaction(async (session) => {
    const c = await conversationFor(user, id, session);
    for (const uid of c.participantIds)
      if (
        !(await User.findOneAndUpdate(
          { _id: uid, status: 'ACTIVE', role: 'student' },
          { $inc: { eligibilityVersion: 1 } },
          { session },
        ))
      )
        throw missing();
    if (!c.orderId && !(await Listing.exists({ _id: c.listingId, status: 'ACTIVE' }).session(session)))
      throw conflict();
    const prior = await Message.findOne({ conversationId: id, senderId: user.id, clientMessageId }).session(
      session,
    );
    if (prior) {
      if (prior.body !== body) throw conflict();
      return { message: messageDTO(prior), replayed: true };
    }
    c.lastSequence++;
    c.lastMessageAt = new Date();
    await c.save({ session });
    const [m] = await Message.create(
      [{ conversationId: id, senderId: user.id, clientMessageId, body, sequence: c.lastSequence }],
      { session },
    );
    const recipient = c.participantIds.find((p) => !p.equals(user._id));
    await enqueue(session, `message:${m.id}`, 'NOTICE', {
      userId: recipient,
      targetType: 'CONVERSATION',
      targetId: id,
      type: 'NEW_MESSAGE',
      messageId: m.id,
      title: 'New campus message',
      body: 'Another student sent you a message. Open the conversation to read it.',
    });
    return { message: messageDTO(m), replayed: false };
  });
}
export async function markRead(user, id, lastReadMessageId) {
  const c = await conversationFor(user, id);
  const m = await Message.findOne({ _id: parse(objectId, lastReadMessageId), conversationId: c.id }).select(
    'sequence',
  );
  if (!m) throw missing();
  const fresh = await Conversation.findOneAndUpdate(
    { _id: c.id, participantIds: user._id },
    { $max: { [`readCursors.${user.id}`]: m.sequence } },
    { returnDocument: 'after' },
  );
  return {
    conversationId: id,
    lastReadSequence: fresh.readCursors.get(user.id),
    unreadCount: (await conversationDTO(fresh, user)).unreadCount,
  };
}
