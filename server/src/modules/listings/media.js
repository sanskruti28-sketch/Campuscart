import sharp from 'sharp';
import { createHash } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';
import { denied } from '../auth/service.js';
import { Listing } from './models.js';
import { currentListing, editable, revise, missing, conflict } from './service.js';
import { User, self } from '../auth/models.js';
import { Order } from '../orders/models.js';
import { Report } from '../admin/models.js';
import { enqueue } from '../../lib/outbox.js';
const uploadSchema = new Schema(
  {
    actorId: Schema.Types.ObjectId,
    listingId: Schema.Types.ObjectId,
    key: String,
    digest: String,
    publicId: String,
    state: String,
    target: String,
    expectedVersion: Number,
    width: Number,
    height: Number,
  },
  { timestamps: true, strict: 'throw' },
);
uploadSchema.index({ actorId: 1, key: 1 }, { unique: true });
uploadSchema.index({ state: 1, updatedAt: 1 });
export const Upload = mongoose.model('UploadOperation', uploadSchema);
async function validateImage(file) {
  try {
    const decoder = sharp(file.buffer, { limitInputPixels: 16000000, failOn: 'warning' });
    const meta = await decoder.metadata();
    if (
      !['jpeg', 'png', 'webp'].includes(meta.format) ||
      file.mimetype !== `image/${meta.format}` ||
      meta.width > 4096 ||
      meta.height > 4096 ||
      (meta.pages ?? 1) > 1
    )
      throw Error();
    const { data, info } = await decoder.rotate().webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
    if (!data.length || data.length > 5242880 || info.width > 4096 || info.height > 4096) throw Error();
    return { bytes: data, width: info.width, height: info.height };
  } catch {
    throw denied(422, 'INVALID_IMAGE', 'Select a valid JPEG, PNG or WebP image up to 4096 pixels per side.');
  }
}
async function attachResult(op, result) {
  const width = result?.width ?? op.width,
    height = result?.height ?? op.height;
  if (
    !result ||
    result.path !== op.publicId ||
    result.format !== 'webp' ||
    !result.id ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    width > 4096 ||
    !Number.isSafeInteger(height) ||
    height < 1 ||
    height > 4096
  )
    throw denied(503, 'MEDIA_UNAVAILABLE', 'Upload could not be confirmed.');
  return mongoose.connection.transaction(async (session) => {
    const current = await Upload.findById(op.id).session(session);
    const account = await User.findOneAndUpdate(
      { _id: op.actorId, status: 'ACTIVE' },
      { $inc: { eligibilityVersion: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!account) throw missing();
    const fresh =
      op.target === 'AVATAR'
        ? account
        : await Listing.findOne({ _id: op.listingId, sellerId: op.actorId }).session(session);
    if (!fresh) throw missing();
    if (current.state === 'ATTACHED') return fresh;
    if (current.state !== 'PENDING') throw conflict();
    const metadata = {
      publicId: op.publicId,
      assetId: result.id,
      ...(result.version != null && { version: String(result.version) }),
      width,
      height,
      format: 'webp',
      secureUrl:
        op.target === 'AVATAR'
          ? `/api/v1/media/users/${account.id}/avatar`
          : `/api/v1/media/listings/${fresh.id}/images/${Buffer.from(op.publicId).toString('base64url')}`,
    };
    if (op.target === 'AVATAR') {
      if (account.avatarVersion !== op.expectedVersion) throw conflict();
      if (account.avatar?.publicId) await scheduleCleanup(account.avatar.publicId, session);
      account.avatar = metadata;
      account.avatarVersion++;
      await account.save({ session });
    } else {
      editable(fresh, op.expectedVersion);
      if (fresh.images.length >= 5) throw conflict();
      fresh.images.push(metadata);
      await revise(fresh, session);
    }
    current.state = 'ATTACHED';
    await current.save({ session });
    return fresh;
  });
}
export async function scheduleCleanup(publicId, session) {
  await enqueue(session, `cleanup:${publicId}`, 'CLEAN_MEDIA', { publicId });
}
async function finish(op, result) {
  try {
    return await attachResult(op, result);
  } catch (err) {
    if ([404, 409, 422].includes(err.status))
      await mongoose.connection.transaction(async (session) => {
        if (
          await Upload.findOneAndUpdate({ _id: op.id, state: 'PENDING' }, { state: 'ABANDONED' }, { session })
        )
          await scheduleCleanup(op.publicId, session);
      });
    throw err;
  }
}
export async function attach(actor, id, key, version, file, provider) {
  if (!provider) throw denied(503, 'MEDIA_UNAVAILABLE', 'Private image storage is unavailable.');
  if (!file || !/^[\w-]{8,128}$/.test(key ?? ''))
    throw denied(422, 'INVALID_UPLOAD', 'Select an image and supply a request key.');
  const item = id ? await currentListing(actor, id) : actor;
  if (id && !item.sellerId.equals(actor._id)) throw missing();
  const digest = createHash('sha256')
    .update(`${id ?? 'avatar'}:${id ? version : ''}:`)
    .update(file.buffer)
    .digest('hex');
  const prior = await Upload.findOne({ actorId: actor.id, key });
  if (prior && prior.digest !== digest) throw conflict();
  if (prior?.state === 'ATTACHED') return item;
  if (id) {
    editable(item, version);
    if (item.images.length >= 5) throw denied(422, 'IMAGE_LIMIT', 'A listing can have up to five images.');
  }
  const image = await validateImage(file);
  const op =
    prior ??
    (await Upload.findOneAndUpdate(
      { actorId: actor.id, key },
      {
        $setOnInsert: {
          target: id ? 'LISTING' : 'AVATAR',
          expectedVersion: id ? version : actor.avatarVersion,
          listingId: id,
          digest,
          publicId: `users/${actor.id}/${new mongoose.Types.ObjectId()}`,
          state: 'PENDING',
          width: image.width,
          height: image.height,
        },
      },
      { upsert: true, returnDocument: 'after' },
    ));
  if (op.digest !== digest || op.state === 'ABANDONED') throw conflict();
  const existing = prior && provider.lookup ? await provider.lookup(op.publicId) : null;
  const result = existing ?? (await provider.store(op.publicId, image.bytes));
  return finish(op, { ...result, width: op.width ?? image.width, height: op.height ?? image.height });
}
export async function recoverUpload(provider) {
  const op = await Upload.findOneAndUpdate(
    { state: 'PENDING', updatedAt: { $lt: new Date(Date.now() - 60000) } },
    { updatedAt: new Date() },
    { sort: { updatedAt: 1 }, returnDocument: 'after' },
  );
  if (!op) return;
  const result = await provider.lookup(op.publicId);
  if (result) await finish(op, result);
}
export async function cleanupAsset(provider, event) {
  const { publicId } = event.payload;
  if (
    (await Listing.exists({ 'images.publicId': publicId })) ||
    (await User.exists({ 'avatar.publicId': publicId })) ||
    (await Order.exists({ 'itemSnapshot.image.publicId': publicId })) ||
    (await Report.exists({ evidenceImageIds: publicId })) ||
    (await Upload.exists({ publicId, state: 'PENDING' }))
  )
    return;
  await provider.remove(publicId);
}
export async function clearAvatar(actor) {
  return mongoose.connection.transaction(async (session) => {
    const user = await User.findOne({
      _id: actor.id,
      status: 'ACTIVE',
      authVersion: actor.authVersion,
    }).session(session);
    if (!user) throw missing();
    if (user.avatar?.publicId) {
      await scheduleCleanup(user.avatar.publicId, session);
      user.avatar = undefined;
      user.avatarVersion++;
      await user.save({ session });
    }
    return self(user);
  });
}
