import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { boot } from '../helpers/fixture.js';
import { Outbox } from '../../server/src/database.js';
import { User } from '../../server/src/modules/auth/models.js';
import { Listing } from '../../server/src/modules/listings/models.js';
import { cleanupAsset } from '../../server/src/modules/listings/media.js';

const png = (color = 'green', width = 12, height = 12) =>
  sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();

test('media validation, reorder/removal, avatar replacement and retained order snapshots', async (t) => {
  const ctx = await boot(t, { name: 'campuscart_ci_media_contracts' });
  const { app, media } = ctx;
  const { seller, buyer, other, admin } = ctx.actors;
  const draft = await seller('post', '/listings')
    .send({
      categoryId: ctx.category.id,
      title: 'Media contract draft',
      description: 'Image lifecycle fixture',
      priceMinor: 6000,
      condition: 'GOOD',
    })
    .expect(201);
  const draftId = draft.body.data.id;
  const firstKey = randomUUID();
  let version = draft.body.data.version;

  // Reject forged, unsupported, mismatched and oversized image uploads before storage.
  for (const [buffer, , name] of [
    [Buffer.from('not an image'), 'image/png', 'fake.png'],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml', 'icon.svg'],
    [await png('red'), 'image/jpeg', 'wrong.jpg'],
  ]) {
    const response = await seller('post', `/listings/${draftId}/images`, randomUUID())
      .field('expectedVersion', String(version))
      .attach('image', buffer, name)
      .expect(422);
    assert.equal(response.body.error.code, 'INVALID_IMAGE');
  }
  const wide = await png('blue', 4097, 4);
  await seller('post', `/listings/${draftId}/images`, randomUUID())
    .field('expectedVersion', String(version))
    .attach('image', wide, 'wide.png')
    .expect(422);
  const huge = await sharp({
    create: { width: 4001, height: 4001, channels: 3, background: 'black' },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
  await seller('post', `/listings/${draftId}/images`, randomUUID())
    .field('expectedVersion', String(version))
    .attach('image', huge, 'huge.png')
    .expect(422);
  assert.equal(media.blobs.size, 0);

  // Unauthorized/unknown upload and arbitrary media references are denied.
  await request(app)
    .post(`/api/v1/listings/${draftId}/images`)
    .set('Idempotency-Key', randomUUID())
    .field('expectedVersion', String(version))
    .attach('image', await png(), 'unauth.png')
    .expect(401);
  await buyer('post', `/listings/${draftId}/images`, randomUUID())
    .field('expectedVersion', String(version))
    .attach('image', await png(), 'other.png')
    .expect(404);
  await request(app)
    .post(`/api/v1/listings/${draftId}/images`)
    .set('Authorization', `Bearer ${ctx.tokens.seller}`)
    .field('expectedVersion', String(version))
    .attach('image', await png(), 'missing-key.png')
    .expect(422);
  await seller('get', `/media/listings/${draftId}/images/${Buffer.from('attacker/path').toString('base64url')}`)
    .expect(404);
  await seller('get', `/media/listings/${draftId}/images/not-valid`).expect(404);

  // Valid PNG and WebP uploads are both normalized to WebP; one request key attaches once.
  const first = await seller('post', `/listings/${draftId}/images`, firstKey)
    .field('expectedVersion', String(version))
    .attach('image', await png('green'), 'first.png')
    .expect(201);
  assert.equal(first.body.data.images.length, 1);
  assert.equal(first.body.data.images[0].width, 12);
  assert.equal(first.body.data.images[0].height, 12);
  const storedFirst = await Listing.findById(draftId).select('images');
  assert.equal(storedFirst.images[0].format, 'webp');
  assert.equal(storedFirst.images[0].secureUrl, first.body.data.images[0].secureUrl);
  assert.ok(media.blobs.has(storedFirst.images[0].publicId));
  const firstReplay = await seller('post', `/listings/${draftId}/images`, firstKey)
    .field('expectedVersion', String(version))
    .attach('image', await png('green'), 'first.png')
    .expect(201);
  assert.equal(firstReplay.body.data.images.length, 1);
  assert.equal(media.blobs.size, 1);
  version = first.body.data.version;
  const secondBuffer = await sharp({
    create: { width: 16, height: 10, channels: 3, background: 'purple' },
  })
    .webp()
    .toBuffer();
  const second = await seller('post', `/listings/${draftId}/images`, randomUUID())
    .field('expectedVersion', String(version))
    .attach('image', secondBuffer, 'second.webp')
    .expect(201);
  assert.equal(second.body.data.images.length, 2);
  version = second.body.data.version;
  const [firstImage, secondImage] = second.body.data.images;
  const firstRef = Buffer.from(firstImage.publicId).toString('base64url');

  // Reorder must include each current image exactly once and guarded stale versions conflict.
  await seller('put', `/listings/${draftId}/image-order`)
    .send({ expectedVersion: version, imagePublicIds: [secondImage.publicId] })
    .expect(422);
  await seller('put', `/listings/${draftId}/image-order`)
    .send({
      expectedVersion: version,
      imagePublicIds: [secondImage.publicId, secondImage.publicId],
    })
    .expect(422);
  await seller('put', `/listings/${draftId}/image-order`)
    .send({ expectedVersion: version + 1, imagePublicIds: [secondImage.publicId, firstImage.publicId] })
    .expect(409);
  const reordered = await seller('put', `/listings/${draftId}/image-order`, randomUUID())
    .send({ expectedVersion: version, imagePublicIds: [secondImage.publicId, firstImage.publicId] })
    .expect(200);
  assert.deepEqual(
    reordered.body.data.images.map((image) => image.publicId),
    [secondImage.publicId, firstImage.publicId],
  );
  version = reordered.body.data.version;

  // Removing an image is guarded, hides the media reference and queues safe cleanup.
  await seller('delete', `/listings/${draftId}/images/${firstRef}?expectedVersion=${version + 1}`)
    .expect(409);
  const removed = await seller('delete', `/listings/${draftId}/images/${firstRef}?expectedVersion=${version}`)
    .expect(200);
  assert.equal(removed.body.data.images.length, 1);
  assert.equal(removed.body.data.images[0].publicId, secondImage.publicId);
  await seller('get', `/media/listings/${draftId}/images/${firstRef}`).expect(404);
  assert.ok(
    await Outbox.exists({
      type: 'CLEAN_MEDIA',
      'payload.publicId': firstImage.publicId,
    }),
  );

  // Submit, approve and publish the listing; buyer can read the protected image but guest cannot.
  const finalVersion = removed.body.data.version;
  const submitted = await seller('post', `/listings/${draftId}/submit`)
    .send({ expectedVersion: finalVersion })
    .expect(200);
  await admin('post', `/admin/listings/${draftId}/approve`)
    .send({
      expectedVersion: submitted.body.data.version,
      contentRevision: submitted.body.data.contentRevision,
    })
    .expect(200);
  const privateRead = await buyer('get', `/media/listings/${draftId}/images/${Buffer.from(secondImage.publicId).toString('base64url')}`)
    .expect(200);
  assert.match(privateRead.headers['content-type'], /^image\/webp/);
  await request(app)
    .get(`/api/v1/media/listings/${draftId}/images/${Buffer.from(secondImage.publicId).toString('base64url')}`)
    .expect(401);
  await request(app).get(`/api/v1/media/catalog/${draftId}/images/0`).expect(200);
  await request(app).get(`/api/v1/media/catalog/${draftId}/images/5`).expect(404);

  // Avatar upload, replacement and clearing queue cleanup only after replacement/removal.
  const avatarKey = randomUUID();
  const avatar = await seller('put', '/me/avatar', avatarKey)
    .attach('image', await png('orange', 20, 20), 'avatar.png')
    .expect(200);
  const avatarUrl = avatar.body.data.profile.avatarUrl;
  assert.equal(avatarUrl, `/api/v1/media/users/${ctx.ids.seller}/avatar`);
  await request(app).get(avatarUrl).expect(401);
  const avatarRead = await buyer('get', avatarUrl.replace('/api/v1', '')).expect(200);
  assert.match(avatarRead.headers['content-type'], /^image\/webp/);
  const oldAvatar = await User.findById(ctx.ids.seller).select('avatar');
  const oldAvatarPublicId = oldAvatar.avatar.publicId;
  await seller('put', '/me/avatar', randomUUID())
    .attach('image', await png('yellow', 24, 24), 'avatar2.png')
    .expect(200);
  const replacedAvatar = await User.findById(ctx.ids.seller).select('avatar');
  assert.notEqual(replacedAvatar.avatar.publicId, oldAvatarPublicId);
  assert.ok(
    await Outbox.exists({ type: 'CLEAN_MEDIA', 'payload.publicId': oldAvatarPublicId }),
  );
  await cleanupAsset(media, { payload: { publicId: oldAvatarPublicId } });
  assert.ok(!media.blobs.has(oldAvatarPublicId));
  assert.ok(media.removed.includes(oldAvatarPublicId));
  const cleared = await seller('delete', '/me/avatar').expect(200);
  assert.equal(cleared.body.data.profile.avatarUrl, undefined);
  await buyer('get', avatarUrl.replace('/api/v1', '')).expect(404);
  const finalAvatar = await User.findById(ctx.ids.seller).select('avatar');
  assert.equal(finalAvatar.avatar?.publicId, undefined);
  assert.ok(
    await Outbox.exists({
      type: 'CLEAN_MEDIA',
      'payload.publicId': replacedAvatar.avatar.publicId,
    }),
  );

  // Order snapshots remain readable to participants/admin and cleanup refuses to delete referenced media.
  const orderItem = await ctx.newActive('Snapshot retention item', 9500);
  const order = await ctx.reserve(orderItem, 'OFFLINE', buyer);
  const snapshotPublicId = orderItem.listing.images[0].publicId;
  const orderMedia = await buyer('get', `/media/orders/${order.id}/image`).expect(200);
  assert.match(orderMedia.headers['content-type'], /^image\/webp/);
  await seller('get', `/media/orders/${order.id}/image`).expect(200);
  await admin('get', `/media/orders/${order.id}/image`).expect(200);
  await other('get', `/media/orders/${order.id}/image`).expect(404);
  await request(app).get(`/api/v1/media/orders/${order.id}/image`).expect(401);
  await cleanupAsset(media, { payload: { publicId: snapshotPublicId } });
  assert.ok(media.blobs.has(snapshotPublicId));
  assert.ok(!media.removed.includes(snapshotPublicId));
});
