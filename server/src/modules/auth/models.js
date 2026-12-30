import mongoose, { Schema } from 'mongoose';
const id = Schema.Types.ObjectId;
const user = new Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    email: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['student', 'admin'], required: true },
    status: {
      type: String,
      enum: ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'],
      required: true,
    },
    termsVersion: String,
    termsAcceptedAt: Date,
    emailVerifiedAt: Date,
    lastLoginAt: Date,
    profile: { department: String, year: Number, bio: String },
    contact: {
      whatsappNumber: String,
      whatsappEnabled: { type: Boolean, default: false },
      emailContactEnabled: { type: Boolean, default: false },
    },
    authVersion: { type: Number, default: 0 },
    eligibilityVersion: { type: Number, default: 0 },
    avatar: {
      publicId: String,
      assetId: String,
      secureUrl: String,
      width: Number,
      height: Number,
      format: String,
      version: String,
    },
    avatarVersion: { type: Number, default: 0 },
  },
  { timestamps: true, strict: 'throw' },
);
export const User = mongoose.model('User', user);
const challenge = new Schema(
  {
    userId: id,
    purpose: String,
    tokenDigest: { type: String, unique: true },
    expiresAt: { type: Date, expires: 0 },
    consumedAt: Date,
    attemptCount: Number,
  },
  { strict: 'throw' },
);
challenge.index({ userId: 1, purpose: 1 }, { unique: true });
export const Challenge = mongoose.model('AuthChallenge', challenge, 'auth_challenges');
const sessionSchema = new Schema(
  {
    userId: id,
    sessionId: { type: String, unique: true },
    authVersion: Number,
    expiresAt: { type: Date, expires: 0 },
    revokedAt: Date,
    refreshTokenDigest: String,
    previousRefreshTokenDigest: String,
    refreshRotatedAt: Date,
  },
  { strict: 'throw' },
);
sessionSchema.index(
  { refreshTokenDigest: 1 },
  { unique: true, partialFilterExpression: { refreshTokenDigest: { $type: 'string' } } },
);
sessionSchema.index({ userId: 1, revokedAt: 1 });
export const Session = mongoose.model('Session', sessionSchema);
export function self(user) {
  const { name, email, role, status, emailVerifiedAt, profile, contact, createdAt } = user;
  return {
    id: user.id,
    name,
    email,
    role,
    status,
    emailVerifiedAt,
    profile: {
      department: profile.department,
      year: profile.year,
      bio: profile.bio,
      ...(user.avatar?.publicId && {
        avatarUrl: user.avatar.secureUrl ?? `/api/v1/media/users/${user.id}/avatar`,
      }),
    },
    contact,
    createdAt,
  };
}
