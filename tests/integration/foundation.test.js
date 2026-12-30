import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { connect, migrate, Category, verifyDatabase, Outbox } from '../../server/src/database.js';
import { enqueue, dispatchOne } from '../../server/src/lib/outbox.js';
import { createApp } from '../../server/src/app.js';

test('replica set migrations, rollback, outbox claim and API health', async (t) => {
  const repl = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await repl.stop();
  });
  await connect({ uri: repl.getUri(), name: `campuscart_ci_${Date.now()}` });
  await assert.rejects(verifyDatabase);
  await migrate();
  await migrate();
  await verifyDatabase();
  assert.equal(await Category.countDocuments(), 4);
  await assert.rejects(
    mongoose.connection.transaction(async (session) => {
      await enqueue(session, 'rolled-back', 'NOTICE', {});
      throw Error('rollback');
    }),
  );
  assert.equal(await Outbox.countDocuments(), 0);
  await mongoose.connection.transaction((session) => enqueue(session, 'committed', 'NOTICE', {}));
  let deliveries = 0;
  const handlers = {
    NOTICE: async () => {
      deliveries++;
    },
  };
  await Promise.all([dispatchOne(handlers), dispatchOne(handlers)]);
  assert.equal(deliveries, 1);
  assert.equal((await Outbox.findOne()).state, 'DELIVERED');
  const app = createApp({ ready: async () => mongoose.connection.readyState === 1 });
  await request(app).get('/api/v1/health/live').expect(200);
  await request(app).get('/api/v1/health/ready').expect(200).expect('Cache-Control', 'no-store');
  await mongoose.disconnect();
  await request(app).get('/api/v1/health/ready').expect(503);
});
