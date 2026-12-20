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
  { timestamps: true },
);
conversation.index({ listingId: 1, participantKey: 1 }, { unique: true });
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
  { timestamps: true },
);
message.index({ conversationId: 1, senderId: 1, clientMessageId: 1 }, { unique: true });
message.index({ conversationId: 1, sequence: 1 }, { unique: true });
export const Message = mongoose.model('Message', message);
const notification = new Schema(
  {
    userId: id,
    type: String,
    title: String,
    targetType: String,
    targetId: id,
    dedupeKey: String,
    readAt: Date,
  },
  { timestamps: true },
);
notification.index({ userId: 1, dedupeKey: 1 }, { unique: true });
export const Notification = mongoose.model('Notification', notification);
