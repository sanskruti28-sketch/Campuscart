import mongoose, { Schema } from 'mongoose';
const id = Schema.Types.ObjectId;
const schema = new Schema(
  {
    reporterId: id,
    targetType: { type: String, enum: ['USER', 'ORDER', 'MESSAGE', 'LISTING'] },
    targetId: id,
    reasonCode: String,
    description: String,
    status: { type: String, enum: ['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'], default: 'OPEN' },
    evidenceImages: [{ publicId: String, assetId: String, version: Number, format: String }],
    evidenceImageIds: [String],
    assignedAdminId: id,
    resolvedBy: id,
    resolutionNotes: String,
    resolutionCode: String,
    resolvedAt: Date,
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);
schema.index({ status: 1, createdAt: 1 });
schema.index({ reporterId: 1, createdAt: -1 });
export const Report = mongoose.model('Report', schema);
