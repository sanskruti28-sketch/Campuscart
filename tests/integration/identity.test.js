import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Outbox } from '../../server/src/database.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { createApp } from '../../server/src/app.js';

test('register, verify, rotate, logout, reset and deny revoked access with real persistence', async (t) => {
  const db = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  t.after(async () => {
    await mongoose.disconnect();
    await db.stop();
  });
  await connect({ uri: db.getUri(), name: 'campuscart_ci_auth' });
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
    request(app).post(`/api/v1/auth/${path}`).set('Origin', config.origin).set('X-CSRF-Protection', '1');
  const email = 'student@tcetmumbai.in',
    password = `A1!${randomBytes(24).toString('hex')}`;
  const registration = {
    name: 'Test Student',
    email,
    password,
    passwordConfirmation: password,
    acceptTerms: true,
  };
  await post('register')
    .send({ ...registration, role: 'admin' })
    .expect(422);
  const outside = await post('register')
    .send({ ...registration, email: 'student@outside.edu' })
    .expect(422);
  assert.equal(outside.body.error.code, 'INVALID_COLLEGE_EMAIL');
  assert.match(outside.body.error.message, /@tcetmumbai\.in/);
  await post('register')
    .send({ ...registration, email: 'user@outside.test' })
    .expect(422);
  const options = await request(app).get('/api/v1/auth/registration-options').expect(200);
  assert.deepEqual(options.body.data.emailDomains, config.domains);
  await post('register').send({...registration, email:`  ${email.toUpperCase()}  `}).expect(202);
  await post('login').send({ email, password }).expect(403);
  async function deliveredToken(purpose) {
    const event = await Outbox.findOne({ 'payload.purpose': purpose }).sort({ _id: -1 });
    let url;
    await identity.deliver(event, async (to, template, data) => {
      assert.equal(to, email);
      assert.equal(template, purpose === 'verify' ? 'EMAIL_VERIFICATION' : 'PASSWORD_RESET');
      url = data.url;
    });
    const token = url.match(/#token=(\S+)/)[1];
    assert.ok(!JSON.stringify(event.toObject()).includes(token));
    return token;
  }
  const token = await deliveredToken('verify');
  await post('verify-email').send({ token, password: 'incorrect' }).expect(422);
  await post('verify-email').send({ token, password }).expect(200);
  await post('verify-email').send({ token, password }).expect(422);
  await post('login').set('Origin', 'http://outside.test').send({ email, password }).expect(403);
  const login = await post('login').send({ email, password }).expect(200);
  assert.equal(login.body.data.user.role, 'student');
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const refreshed = await post('refresh').set('Cookie', cookie).send({}).expect(200);
  await post('refresh').set('Cookie', cookie).send({}).expect(409);
  const me = () =>
    request(app).get('/api/v1/me').set('Authorization', `Bearer ${refreshed.body.data.accessToken}`);
  await me().expect(200);
  await post('logout').set('Cookie', refreshed.headers['set-cookie'][0].split(';')[0]).send({}).expect(200);
  await me().expect(401);
  await post('forgot-password').send({ email }).expect(202);
  const newPassword = `B2#${randomBytes(20).toString('hex')}`;
  await post('reset-password')
    .send({ token: await deliveredToken('reset'), password: newPassword, passwordConfirmation: newPassword })
    .expect(200);
  await post('login').send({ email, password }).expect(401);
  await post('login').send({ email, password: newPassword }).expect(200);
});
