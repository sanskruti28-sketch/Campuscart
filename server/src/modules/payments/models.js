import mongoose, { Schema } from 'mongoose';
const id = Schema.Types.ObjectId;
const checkout = new Schema(
  {
    orderId: { type: id, unique: true },
    mode: { type: String, enum: ['TEST'], default: 'TEST' },
    merchantReference: { type: String, unique: true },
    expectedAmountMinor: Number,
    state: String,
    providerOrderId: String,
    leaseToken: String,
    leaseUntil: Date,
    nextCheckAt: Date,
  },
  { timestamps: true, strict: 'throw' },
);
checkout.index(
  { providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: 'string' } } },
);
checkout.index({ state: 1, nextCheckAt: 1, leaseUntil: 1 });
export const Checkout = mongoose.model('PaymentCheckout', checkout);
const attempt = new Schema(
  {
    orderId: id,
    checkoutId: id,
    providerPaymentId: String,
    status: String,
    providerStatus: String,
    observedAmountMinor: Number,
    observedCurrency: String,
    acceptedForOrder: Boolean,
    acceptedAmountMinor: Number,
    verifiedAt: Date,
    firstFailedAt: Date,
    amountRefundedMinor: Number,
  },
  { timestamps: true, strict: 'throw' },
);
attempt.index(
  { providerPaymentId: 1 },
  { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } },
);
attempt.index({ orderId: 1 }, { unique: true, partialFilterExpression: { acceptedForOrder: true } });
attempt.index({ orderId: 1, createdAt: -1 });
attempt.index({ checkoutId: 1, createdAt: -1 });
attempt.index({ status: 1, updatedAt: 1 });
export const Attempt = mongoose.model('PaymentAttempt', attempt);
const inboxSchema = new Schema(
  {
    eventKey: { type: String, unique: true },
    payloadDigest: String,
    eventType: String,
    providerOrderId: String,
    providerPaymentId: String,
    state: String,
    nextAttemptAt: Date,
    leaseToken: String,
    leaseUntil: Date,
    attemptCount: Number,
  },
  { timestamps: true, strict: 'throw' },
);
inboxSchema.index({ state: 1, nextAttemptAt: 1, leaseUntil: 1 });
inboxSchema.index({ providerOrderId: 1, state: 1 });
export const Inbox = mongoose.model('PaymentWebhookEvent', inboxSchema);
