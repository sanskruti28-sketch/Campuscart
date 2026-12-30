import { User, Session } from '../auth/models.js';
import { Report } from './models.js';
import { Order } from '../orders/models.js';
import { Listing, Audit } from '../listings/models.js';
import { Message, Conversation } from '../messaging/models.js';
import { conversationFor } from '../messaging/service.js';
import { currentListing, missing, conflict } from '../listings/service.js';
import { partyFilter, recordOrder } from '../orders/service.js';
import { enqueue } from '../../lib/outbox.js';
import { enqueueEmail } from '../../lib/emailOutbox.js';
import { denied } from '../auth/service.js';
export const userDTO = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  status: u.status,
  role: u.role,
  emailVerifiedAt: u.emailVerifiedAt,
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt,
});
export function reportDTO(r, admin = false, reporter = null) {
  return {
    id: r.id,
    targetType: r.targetType,
    targetId: r.targetId,
    reasonCode: r.reasonCode,
    status: r.status,
    createdAt: r.createdAt,
    resolvedAt: r.resolvedAt,
    ...(r.resolutionCode && { resolutionCode: r.resolutionCode }),
    ...(['RESOLVED', 'DISMISSED'].includes(r.status) && {
      resolutionSummary:
        r.status === 'RESOLVED'
          ? 'Review completed. See the recorded outcome status.'
          : 'No action was taken on this report.',
    }),
    ...(admin && {
      reporterId: r.reporterId,
      ...(reporter && { reporter: { id: reporter.id, name: reporter.name } }),
      description: r.description,
      assignedAdminId: r.assignedAdminId,
      resolutionNotes: r.resolutionNotes,
      resolvedBy: r.resolvedBy,
      evidenceImages: (r.evidenceImages ?? []).map((image) => ({
        publicId: image.publicId,
        format: image.format,
        secureUrl: `/api/v1/admin/reports/${r.id}/media/${Buffer.from(image.publicId).toString('base64url')}`,
      })),
      version: r.version,
    }),
  };
}
export async function submitReport(actor, input, session) {
  const { targetType, targetId, reasonCode } = input;
  const reasons = {
    LISTING: ['MISLEADING_LISTING', 'PROHIBITED_ITEM', 'SPAM', 'HARASSMENT', 'FRAUD_SUSPECTED', 'OTHER'],
    USER: ['SPAM', 'HARASSMENT', 'FRAUD_SUSPECTED', 'OTHER'],
    MESSAGE: ['SPAM', 'HARASSMENT', 'FRAUD_SUSPECTED', 'OTHER'],
    ORDER: ['ORDER_DISPUTE', 'FRAUD_SUSPECTED', 'OTHER'],
  };
  if (!reasons[targetType]?.includes(reasonCode) || (reasonCode === 'OTHER' && !input.description))
    throw denied(422, 'INVALID_REASON', 'Choose a reason for the selected target.');
  const evidenceImages =
    targetType === 'LISTING'
      ? (await currentListing(actor, targetId, session)).images.map((i) => ({
          publicId: i.publicId,
          assetId: i.assetId,
          version: i.version,
          format: i.format,
          secureUrl: i.secureUrl,
        }))
      : [];
  if (targetType === 'ORDER' && !(await Order.exists(partyFilter(actor, targetId)).session(session)))
    throw missing();
  if (targetType === 'MESSAGE') {
    const m = await Message.findById(targetId).session(session);
    if (!m) throw missing();
    await conversationFor(actor, m.conversationId.toString(), session);
  }
  if (targetType === 'USER') {
    if (String(targetId) === actor.id) throw denied(422, 'INVALID_REASON', 'You cannot report yourself.');
    const linked =
      (await Conversation.exists({ participantIds: { $all: [actor._id, targetId] } }).session(session)) ||
      (await Order.exists({
        $or: [
          { buyerId: actor._id, sellerId: targetId },
          { buyerId: targetId, sellerId: actor._id },
        ],
      }).session(session));
    if (!linked) {
      const item = await Listing.findOne({
        sellerId: targetId,
        status: 'ACTIVE',
        $expr: { $eq: ['$approvedRevision', '$contentRevision'] },
      }).session(session);
      if (!item) throw missing();
      await currentListing(actor, item.id, session);
    }
  }
  const [r] = await Report.create(
    [
      {
        ...input,
        evidenceImages,
        evidenceImageIds: evidenceImages.map((i) => i.publicId),
        reporterId: actor.id,
      },
    ],
    { session },
  );
  return r._id;
}
export async function reviewReport(actor, id, action, input, session, requestId) {
  const r = await Report.findById(id).session(session);
  if (!r) throw missing();
  if (r.version !== input.expectedVersion || ['DISMISSED', 'RESOLVED'].includes(r.status)) throw conflict();
  const before = r.status;
  if (action === 'claim') {
    if (r.assignedAdminId && !r.assignedAdminId.equals(actor._id) && !input.takeoverReason) throw conflict();
    r.status = 'IN_REVIEW';
    r.assignedAdminId = actor._id;
  } else {
    if (r.status !== 'IN_REVIEW' || !r.assignedAdminId?.equals(actor._id)) throw conflict();
    if (action === 'remove-message') {
      if (
        r.targetType !== 'MESSAGE' ||
        !(await Message.findOneAndUpdate(
          { _id: r.targetId, status: 'VISIBLE' },
          { status: 'REMOVED' },
          { session },
        ))
      )
        throw conflict();
    } else {
      r.status = action === 'resolve' ? 'RESOLVED' : 'DISMISSED';
      r.resolutionNotes = input.resolutionNotes ?? input.reason;
      r.resolutionCode = input.resolutionCode;
      r.resolvedBy = actor.id;
      r.resolvedAt = new Date();
      await enqueue(session, `report:${id}:${r.status}`, 'NOTICE', {
        userId: r.reporterId,
        type: 'REPORT_DECISION',
        targetType: 'REPORT',
        targetId: r.id,
        title: `Your report was ${r.status.toLowerCase()}`,
        body:
          r.status === 'RESOLVED'
            ? 'Review is complete. Open your report for the outcome status.'
            : 'No action was taken on this report. Open your report for the outcome status.',
      });
      await enqueueEmail(session, `email:report:${id}:${r.status}`, r.reporterId, 'REPORT_DECISION', {
        reportId: r.id,
        status: r.status,
      });
    }
  }
  r.version++;
  await r.save({ session });
  await Audit.create(
    [
      {
        actorId: actor.id,
        action: `REPORT_${action.toUpperCase()}`,
        targetType: 'REPORT',
        targetId: id,
        before,
        after: r.status,
        reason: input.reason ?? input.resolutionNotes ?? input.takeoverReason,
        correlationId: requestId,
      },
    ],
    { session },
  );
  return r._id;
}
export async function changeStatus(actor, id, action, input, session, config, requestId) {
  const user = await User.findOne({ _id: id, role: 'student' }).session(session);
  if (!user) throw missing();
  const before = user.status;
  if (action === 'suspend') {
    if (!['ACTIVE', 'PENDING_VERIFICATION'].includes(before)) throw conflict();
    user.status = 'SUSPENDED';
  } else {
    if (before !== 'SUSPENDED' || !user.emailVerifiedAt || !config.domains.includes(user.email.split('@')[1]))
      throw conflict();
    user.status = 'ACTIVE';
  }
  user.authVersion++;
  user.eligibilityVersion++;
  await user.save({ session });
  await Session.updateMany({ userId: id, revokedAt: null }, { revokedAt: new Date() }, { session });
  if (action === 'suspend') {
    const orders = await Order.find({
      holdsClaim: true,
      $or: [{ buyerId: id }, { sellerId: id }],
      status: { $in: ['RESERVED', 'CONFIRMED'] },
    }).session(session);
    for (const order of orders) {
      const prev = order.status;
      order.status = 'REVIEW_REQUIRED';
      order.reviewReason = 'PARTICIPANT_RESTRICTED';
      order.version++;
      await order.save({ session });
      await recordOrder(order, null, 'PARTICIPANT_RESTRICTED', prev, session);
    }
  }
  await enqueueEmail(
    session,
    `email:account:${id}:${user.authVersion}`,
    user._id,
    'ACCOUNT_STATUS_SECURITY',
    { status: user.status, action },
  );
  await Audit.create(
    [
      {
        actorId: actor.id,
        action: `USER_${action.toUpperCase()}`,
        targetType: 'USER',
        targetId: id,
        before,
        after: user.status,
        reason: input.reason,
        correlationId: requestId,
      },
    ],
    { session },
  );
  return user._id;
}
