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
    evidenceImages: [
      { publicId: String, assetId: String, version: String, format: String, secureUrl: String },
    ],
    evidenceImageIds: [String],
    assignedAdminId: id,
    resolvedBy: id,
    resolutionNotes: String,
    resolutionCode: String,
    resolvedAt: Date,
    version: { type: Number, default: 0 },
  },
  { timestamps: true, strict: 'throw' },
);
schema.index({ status: 1, createdAt: 1 });
schema.index({ reporterId: 1, createdAt: -1 });
schema.index({ targetType: 1, targetId: 1, createdAt: -1 });
schema.index({ assignedAdminId: 1, status: 1, createdAt: 1 });
export const Report = mongoose.model('Report', schema);
