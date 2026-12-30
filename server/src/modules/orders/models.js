import mongoose, { Schema } from 'mongoose';
import { imageSchema } from '../listings/models.js';
const id = Schema.Types.ObjectId;
const order = new Schema(
  {
    listingId: { type: id, immutable: true },
    buyerId: { type: id, immutable: true },
    sellerId: { type: id, immutable: true },
    itemSnapshot: {
      title: String,
      condition: String,
      categoryId: id,
      categoryName: String,
      image: imageSchema,
      contentRevision: Number,
      priceMinor: Number,
      currency: String,
    },
    amountMinor: { type: Number, immutable: true },
    currency: { type: String, enum: ['INR'], immutable: true },
    paymentMethod: { type: String, enum: ['OFFLINE', 'ONLINE_TEST'], immutable: true },
    status: {
      type: String,
      enum: ['RESERVED', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'COMPLETED', 'REVIEW_REQUIRED'],
    },
    paymentStatus: String,
    holdsClaim: Boolean,
    acceptedPaymentAttemptId: id,
    reservation: {
      reservedAt: Date,
      expiresAt: Date,
      confirmedAt: Date,
      releasedAt: Date,
      closeRequestedAt: Date,
      closeReason: String,
      checkoutOfferedAt: Date,
    },
    offline: { arrangementConfirmedAt: Date, buyerPaidAt: Date, sellerReceivedAt: Date },
    handoff: { buyerReceivedAt: Date, sellerHandedOverAt: Date },
    confirmedAt: Date,
    completedAt: Date,
    cancelledAt: Date,
    expiredAt: Date,
    reviewReason: String,
    version: { type: Number, default: 0 },
  },
  { timestamps: true, strict: 'throw' },
);
order.index(
  { listingId: 1 },
  { unique: true, name: 'one_claim_per_listing', partialFilterExpression: { holdsClaim: true } },
);
order.index(
  { listingId: 1 },
  { unique: true, name: 'one_completed_sale_per_listing', partialFilterExpression: { status: 'COMPLETED' } },
);
order.index({ status: 1, holdsClaim: 1, 'reservation.expiresAt': 1 });
order.index({ status: 1, updatedAt: -1 });
order.index({ buyerId: 1, status: 1, _id: -1 });
order.index({ sellerId: 1, status: 1, _id: -1 });
order.index({ listingId: 1, createdAt: -1 });
order.index({ paymentMethod: 1, paymentStatus: 1, updatedAt: -1 });
export const Order = mongoose.model('Order', order);
const event = new Schema(
  {
    orderId: id,
    actorId: id,
    actorType: String,
    eventType: String,
    eventKey: String,
    fromStatus: String,
    toStatus: String,
    createdAt: Date,
  },
  { strict: 'throw' },
);
event.index({ orderId: 1, eventKey: 1 }, { unique: true });
event.index({ orderId: 1, _id: -1 });
export const OrderEvent = mongoose.model('OrderEvent', event);
