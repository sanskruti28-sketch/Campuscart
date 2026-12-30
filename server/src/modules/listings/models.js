import mongoose, { Schema } from 'mongoose';
const id = Schema.Types.ObjectId;
export const imageSchema = new Schema(
  {
    publicId: String,
    assetId: String,
    version: String,
    width: Number,
    height: Number,
    format: String,
    secureUrl: String,
  },
  { _id: false },
);
const listing = new Schema(
  {
    sellerId: { type: id, required: true },
    title: { type: String, maxlength: 120 },
    description: { type: String, maxlength: 3000 },
    categoryId: id,
    condition: { type: String, enum: ['LIKE_NEW', 'GOOD', 'FAIR', 'POOR'] },
    priceMinor: { type: Number, min: 1, validate: Number.isSafeInteger },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    images: [imageSchema],
    status: {
      type: String,
      enum: ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'ACTIVE', 'RESERVED', 'SOLD', 'WITHDRAWN', 'REMOVED'],
      default: 'DRAFT',
    },
    contentRevision: { type: Number, default: 1 },
    approvedRevision: Number,
    claimOrderId: id,
    soldOrderId: id,
    version: { type: Number, default: 0 },
    publishedAt: Date,
    reviewedAt: Date,
  },
  { timestamps: true, strict: 'throw' },
);
listing.index({ title: 'text', description: 'text' });
listing.index({ status: 1, publishedAt: -1, _id: -1 });
listing.index({ status: 1, priceMinor: 1, _id: 1 });
listing.index({ status: 1, categoryId: 1, publishedAt: -1, _id: -1 });
listing.index({ status: 1, categoryId: 1, priceMinor: 1, _id: 1 });
listing.index({ status: 1, condition: 1, publishedAt: -1, _id: -1 });
listing.index({ sellerId: 1, status: 1, updatedAt: -1 });
listing.index({ status: 1, updatedAt: -1 });
export const Listing = mongoose.model('Listing', listing);
const reviewSchema = new Schema(
  {
    listingId: id,
    contentRevision: Number,
    adminId: id,
    action: String,
    reason: String,
    previousStatus: String,
    resultingStatus: String,
  },
  { timestamps: true, strict: 'throw' },
);
reviewSchema.index({ listingId: 1, _id: -1 });
reviewSchema.index({ adminId: 1, createdAt: -1 });
export const Review = mongoose.model('ListingReview', reviewSchema);
const wish = new Schema({ userId: id, listingId: id }, { timestamps: true, strict: 'throw' });
wish.index({ userId: 1, listingId: 1 }, { unique: true });
wish.index({ userId: 1, _id: -1 });
wish.index({ listingId: 1 });
export const Wish = mongoose.model('WishlistEntry', wish);
const receipt = new Schema(
  {
    actorId: id,
    operation: String,
    key: String,
    digest: String,
    resourceId: id,
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 86400000) },
  },
  { timestamps: true, strict: 'throw' },
);
receipt.index({ actorId: 1, operation: 1, key: 1 }, { unique: true });
receipt.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const Receipt = mongoose.model('IdempotencyRecord', receipt);
const auditSchema = new Schema(
  {
    actorId: id,
    action: String,
    targetType: String,
    targetId: id,
    reason: String,
    correlationId: String,
    before: String,
    after: String,
  },
  { timestamps: true, strict: 'throw' },
);
auditSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
auditSchema.index({ actorId: 1, createdAt: -1 });
auditSchema.index({ action: 1, createdAt: -1 });
auditSchema.index({ correlationId: 1 });
export const Audit = mongoose.model('AuditLog', auditSchema, 'audit_logs');
