import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { paymentConfig, validSignature } from '../../server/src/modules/payments/provider.js';
import { anchor, position } from '../../server/src/cursors.js';
const key = randomBytes(32);
test('signed raw bytes are accepted only for the intended secret and unmodified message', () => {
  const bytes = Buffer.from('{"amount":123}\n'),
    signature = createHmac('sha256', key).update(bytes).digest('hex');
  assert.ok(validSignature(key, bytes, signature));
  for (const invalid of [null, undefined, '0', 'z'.repeat(64), signature.slice(2)])
    assert.equal(validSignature(key, bytes, invalid), false);
  assert.equal(validSignature(key, bytes.subarray(0, -1), signature), false);
  assert.equal(validSignature(randomBytes(32), bytes, signature), false);
});
test('incomplete, mixed-secret, non-test and unbounded payment configurations fail closed', () => {
  const base = {
    RAZORPAY_TEST_KEY_ID: 'rzp_test_fixture',
    RAZORPAY_TEST_KEY_SECRET: 'fixture-key',
    RAZORPAY_TEST_WEBHOOK_SECRET: 'fixture-hook',
    RAZORPAY_TEST_ACCOUNT_ID: 'fixture-account',
    ONLINE_TEST_MAX_AMOUNT_MINOR: 10000,
    PAYMENT_MODE: 'TEST',
  };
  assert.equal(paymentConfig(base).max, 10000);
  for (const override of [
    { RAZORPAY_TEST_KEY_ID: 'other' },
    { PAYMENT_MODE: 'LIVE' },
    { RAZORPAY_TEST_WEBHOOK_SECRET: 'fixture-key' },
    { RAZORPAY_TEST_ACCOUNT_ID: '' },
    { ONLINE_TEST_MAX_AMOUNT_MINOR: 99 },
  ])
    assert.throws(() => paymentConfig({ ...base, ...override }));
  assert.equal(paymentConfig({}), null);
});
test('chat cursors are scoped to the authorized actor, conversation and direction', () => {
  const scope = ['user-a', 'conversation-a', 'forward'],
    encoded = anchor(key, scope, 12);
  assert.equal(position(key, scope, encoded), 12);
  for (const other of [
    ['user-b', ...scope.slice(1)],
    ['user-a', 'other', 'forward'],
    ['user-a', 'conversation-a', 'older'],
  ])
    assert.throws(() => position(key, other, encoded));
  assert.throws(() => position(key, scope, encoded + 'x'));
});
