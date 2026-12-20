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
};
test('closed local development configuration accepted without provider credentials', () => {
  const keys = Object.fromEntries(
    ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'AUTH_OUTBOX_ENCRYPTION_KEY', 'CURSOR_SIGNING_KEY'].map(
      (k) => [k, randomBytes(32).toString('hex')],
    ),
  );
  assert.equal(configure({ ...local, ...keys, COLLEGE_EMAIL_DOMAINS: 'campus-cart.test' }).port, 4000);
});
for (const [key, value] of Object.entries({
  APP_ENV: 'pilot',
  PAYMENT_MODE: 'LIVE',
  RAZORPAY_TEST_KEY_ID: 'invalid',
  MONGODB_DB_NAME: 'campuscart_pilot',
  APP_ORIGIN: 'http://example.org',
})) {
  test(`unsafe ${key} rejected`, () => assert.throws(() => configure({ ...local, [key]: value })));
}
