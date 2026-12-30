import { randomUUID } from 'node:crypto';
import { Outbox } from '../database.js';

export function enqueue(session, eventKey, type, payload) {
  return Outbox.create(
    [{ eventKey, type, payload, state: 'PENDING', nextAttemptAt: new Date(), attemptCount: 0 }],
    { session },
  );
}
export async function dispatchOne(handlers, now = new Date()) {
  const leaseToken = randomUUID();
  const event = await Outbox.findOneAndUpdate(
    {
      type: { $in: Object.keys(handlers) },
      $or: [
        { state: { $in: ['PENDING', 'RETRYABLE'] }, nextAttemptAt: { $lte: now } },
        { state: 'PROCESSING', leaseUntil: { $lte: now } },
      ],
    },
    { state: 'PROCESSING', leaseToken, leaseUntil: new Date(+now + 60000), $inc: { attemptCount: 1 } },
    { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
  );
  if (!event) return false;
  const guard = { _id: event._id, leaseToken };
  try {
    await handlers[event.type](event);
    await Outbox.updateOne(guard, {
      state: 'DELIVERED',
      $unset: { payload: 1, leaseToken: 1, leaseUntil: 1 },
    });
  } catch {
    await Outbox.updateOne(guard, {
      state: event.attemptCount >= 10 ? 'DEAD_LETTER' : 'RETRYABLE',
      nextAttemptAt: new Date(+now + Math.min(300000, 5000 * 2 ** (event.attemptCount - 1))),
      lastErrorCode: 'DELIVERY_FAILED',
      $unset: { leaseToken: 1, leaseUntil: 1 },
    });
  }
  return true;
}
