import test from 'node:test';
import assert from 'node:assert/strict';
import { passwordPolicy } from '../../server/src/modules/auth/service.js';

test('new passwords require eight characters, uppercase, a digit and punctuation or a symbol', () => {
  const valid = 'Q7#abcde';
  assert.doesNotThrow(() => passwordPolicy(valid, valid));
  for (const invalid of ['Q7#abcd', 'q7#abcde', 'Qx#abcde', 'Q7xabcde', 'Q7 abcde', 'Q7#' + 'é'.repeat(35)]) {
    assert.throws(() => passwordPolicy(invalid, invalid), { code: 'INVALID_PASSWORD' });
  }
  assert.throws(() => passwordPolicy(valid, valid + 'x'), /do not match/);
});
