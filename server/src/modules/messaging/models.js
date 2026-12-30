import mongoose, { Schema } from 'mongoose';
const id = Schema.Types.ObjectId;
const conversation = new Schema(
  {
    listingId: id,
    sellerId: id,
    participantIds: [id],
    participantKey: String,
    orderId: id,
    lastSequence: { type: Number, default: 0 },
    lastMessageAt: Date,
    readCursors: { type: Map, of: Number, default: () => ({}) },
  },
  { timestamps: true, strict: 'throw' },
);
conversation.index({ listingId: 1, participantKey: 1 }, { unique: true });
conversation.index({ participantIds: 1, lastMessageAt: -1, _id: -1 });
export const Conversation = mongoose.model('Conversation', conversation);
const message = new Schema(
  {
    conversationId: id,
    senderId: id,
    clientMessageId: String,
    body: String,
    sequence: Number,
    status: { type: String, default: 'VISIBLE' },
  },
  { timestamps: true, strict: 'throw' },
);
message.index({ conversationId: 1, senderId: 1, clientMessageId: 1 }, { unique: true });
message.index({ conversationId: 1, sequence: 1 }, { unique: true });
export const Message = mongoose.model('Message', message);
const notification = new Schema(
  {
    userId: id,
    type: String,
    title: String,
    body: String,
    targetType: String,
    targetId: id,
    dedupeKey: String,
    readAt: Date,
  },
  { timestamps: true, strict: 'throw' },
);
notification.index({ userId: 1, dedupeKey: 1 }, { unique: true });
notification.index({ userId: 1, _id: -1 });
notification.index({ userId: 1, readAt: 1, _id: -1 });
export const Notification = mongoose.model('Notification', notification);
