import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Outbox } from '../../server/src/database.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { User, Challenge, Session } from '../../server/src/modules/auth/models.js';
import { createApp } from '../../server/src/app.js';

test('email normalization, challenge lifecycle, JWT validation, CSRF/cookie flags and profile strictness', async (t) => {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name: 'campuscart_ci_security' });
  await migrate();
  const config = {
    origin: 'http://127.0.0.1:5173',
    domains: ['tcetmumbai.in'],
    outboxKey: randomBytes(32),
    keys: { access: randomBytes(32), refresh: randomBytes(32) },
  };
  const identity = identityService(config);
  const app = createApp({ ready: async () => true, config, identity });
  const post = (path) =>
    request(app)
      .post(`/api/v1/auth/${path}`)
      .set('Origin', config.origin)
      .set('X-CSRF-Protection', '1');
  async function tokenFor(userId, purpose) {
    const event = await Outbox.findOne({
      type: 'CHALLENGE_EMAIL',
      'payload.userId': String(userId),
      'payload.purpose': purpose,
    }).sort({ _id: -1 });
    let token;
    await identity.deliver(event, async (to, template, data) => {
      token = data.url.match(/#token=(\S+)/)[1];
    });
    return token;
  }

  const password = `A1!${randomBytes(24).toString('hex')}`;
  const base = {
    name: 'Student',
    email: 'student@tcetmumbai.in',
    password,
    passwordConfirmation: password,
    acceptTerms: true,
  };
  for (const deceptive of [
    'student@tcetmumbai.in.evil.com',
    'student@sub.tcetmumbai.in',
    'student@evil-tcetmumbai.in',
  ]) {
    const response = await post('register').send({ ...base, email: deceptive }).expect(422);
    assert.equal(response.body.error.code, 'INVALID_COLLEGE_EMAIL');
  }
  await post('register').send({ ...base, email: 'role@tcetmumbai.in', role: 'admin' }).expect(422);
  await post('register').send({ ...base, email: 'status@tcetmumbai.in', status: 'ACTIVE', emailVerifiedAt: new Date().toISOString() }).expect(422);
  await post('register').send({
    ...base,
    email: 'long@tcetmumbai.in',
    password: `A1!${'a'.repeat(80)}`,
    passwordConfirmation: `A1!${'a'.repeat(80)}`,
  }).expect(422);
  await post('register').send({ ...base, email: 'weak@tcetmumbai.in', password: 'lowercase123', passwordConfirmation: 'lowercase123' }).expect(422);
  await post('register').send({ ...base, email: 'terms@tcetmumbai.in', acceptTerms: false }).expect(422);
  await post('register').send({ ...base, email: '  Student@TCETMUMBAI.IN  ' }).expect(202);
  const firstEvents = await Outbox.countDocuments({ type: 'CHALLENGE_EMAIL' });
  await post('register').send({ ...base, email: 'student@tcetmumbai.in' }).expect(202);
  assert.equal(await User.countDocuments({ email: 'student@tcetmumbai.in' }), 1);
  assert.equal(await Outbox.countDocuments({ type: 'CHALLENGE_EMAIL' }), firstEvents);
  const stored = await User.findOne({ email: 'student@tcetmumbai.in' }).select('+passwordHash');
  assert.equal(stored.status, 'PENDING_VERIFICATION');
  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.notEqual(stored.passwordHash, password);
  await assert.rejects(identity.login({ email: 'student@tcetmumbai.in', password }), (e) => e.status === 403);

  const firstVerify = await tokenFor(stored.id, 'verify');
  await request(app).get('/api/v1/auth/verify-email').expect(404);
  await post('resend-verification').send({ email: 'student@tcetmumbai.in' }).expect(202);
  await post('verify-email').send({ token: firstVerify, password }).expect(422);
  const secondVerify = await tokenFor(stored.id, 'verify');
  await post('reset-password').send({ token: secondVerify, password, passwordConfirmation: password }).expect(422);
  await post('verify-email').send({ token: secondVerify, password }).expect(200);
  await post('verify-email').send({ token: secondVerify, password }).expect(422);

  // Pending account resets password, keeps pending status and requires a fresh verification link.
  const pendingEmail = 'pending@tcetmumbai.in';
  const pendingPassword = `B2#${randomBytes(20).toString('hex')}`;
  await post('register').send({ ...base, email: pendingEmail, password: pendingPassword, passwordConfirmation: pendingPassword }).expect(202);
  const pending = await User.findOne({ email: pendingEmail });
  await post('forgot-password').send({ email: pendingEmail }).expect(202);
  const unknownReset = await post('forgot-password').send({ email: 'nobody@tcetmumbai.in' }).expect(202);
  assert.deepEqual(unknownReset.body.data, { accepted: true });
  const resetToken = await tokenFor(pending.id, 'reset');
  const nextPassword = `C3$${randomBytes(20).toString('hex')}`;
  await post('reset-password')
    .send({ token: resetToken, password: nextPassword, passwordConfirmation: 'C4$different' })
    .expect(422);
  await post('reset-password')
    .send({ token: resetToken, password: nextPassword, passwordConfirmation: nextPassword })
    .expect(200);
  assert.equal((await User.findById(pending.id)).status, 'PENDING_VERIFICATION');
  await post('login').send({ email: pendingEmail, password: nextPassword }).expect(403);
  const pendingVerify = await tokenFor(pending.id, 'verify');
  await post('verify-email').send({ token: pendingVerify, password: pendingPassword }).expect(422);
  await post('verify-email').send({ token: pendingVerify, password: nextPassword }).expect(200);
  const pendingLogin = await post('login').send({ email: pendingEmail, password: nextPassword }).expect(200);
  assert.equal(pendingLogin.body.data.user.status, 'ACTIVE');

  // Expired verification tokens are rejected even before TTL cleanup.
  const expEmail = 'expiring@tcetmumbai.in';
  await post('register')
    .send({ ...base, email: expEmail, password, passwordConfirmation: password })
    .expect(202);
  const expiring = await User.findOne({ email: expEmail });
  const expiredToken = await tokenFor(expiring.id, 'verify');
  await Challenge.updateOne({ userId: expiring.id, purpose: 'verify' }, { expiresAt: new Date(0) });
  await post('verify-email').send({ token: expiredToken, password }).expect(422);

  // Login rejects operator/object payloads and enforces generic credential failures and throttling.
  await post('login').send({ email: { $ne: null }, password }).expect(422);
  await post('login').send({ email: 'student@tcetmumbai.in', password: { $ne: null } }).expect(422);

  // Login cookies, CSRF and no-store headers.
  await post('login').set('X-CSRF-Protection', '').send({ email: 'student@tcetmumbai.in', password }).expect(403);
  const missingCsrf = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', config.origin)
    .send({ email: 'student@tcetmumbai.in', password })
    .expect(403);
  assert.equal(missingCsrf.body.error.code, 'CSRF_REJECTED');
  await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', 'http://outside.test')
    .set('X-CSRF-Protection', '1')
    .send({ email: 'student@tcetmumbai.in', password })
    .expect(403);
  const login = await post('login').send({ email: 'student@tcetmumbai.in', password }).expect(200);
  const setCookie = login.headers['set-cookie'][0];
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.match(setCookie, /Path=\/api\/v1\/auth/);
  assert.ok(!/;\s*Secure/i.test(setCookie));
  assert.equal(login.headers['cache-control'], 'no-store');
  assert.ok(login.headers['x-request-id']);
  assert.equal(login.headers['x-content-type-options'], 'nosniff');
  assert.equal(login.headers['access-control-allow-origin'], undefined);
  const cookie = setCookie.split(';')[0];
  assert.ok(!JSON.stringify(login.body).includes(password));
  assert.ok(!JSON.stringify(login.body).includes('passwordHash'));
  await post('refresh').set('Origin', 'http://outside.test').set('Cookie', cookie).send({}).expect(403);
  await post('refresh').set('Cookie', 'campuscart_local_rt=bad').send({}).expect(401);
  const refreshed = await post('refresh').set('Cookie', cookie).send({}).expect(200);
  const rotatedCookie = refreshed.headers['set-cookie'][0].split(';')[0];
  const newAccess = refreshed.body.data.accessToken;
  await post('refresh').set('Cookie', cookie).send({}).expect(409);
  await post('logout').set('Cookie', rotatedCookie).set('X-CSRF-Protection', '').send({}).expect(403);
  await post('logout').set('Cookie', rotatedCookie).send({}).expect(200);
  await request(app).get('/api/v1/me').set('Authorization', `Bearer ${newAccess}`).expect(401);

  // JWT claim and signature validation.
  const sessionEmail = 'session@tcetmumbai.in';
  await User.create({
    email: sessionEmail,
    name: 'Session Student',
    role: 'student',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    passwordHash: await bcrypt.hash(password, 10),
  });
  const sessionLogin = await post('login').send({ email: sessionEmail, password }).expect(200);
  const valid = sessionLogin.body.data.accessToken;
  const decoded = jwt.decode(valid, { complete: true });
  const claims = decoded.payload;
  const plain = {
    sid: claims.sid,
    ver: claims.ver,
    tokenUse: 'access',
    sub: claims.sub,
    jti: claims.jti,
    iss: claims.iss,
    aud: claims.aud,
    exp: claims.exp,
  };
  const sign = (overrides = {}, secret = config.keys.access, extra = {}) =>
    jwt.sign({ ...plain, ...overrides }, secret, {
      algorithm: 'HS256',
      header: { typ: 'at+jwt' },
      ...extra,
    });
  const me = (token) => request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
  await me(valid).expect(200);
  const badTokens = [
    valid.slice(0, -1) + (valid.endsWith('a') ? 'b' : 'a'),
    sign({}, randomBytes(32)),
    sign({ iss: 'http://outside.test' }),
    sign({ aud: 'campus-cart-refresh' }),
    sign({ tokenUse: 'refresh' }),
    sign({ exp: Math.floor(Date.now() / 1000) - 10 }),
    sign({ ver: claims.ver + 1 }),
    sign({ sid: randomBytes(16).toString('hex') }),
    (() => {
      const clone = { ...plain };
      delete clone.jti;
      return jwt.sign(clone, config.keys.access, { algorithm: 'HS256', header: { typ: 'at+jwt' } });
    })(),
    (() => {
      const clone = { ...plain };
      delete clone.sid;
      return jwt.sign(clone, config.keys.access, { algorithm: 'HS256', header: { typ: 'at+jwt' } });
    })(),
    jwt.sign(plain, config.keys.access, { algorithm: 'HS256', header: { typ: 'JWT' } }),
    (() => {
      const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      return `${b64({ alg: 'none', typ: 'at+jwt' })}.${b64(plain)}.`;
    })(),
  ];
  for (const token of badTokens) await me(token).expect(401);
  const refreshCookieValue = sessionLogin.headers['set-cookie'][0].split('=')[1].split(';')[0];
  await me(refreshCookieValue).expect(401);

  // Profile updates reject extra privilege fields; password change revokes every session.
  const patchMe = (body) =>
    request(app)
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${valid}`)
      .send(body);
  for (const hostile of [
    { role: 'admin' },
    { status: 'ACTIVE' },
    { emailVerifiedAt: new Date().toISOString() },
    { eligibilityVersion: 99 },
    { profile: { year: 99 } },
    { contact: { whatsappEnabled: true } },
    { name: { $ne: 'x' } },
    { $set: { role: 'admin' } },
  ]) {
    await patchMe(hostile).expect(422);
  }
  const patched = await patchMe({
    name: 'Updated Student',
    profile: { department: 'IT', year: 3, bio: 'Hello' },
    contact: { emailContactEnabled: true },
  }).expect(200);
  assert.equal(patched.body.data.name, 'Updated Student');
  assert.equal(patched.body.data.profile.department, 'IT');
  assert.equal(patched.body.data.role, 'student');
  assert.equal(patched.body.data.email, sessionEmail);
  assert.equal(patched.body.data.passwordHash, undefined);
  assert.equal(patched.body.data.authVersion, undefined);
  const finalPassword = `D4%${randomBytes(20).toString('hex')}`;
  await request(app)
    .post('/api/v1/me/change-password')
    .set('Authorization', `Bearer ${valid}`)
    .send({ currentPassword: 'wrong', password: finalPassword, passwordConfirmation: finalPassword })
    .expect(403);
  await request(app)
    .post('/api/v1/me/change-password')
    .set('Authorization', `Bearer ${valid}`)
    .send({ currentPassword: password, password: finalPassword, passwordConfirmation: finalPassword })
    .expect(200);
  await me(valid).expect(401);
  await post('refresh').set('Cookie', sessionLogin.headers['set-cookie'][0].split(';')[0]).send({}).expect(401);
  await post('login').send({ email: sessionEmail, password }).expect(401);
  await post('login').send({ email: sessionEmail, password: finalPassword }).expect(200);
  const wrongLogin = await post('login').send({ email: sessionEmail, password: 'WrongPassword1!' }).expect(401);
  const unknownLogin = await post('login').send({ email: 'unknown@tcetmumbai.in', password: 'WrongPassword1!' }).expect(401);
  assert.deepEqual(wrongLogin.body.error, unknownLogin.body.error);
  await post('login').send({ email: sessionEmail, password: 'WrongPassword1!' }).expect(401);
  const throttled = await post('login').send({ email: sessionEmail, password: finalPassword }).expect(429);
  assert.equal(throttled.body.error.code, 'RATE_LIMITED');

  // A stale refresh replay outside the bounded race window revokes the session; a forged token does not.
  const staleEmail = 'stale-refresh@tcetmumbai.in';
  const staleUser = await User.create({
    email: staleEmail,
    name: 'Stale Refresh Student',
    role: 'student',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    passwordHash: await bcrypt.hash(password, 10),
  });
  const staleLogin = await post('login').send({ email: staleEmail, password }).expect(200);
  const staleOriginalCookie = staleLogin.headers['set-cookie'][0].split(';')[0];
  const staleRotated = await post('refresh').set('Cookie', staleOriginalCookie).send({}).expect(200);
  const staleRotatedCookie = staleRotated.headers['set-cookie'][0].split(';')[0];
  await Session.updateMany(
    { userId: staleUser.id, revokedAt: null },
    { $set: { refreshRotatedAt: new Date(Date.now() - 10_000) } },
  );
  await post('refresh').set('Cookie', staleOriginalCookie).send({}).expect(401);
  await post('refresh').set('Cookie', staleRotatedCookie).send({}).expect(401);

  // Resetting a password revokes an already issued access credential.
  const resetEmail = 'reset-revoke@tcetmumbai.in';
  const resetUser = await User.create({
    email: resetEmail,
    name: 'Reset Revoke Student',
    role: 'student',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    passwordHash: await bcrypt.hash(password, 10),
  });
  const resetLogin = await post('login').send({ email: resetEmail, password }).expect(200);
  const resetAccess = resetLogin.body.data.accessToken;
  await post('forgot-password').send({ email: resetEmail }).expect(202);
  const resetRevokeToken = await tokenFor(resetUser.id, 'reset');
  const resetRevokePassword = `E5^${randomBytes(20).toString('hex')}`;
  await post('reset-password')
    .send({
      token: resetRevokeToken,
      password: resetRevokePassword,
      passwordConfirmation: resetRevokePassword,
    })
    .expect(200);
  await request(app).get('/api/v1/me').set('Authorization', `Bearer ${resetAccess}`).expect(401);

  const logged = await Outbox.find({ type: 'CHALLENGE_EMAIL' }).limit(50);
  for (const event of logged) {
    const text = JSON.stringify(event.toObject());
    assert.ok(!text.includes(firstVerify));
    assert.ok(!text.includes(resetToken));
    assert.ok(!text.includes('passwordHash'));
  }
});
