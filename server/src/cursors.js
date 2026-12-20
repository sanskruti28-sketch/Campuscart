import { createHmac, timingSafeEqual } from 'node:crypto';
import { denied } from './modules/auth/service.js';

/** An anchor only grants pagination within the same already-authorized query. */
export function anchor(key, scope, position) {
  const bytes = Buffer.from(JSON.stringify(position)).toString('base64url');
  const signature = createHmac('sha256', key)
    .update(JSON.stringify([scope, bytes]))
    .digest('base64url');
  return `${bytes}.${signature}`;
}
export function position(key, scope, encoded) {
  try {
    if (typeof encoded !== 'string' || encoded.length > 1024) throw Error();
    const [bytes, sig, ...extra] = encoded.split('.');
    if (extra.length || !sig || !/^[\w-]+$/.test(bytes)) throw Error();
    const expected = createHmac('sha256', key)
      .update(JSON.stringify([scope, bytes]))
      .digest();
    const received = Buffer.from(sig, 'base64url');
    if (received.length !== expected.length || !timingSafeEqual(expected, received)) throw Error();
    return JSON.parse(Buffer.from(bytes, 'base64url').toString());
  } catch {
    throw denied(400, 'INVALID_CURSOR', 'Refresh the list to continue.');
  }
}
