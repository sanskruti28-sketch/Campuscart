import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate } from '../../server/src/database.js';
import { User } from '../../server/src/modules/auth/models.js';
import { Listing } from '../../server/src/modules/listings/models.js';
import { attach, recoverUpload, cleanupAsset, Upload } from '../../server/src/modules/listings/media.js';

test('lost upload response recovers once; stale attachment is cleaned without deleting referenced media', async (t) => {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name: 'campuscart_ci_media' });
  await migrate();
  const actor = await User.create({
    email: 'seller@tcetmumbai.in',
    name: 'Seller',
    role: 'student',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    passwordHash: 'unusable-test-fixture',
  });
  const item = await Listing.create({ sellerId: actor.id });
  const file = {
    mimetype: 'image/png',
    buffer: await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
      .png()
      .toBuffer(),
  };
  const stored = new Map();
  let uploads = 0;
  const provider = {
    async store(publicId) {
      uploads++;
      stored.set(publicId, {
        path: publicId,
        id: randomUUID(),
        format: 'webp',
        version: '1',
      });
      throw Error('Response lost');
    },
    lookup: async (publicId) => stored.get(publicId) ?? null,
    remove: async (publicId) => stored.delete(publicId),
  };
  await assert.rejects(
    () =>
      attach(
        actor,
        item.id,
        randomUUID(),
        0,
        { mimetype: 'image/png', buffer: Buffer.from('not an image') },
        provider,
      ),
    { status: 422, code: 'INVALID_IMAGE' },
  );
  assert.equal(uploads, 0);
  async function interrupt(version) {
    const key = randomUUID();
    await assert.rejects(attach(actor, item.id, key, version, file, provider), /Response lost/);
    const op = await Upload.findOne({ key });
    assert.equal(op.state, 'PENDING');
    await Upload.collection.updateOne({ _id: op._id }, { $set: { updatedAt: new Date(0) } });
    return op;
  }
  const first = await interrupt(0);
  await recoverUpload(provider);
  const replay = await attach(actor, item.id, first.key, 0, file, provider);
  assert.equal(replay.version, 1);
  assert.deepEqual(
    replay.images.map((i) => i.publicId),
    [first.publicId],
  );
  assert.equal(
    replay.images[0].secureUrl,
    `/api/v1/media/listings/${item.id}/images/${Buffer.from(first.publicId).toString('base64url')}`,
  );
  assert.equal(uploads, 1);

  const stale = await interrupt(1);
  await Listing.updateOne({ _id: item.id }, { $inc: { version: 1 } });
  await assert.rejects(recoverUpload(provider), { status: 409 });
  assert.equal((await Upload.findById(stale.id)).state, 'ABANDONED');
  for (const op of [first, stale]) await cleanupAsset(provider, { payload: { publicId: op.publicId } });
  assert.deepEqual([...stored.keys()], [first.publicId]);
  assert.equal((await Listing.findById(item.id)).images.length, 1);
});
