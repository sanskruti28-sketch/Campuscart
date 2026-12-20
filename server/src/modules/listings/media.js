import sharp from 'sharp';
import { v2 as cloudinary } from 'cloudinary';
import { createHash } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';
import { denied } from '../auth/service.js';
import { Listing } from './models.js';
import { currentListing, editable, revise, missing, conflict } from './service.js';
import { User, self } from '../auth/models.js';
import { Order } from '../orders/models.js';
import { Report } from '../admin/models.js';
import { enqueue } from '../../outbox.js';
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
  },
  { timestamps: true },
);
uploadSchema.index({ actorId: 1, key: 1 }, { unique: true });
export const Upload = mongoose.model('UploadOperation', uploadSchema);
export function cloudAdapter(env) {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_SECRET || !env.CLOUDINARY_API_KEY) return null;
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return {
    async store(publicId, bytes) {
      const options = {
        type: 'authenticated',
        resource_type: 'image',
        public_id: publicId,
        overwrite: false,
        timeout: 15000,
      };
      return new Promise((resolve, reject) =>
        cloudinary.uploader
          .upload_stream(options, (err, result) => (err ? reject(err) : resolve(result)))
          .end(bytes),
      );
    },
    async lookup(publicId) {
      try {
        return await cloudinary.api.resource(publicId, { type: 'authenticated', resource_type: 'image' });
      } catch (err) {
        if (err.http_code === 404) return null;
        throw err;
      }
    },
    async remove(publicId) {
      const r = await cloudinary.uploader.destroy(publicId, {
        type: 'authenticated',
        resource_type: 'image',
        invalidate: true,
      });
      if (!['ok', 'not found'].includes(r.result)) throw Error('Media cleanup pending');
    },
    async read(image, size) {
      const url = cloudinary.url(image.publicId, {
        type: 'authenticated',
        resource_type: 'image',
        version: image.version,
        format: image.format,
        secure: true,
        sign_url: true,
        transformation: [{ width: size === 'thumbnail' ? 320 : 1280, crop: 'limit' }],
      });
      if (new URL(url).hostname !== 'res.cloudinary.com') throw Error('Unexpected upstream host');
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/'))
        throw Error('Media unavailable');
      let length = 0;
      const chunks = [];
      for await (const chunk of response.body) {
        length += chunk.length;
        if (length > 5242880) throw Error('Oversized response');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
  };
}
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
    return await decoder.rotate().webp({ quality: 85 }).toBuffer();
  } catch {
    throw denied(422, 'INVALID_IMAGE', 'Select a valid JPEG, PNG or WebP image up to 4096 pixels per side.');
  }
}
async function attachResult(op, result) {
  if (
    result.public_id !== op.publicId ||
    result.type !== 'authenticated' ||
    result.resource_type !== 'image' ||
    result.format !== 'webp' ||
    !result.asset_id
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
      assetId: result.asset_id,
      version: result.version,
      width: result.width,
      height: result.height,
      format: 'webp',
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
  const bytes = await validateImage(file);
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
          publicId: `campuscart/${new mongoose.Types.ObjectId()}`,
          state: 'PENDING',
        },
      },
      { upsert: true, returnDocument: 'after' },
    ));
  if (op.digest !== digest || op.state === 'ABANDONED') throw conflict();
  const existing = prior && provider.lookup ? await provider.lookup(op.publicId) : null;
  return finish(op, existing ?? (await provider.store(op.publicId, bytes)));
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
