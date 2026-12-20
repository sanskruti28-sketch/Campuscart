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
  { timestamps: true },
);
checkout.index(
  { providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: 'string' } } },
);
export const Checkout = mongoose.model('PaymentCheckout', checkout);
const attempt = new Schema(
  {
    orderId: id,
    checkoutId: id,
    providerPaymentId: { type: String, unique: true },
    status: String,
    providerStatus: String,
    observedAmountMinor: Number,
    observedCurrency: String,
    acceptedForOrder: Boolean,
    acceptedAmountMinor:Number,
    verifiedAt: Date,
    firstFailedAt: Date,
    amountRefundedMinor: Number,
  },
  { timestamps: true },
);
attempt.index({ orderId: 1 }, { unique: true, partialFilterExpression: { acceptedForOrder: true } });
export const Attempt = mongoose.model('PaymentAttempt', attempt);
export const Inbox = mongoose.model(
  'PaymentWebhookEvent',
  new Schema(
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
    { timestamps: true },
  ),
);
