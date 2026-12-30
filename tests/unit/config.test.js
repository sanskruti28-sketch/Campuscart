import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { configure } from '../../server/src/config.js';

const local = {
  APP_ENV: 'local',
  PAYMENT_MODE: 'TEST',
  APP_ORIGIN: 'http://127.0.0.1:5173',
  MONGODB_URI: 'mongodb://127.0.0.1:27018/',
  MONGODB_DB_NAME: 'campuscart_dev',
  COLLEGE_EMAIL_DOMAINS: 'tcetmumbai.in',
};
const keys = Object.fromEntries(
  ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'AUTH_OUTBOX_ENCRYPTION_KEY'].map((k) => [
    k,
    randomBytes(32).toString('hex'),
  ]),
);
const supabase = {
  SUPABASE_URL: 'https://project.supabase.co/',
  SUPABASE_ANON_KEY: 'publishable-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
};
test('closed local development configuration accepted without provider credentials', () => {
  const config = configure({ ...local, ...keys });
  assert.equal(config.port, 4000);
  assert.equal(config.trustProxyHops, 0);
  assert.equal(config.storage, null);
  assert.deepEqual(config.domains, ['tcetmumbai.in']);
  assert.equal(configure({ ...local, ...keys, TRUST_PROXY_HOPS: '2' }).trustProxyHops, 2);
  assert.throws(() => configure({ ...local, ...keys, TRUST_PROXY_HOPS: '9' }));
});
test('local development accepts an authenticated Atlas dev database but rejects malformed or remote plain URIs', () => {
  const atlas = configure({
    ...local,
    ...keys,
    MONGODB_URI: 'mongodb+srv://devuser:devpass@cluster.example.mongodb.net/',
  });
  assert.equal(atlas.staging, false);
  assert.equal(atlas.bindHost, '127.0.0.1');
  for (const MONGODB_URI of [
    'mongodb+srv://cluster.example.mongodb.net/',
    'mongodb://devuser:devpass@cluster.example.mongodb.net/',
    'mongodb://devuser:devpass@127.0.0.1:27018/',
    'mongodb+srv://<devuser>:<devpass>@cluster.example.mongodb.net/',
    'mongodb+srv://devuser:devpass@cluster.example.mongodb.net/?tls=false',
    'mongodb+srv://devuser:devpass@cluster.example.mongodb.net/otherdb',
  ])
    assert.throws(() => configure({ ...local, ...keys, MONGODB_URI }), undefined, MONGODB_URI);
});
test('configured Supabase storage is normalized to bucket product-images', () => {
  assert.deepEqual(configure({ ...local, ...keys, ...supabase }).storage, {
    url: 'https://project.supabase.co',
    anonKey: 'publishable-anon-key',
    serviceKey: 'service-role-key',
    bucket: 'product-images',
  });
});
test('incomplete or invalid Supabase storage configuration fails closed', () => {
  for (const override of [
    { SUPABASE_URL: '' },
    { SUPABASE_URL: 'ftp://project.supabase.co' },
    { SUPABASE_URL: 'http://project.supabase.co' },
    { SUPABASE_URL: 'https://user:pass@project.supabase.co' },
    { SUPABASE_URL: 'https://project.supabase.co?redirect=1' },
    { SUPABASE_ANON_KEY: 'bad key' },
    { SUPABASE_SERVICE_ROLE_KEY: 'publishable-anon-key' },
    { SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_fixture' },
  ])
    assert.throws(() => configure({ ...local, ...keys, ...supabase, ...override }));
});
for (const [key, value] of Object.entries({
  APP_ENV: 'pilot',
  PAYMENT_MODE: 'LIVE',
  RAZORPAY_TEST_KEY_ID: 'invalid',
  MONGODB_DB_NAME: 'campuscart_pilot',
  APP_ORIGIN: 'http://example.org',
})) {
  test(`unsafe ${key} rejected`, () => assert.throws(() => configure({ ...local, ...keys, [key]: value })));
}
