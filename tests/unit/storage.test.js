import test from 'node:test';
import assert from 'node:assert/strict';
import { storageConfig, supabaseAdapter, STORAGE_BUCKET } from '../../server/src/modules/listings/storage.js';

const env = {
  SUPABASE_URL: 'https://fixture.supabase.co/',
  SUPABASE_ANON_KEY: 'fixture-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
};
const imagePath = `users/${'a'.repeat(24)}/${'b'.repeat(24)}`;
const missingPath = `users/${'c'.repeat(24)}/${'d'.repeat(24)}`;

test('Supabase storage configuration validates URL and separates public and service keys', () => {
  assert.equal(storageConfig({}), null);
  assert.deepEqual(storageConfig(env), {
    url: 'https://fixture.supabase.co',
    anonKey: 'fixture-anon-key',
    serviceKey: 'fixture-service-key',
    bucket: STORAGE_BUCKET,
  });
  assert.equal(STORAGE_BUCKET, 'product-images');
  assert.throws(() => storageConfig({ SUPABASE_URL: env.SUPABASE_URL }));
  assert.throws(() => storageConfig({ ...env, SUPABASE_URL: 'http://fixture.supabase.co' }));
  assert.equal(storageConfig({ ...env, SUPABASE_URL: 'http://127.0.0.1:54321' }).url, 'http://127.0.0.1:54321');
  assert.throws(() => storageConfig({ ...env, SUPABASE_ANON_KEY: env.SUPABASE_SERVICE_ROLE_KEY }));
  assert.throws(() => storageConfig({ ...env, SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_fixture' }));
});

test('Supabase Storage adapter uploads, inspects, downloads and deletes private product images', async () => {
  const calls = [];
  const object = { id: 'object-id', version: '7', path: imagePath };
  const bytes = Buffer.from('webp-fixture');
  const bucket = {
    upload: async (path, body, options) => {
      calls.push(['upload', path, body, options]);
      return { data: { id: 'object-id', path, fullPath: `product-images/${path}` }, error: null };
    },
    info: async (path) => {
      calls.push(['info', path]);
      return path === missingPath ? { data: null, error: { statusCode: 404 } } : { data: object, error: null };
    },
    download: async (path, options, parameters) => {
      calls.push(['download', path, options, Boolean(parameters?.signal)]);
      return {
        data: { size: bytes.length, type: 'image/webp', arrayBuffer: async () => bytes },
        error: null,
      };
    },
    remove: async (paths) => {
      calls.push(['remove', paths]);
      return { data: [], error: null };
    },
  };
  const adapter = supabaseAdapter(storageConfig(env), {
    client: { storage: { from: (name) => (calls.push(['from', name]), bucket) } },
  });
  assert.equal(adapter.bucket, 'product-images');
  assert.deepEqual(await adapter.store(imagePath, bytes), { path: imagePath, id: 'object-id', format: 'webp' });
  assert.deepEqual(await adapter.lookup(missingPath), null);
  assert.deepEqual(await adapter.lookup(imagePath), {
    path: imagePath,
    id: 'object-id',
    version: '7',
    format: 'webp',
  });
  assert.deepEqual(await adapter.read({ publicId: imagePath }), bytes);
  await adapter.remove(imagePath);
  assert.deepEqual(calls, [
    ['from', 'product-images'],
    ['upload', imagePath, bytes, { contentType: 'image/webp', cacheControl: '3600', upsert: false }],
    ['info', missingPath],
    ['info', imagePath],
    ['download', imagePath, {}, true],
    ['remove', [imagePath]],
  ]);
  await assert.rejects(() => adapter.store('../outside', bytes), /Invalid image storage path/);
  await assert.rejects(() => adapter.store(imagePath, Buffer.alloc(0)), /Invalid image data/);
  await assert.rejects(() => adapter.read({ publicId: '../outside' }), /Image unavailable/);
});

test('Supabase Storage adapter treats missing deletions as clean and surfaces provider failures', async () => {
  const bucket = {
    remove: async (paths) =>
      ({
        data: null,
        error: paths[0] === missingPath ? { statusCode: 404 } : { statusCode: 503 },
      }),
    info: async () => ({ data: null, error: { statusCode: 503 } }),
    download: async () => ({ data: null, error: { statusCode: 404 } }),
  };
  const adapter = supabaseAdapter(storageConfig(env), {
    client: { storage: { from: () => bucket } },
  });
  await adapter.remove(missingPath);
  await assert.rejects(() => adapter.remove(imagePath), (err) => err.statusCode === 503);
  await assert.rejects(() => adapter.lookup(imagePath), (err) => err.statusCode === 503);
  await assert.rejects(() => adapter.read({ publicId: imagePath }), /Image unavailable/);
  assert.equal(supabaseAdapter(null), null);
});
