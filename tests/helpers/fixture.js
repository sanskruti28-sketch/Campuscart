import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Category } from '../../server/src/database.js';
import { User } from '../../server/src/modules/auth/models.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { createApp } from '../../server/src/app.js';
import { realtime } from '../../server/src/modules/messaging/routes.js';

export async function boot(t, { name = 'campuscart_ci_extended', users = ['admin', 'seller', 'buyer', 'other'] } = {}) {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name });
  await migrate();
  const config = {
    origin: 'http://127.0.0.1:5173',
    domains: ['tcetmumbai.in'],
    outboxKey: randomBytes(32),
    keys: { access: randomBytes(32), refresh: randomBytes(32) },
    rateLimits: { listingCreatePerHour: 100, uploadPerMin: 100 },
  };
  config.payments = {
    key: 'rzp_test_fixture',
    secret: randomBytes(32).toString('hex'),
    webhook: randomBytes(32).toString('hex'),
    account: 'fixture',
    max: 1000000,
  };
  const identity = identityService(config);
  const blobs = new Map();
  const removed = [];
  const media = {
    blobs,
    removed,
    store: async (publicId, bytes) => {
      blobs.set(publicId, bytes);
      return { path: publicId, id: randomUUID(), format: 'webp', version: '1' };
    },
    lookup: async (publicId) =>
      blobs.has(publicId)
        ? { path: publicId, id: randomUUID(), format: 'webp', version: '1' }
        : null,
    remove: async (publicId) => {
      blobs.delete(publicId);
      removed.push(publicId);
    },
    read: async (image) => blobs.get(image.publicId),
  };
  const providerState = {
    orders: new Map(),
    receipts: new Map(),
    payments: new Map(),
    creates: [],
    failPaymentIds: new Set(),
  };
  let sequence = 0;
  const provider = {
    create: async (receipt, amount) => {
      const row = {
        id: `order_fixture_${++sequence}`,
        receipt,
        amount,
        currency: 'INR',
        status: 'created',
        amount_due: amount,
        amount_paid: 0,
      };
      providerState.creates.push({ receipt, amount });
      providerState.orders.set(row.id, row);
      providerState.receipts.set(receipt, row);
      return { ...row };
    },
    find: async (receipt) =>
      providerState.receipts.has(receipt) ? [{ ...providerState.receipts.get(receipt) }] : [],
    order: async (id) => {
      const row = providerState.orders.get(id);
      if (!row) throw Error('Unknown provider order');
      return { ...row };
    },
    payments: async (id) =>
      [...providerState.payments.values()].filter((p) => p.order_id === id).map((p) => ({ ...p })),
    payment: async (id) => {
      if (providerState.failPaymentIds.has(id)) throw Error('Provider unavailable');
      const row = providerState.payments.get(id);
      if (!row) throw Error('Unknown provider payment');
      return { ...row };
    },
  };
  const app = createApp({ ready: async () => true, identity, config, payments: provider, media });
  const password = randomBytes(24).toString('hex');
  const passwordHash = await bcrypt.hash(password, 10);
  const tokens = {};
  const sessions = {};
  const ids = {};
  const actors = {};
  for (const name of users) {
    const email = `${name}@tcetmumbai.in`;
    const user = await User.create({
      email,
      name,
      passwordHash,
      role: name.startsWith('admin') ? 'admin' : 'student',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    });
    ids[name] = user.id;
    const login = await identity.login({ email, password });
    sessions[name] = login;
    tokens[name] = login.accessToken;
    const agent = request(app);
    actors[name] = (method, path, key = randomUUID()) =>
      agent[method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${tokens[name]}`)
        .set('Idempotency-Key', key);
  }
  const category = await Category.findOne({ enabled: true });
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'green' } })
    .png()
    .toBuffer();
  async function newDraft(title, price = 24000) {
    const draft = await actors.seller('post', '/listings')
      .send({
        categoryId: category.id,
        title,
        description: 'Extended coverage fixture listing',
        priceMinor: price,
        condition: 'GOOD',
      })
      .expect(201);
    const uploaded = await actors.seller('post', `/listings/${draft.body.data.id}/images`)
      .field('expectedVersion', String(draft.body.data.version))
      .attach('image', image, 'item.png')
      .expect(201);
    return { id: draft.body.data.id, uploaded: uploaded.body.data };
  }
  async function newSubmitted(title, price = 24000) {
    const { id, uploaded } = await newDraft(title, price);
    const submitted = await actors.seller('post', `/listings/${id}/submit`)
      .send({ expectedVersion: uploaded.version })
      .expect(200);
    return { id, submitted: submitted.body.data };
  }
  async function newActive(title, price = 24000) {
    const { id, submitted } = await newSubmitted(title, price);
    const approved = await actors.admin('post', `/admin/listings/${id}/approve`)
      .send({ expectedVersion: submitted.version, contentRevision: submitted.contentRevision })
      .expect(200);
    return { id, listing: approved.body.data };
  }
  async function reserve(item, method = 'OFFLINE', actor = actors.buyer) {
    const response = await actor('post', '/orders')
      .send({
        listingId: item.id,
        expectedPriceMinor: item.listing.priceMinor,
        expectedContentRevision: item.listing.contentRevision,
        paymentMethod: method,
      })
      .expect(201);
    return response.body.data;
  }
  return {
    app,
    config,
    identity,
    provider,
    providerState,
    media,
    password,
    passwordHash,
    tokens,
    sessions,
    ids,
    actors,
    category,
    image,
    newDraft,
    newSubmitted,
    newActive,
    reserve,
  };
}

export async function attachRealtime(ctx, t) {
  const server = createServer(ctx.app);
  const gateway = realtime(server, ctx.identity, ctx.config.origin, { revalidateMs: 500 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await gateway.io.close();
    await new Promise((resolve) => server.close(resolve));
  });
  return { server, gateway, url: `http://127.0.0.1:${server.address().port}`, port: server.address().port };
}
