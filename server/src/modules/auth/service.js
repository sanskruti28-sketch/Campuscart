import { randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User, Challenge, Session, self } from './models.js';
import { enqueue } from '../../lib/outbox.js';
import { logEvent } from '../../lib/logger.js';
import { emitUserRevoked, emitSessionRevoked } from '../../lib/sessionEvents.js';
import { Audit } from '../listings/models.js';

export function denied(status, code, message) {
  return Object.assign(new Error(message), { status, code, publicError: true });
}
const invalid = () => denied(422, 'INVALID_CHALLENGE', 'This link or password is invalid or expired.');
const unauthorized = () => denied(401, 'AUTH_REQUIRED', 'Sign in to continue.');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const transact = (fn) => mongoose.connection.transaction(fn);
const dummyHash = await bcrypt.hash(randomUUID(), 12);
export function passwordPolicy(value, confirmation) {
  if (value !== confirmation)
    throw denied(422, 'INVALID_PASSWORD', 'The passwords do not match.');
  if (
    [...value].length < 8 ||
    !/\p{Lu}/u.test(value) ||
    !/\p{Nd}/u.test(value) ||
    !/[\p{P}\p{S}]/u.test(value) ||
    Buffer.byteLength(value) > 72 ||
    value.includes('\0') ||
    /^(.)\1+$/u.test(value) ||
    ['passwordpassword', '123456789012345', 'correct horse battery staple'].includes(value.toLowerCase())
  ) {
    throw denied(
      422,
      'INVALID_PASSWORD',
      'Use at least 8 characters, including an uppercase letter, a number, and a special character (such as ! or #). Maximum: 72 UTF-8 bytes.',
    );
  }
}
export function identityService(config) {
  const eligible = (u) =>
    u?.status === 'ACTIVE' &&
    (u.role === 'admin' || (u.emailVerifiedAt && config.domains.includes(u.email.split('@')[1])));
  const current = (user, session) =>
    eligible(user) &&
    session &&
    +session.expiresAt > Date.now() &&
    !session.revokedAt &&
    session.authVersion === user.authVersion;
  async function issueChallenge(user, purpose, session) {
    const token = randomBytes(32).toString('base64url');
    const tokenDigest = hash(token);
    await Challenge.updateOne(
      { userId: user._id, purpose },
      {
        tokenDigest,
        expiresAt: new Date(Date.now() + (purpose === 'verify' ? 1800 : 900) * 1000),
        attemptCount: 0,
        $unset: { consumedAt: 1 },
      },
      { upsert: true, session },
    );
    const eventKey = randomUUID();
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', config.outboxKey, nonce);
    cipher.setAAD(Buffer.from(eventKey));
    const ciphertext = Buffer.concat([cipher.update(token), cipher.final()]).toString('base64');
    await enqueue(session, eventKey, 'CHALLENGE_EMAIL', {
      userId: user.id,
      purpose,
      tokenDigest,
      nonce: nonce.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext,
    });
  }
  async function deliver(event, send) {
    const p = event.payload;
    const active = await Challenge.exists({
      userId: p.userId,
      purpose: p.purpose,
      tokenDigest: p.tokenDigest,
      consumedAt: null,
      expiresAt: { $gt: new Date() },
    });
    if (!active) return;
    const user = await User.findOne({ _id: p.userId, status: { $in: ['PENDING_VERIFICATION', 'ACTIVE'] } });
    if (!user) return;
    const cipher = createDecipheriv('aes-256-gcm', config.outboxKey, Buffer.from(p.nonce, 'base64'));
    cipher.setAAD(Buffer.from(event.eventKey));
    cipher.setAuthTag(Buffer.from(p.tag, 'base64'));
    const token = Buffer.concat([
      cipher.update(Buffer.from(p.ciphertext, 'base64')),
      cipher.final(),
    ]).toString();
    const path = p.purpose === 'verify' ? 'verify-email' : 'reset-password';
    await send(
      user.email,
      p.purpose === 'verify' ? 'EMAIL_VERIFICATION' : 'PASSWORD_RESET',
      {
        name: user.name,
        url: `${config.origin}/${path}#token=${token}`,
        expiresMinutes: p.purpose === 'verify' ? 30 : 15,
      },
    );
  }
  async function register(input) {
    if (!config.domains.includes(input.email.split('@')[1]))
      throw denied(422, 'INVALID_COLLEGE_EMAIL', `Use a college email ending in ${config.domains.map(d => `@${d}`).join(' or ')}.`);
    passwordPolicy(input.password, input.passwordConfirmation);
    const passwordHash = await bcrypt.hash(input.password, 12);
    try {
      await transact(async (session) => {
        if (await User.exists({ email: input.email }).session(session)) return;
        const [user] = await User.create(
          [
            {
              name: input.name,
              email: input.email,
              role: 'student',
              status: 'PENDING_VERIFICATION',
              passwordHash,
              termsVersion: 'closed-test-v1',
              termsAcceptedAt: new Date(),
            },
          ],
          { session },
        );
        await issueChallenge(user, 'verify', session);
      });
    } catch (err) {
      if (!(err.code === 11000 && err.keyPattern?.email)) throw err;
    }
  }
  async function sendChallenge(email, purpose) {
    await transact(async (session) => {
      const user = await User.findOne({
        email,
        status: purpose === 'verify' ? 'PENDING_VERIFICATION' : { $in: ['ACTIVE', 'PENDING_VERIFICATION'] },
      }).session(session);
      if (user) await issueChallenge(user, purpose, session);
    });
  }
  async function consume(input, purpose) {
    const filter = {
      purpose,
      tokenDigest: hash(input.token),
      consumedAt: null,
      expiresAt: { $gt: new Date() },
      attemptCount: { $lt: 10 },
    };
    const challenge = await Challenge.findOneAndUpdate(
      filter,
      { $inc: { attemptCount: 1 } },
      { returnDocument: 'after' },
    );
    if (!challenge) throw invalid();
    const user = await User.findById(challenge.userId).select('+passwordHash');
    if (!user || (purpose === 'verify' && !(await bcrypt.compare(input.password, user.passwordHash))))
      throw invalid();
    if (purpose === 'reset') passwordPolicy(input.password, input.passwordConfirmation);
    const passwordHash = purpose === 'reset' ? await bcrypt.hash(input.password, 12) : null;
    await transact(async (session) => {
      if (
        !(await Challenge.findOneAndUpdate(
          { ...filter, attemptCount: { $lte: 10 }, expiresAt: { $gt: new Date() } },
          { consumedAt: new Date() },
          { session },
        ))
      )
        throw invalid();
      const guard = {
        _id: user._id,
        authVersion: user.authVersion,
        status: purpose === 'verify' ? 'PENDING_VERIFICATION' : { $in: ['PENDING_VERIFICATION', 'ACTIVE'] },
      };
      if (purpose === 'verify' && !config.domains.includes(user.email.split('@')[1])) throw invalid();
      const change =
        purpose === 'verify'
          ? { status: 'ACTIVE', emailVerifiedAt: new Date() }
          : { passwordHash, $inc: { authVersion: 1 } };
      if (!(await User.findOneAndUpdate(guard, change, { session }))) throw invalid();
      if (purpose === 'reset') {
        await Session.updateMany(
          { userId: user.id, revokedAt: null },
          { revokedAt: new Date() },
          { session },
        );
        await Challenge.deleteMany({ userId: user.id }, { session });
        if (user.status === 'PENDING_VERIFICATION') await issueChallenge(user, 'verify', session);
        await enqueue(session, randomUUID(), 'PASSWORD_CHANGED', { userId: user.id });
      }
    });
    if (purpose === 'reset') emitUserRevoked(user.id);
  }
  function token(user, sid, use, exp) {
    return jwt.sign({ sid, ver: user.authVersion, tokenUse: use, exp }, config.keys[use], {
      algorithm: 'HS256',
      header: { typ: use === 'access' ? 'at+jwt' : 'rt+jwt' },
      subject: user.id,
      jwtid: randomUUID(),
      issuer: config.origin,
      audience: `campus-cart-${use === 'access' ? 'api' : 'refresh'}`,
    });
  }
  function verify(raw, use) {
    try {
      const { payload, header } = jwt.verify(raw, config.keys[use], {
        complete: true,
        algorithms: ['HS256'],
        issuer: config.origin,
        audience: `campus-cart-${use === 'access' ? 'api' : 'refresh'}`,
      });
      if (
        header.typ !== (use === 'access' ? 'at+jwt' : 'rt+jwt') ||
        payload.tokenUse !== use ||
        !mongoose.isObjectIdOrHexString(payload.sub) ||
        typeof payload.sid !== 'string' ||
        !Number.isInteger(payload.ver) ||
        !Number.isInteger(payload.exp) ||
        !payload.jti
      )
        throw unauthorized();
      return payload;
    } catch {
      throw unauthorized();
    }
  }
  function pair(user, sid, expiresAt) {
    const end = Math.floor(+expiresAt / 1000);
    const now = Math.floor(Date.now() / 1000);
    const expiresIn = Math.min(end - now, user.role === 'admin' ? 300 : 600);
    return {
      user: self(user),
      accessToken: token(user, sid, 'access', now + expiresIn),
      expiresIn,
      refreshToken: token(user, sid, 'refresh', end),
      expiresAt,
    };
  }
  async function login({ email, password }) {
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!(await bcrypt.compare(password, user?.passwordHash ?? dummyHash)) || !user) {
      logEvent('warn', 'auth.login_failed', { reason: 'invalid_credentials' });
      throw denied(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    if (!eligible(user))
      throw denied(
        403,
        user.status === 'PENDING_VERIFICATION' ? 'EMAIL_VERIFICATION_REQUIRED' : 'ACCOUNT_RESTRICTED',
        'Verify your email or contact support for account access.',
      );
    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + (user.role === 'admin' ? 28800 : 604800) * 1000);
    const result = pair(user, sessionId, expiresAt);
    await transact(async (session) => {
      if (
        !(await User.findOneAndUpdate(
          { _id: user.id, status: 'ACTIVE', authVersion: user.authVersion },
          { lastLoginAt: new Date() },
          { session },
        ))
      )
        throw unauthorized();
      await Session.create(
        [
          {
            userId: user.id,
            sessionId,
            expiresAt,
            authVersion: user.authVersion,
            refreshTokenDigest: hash(result.refreshToken),
          },
        ],
        { session },
      );
    });
    return result;
  }
  async function authenticate(raw, use = 'access') {
    const claims = verify(raw, use);
    const [user, session] = await Promise.all([
      User.findById(claims.sub),
      Session.findOne({ sessionId: claims.sid, userId: claims.sub }),
    ]);
    if (!current(user, session) || claims.ver !== user.authVersion) throw unauthorized();
    return { user, session };
  }
  async function refresh(raw) {
    const { user, session } = await authenticate(raw, 'refresh');
    const digest = hash(raw);
    const next = pair(user, session.sessionId, session.expiresAt);
    const guard = {
      _id: session.id,
      refreshTokenDigest: digest,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    };
    const won = await transact(async (dbSession) => {
      if (
        !(await User.exists({ _id: user._id, status: 'ACTIVE', authVersion: user.authVersion }).session(
          dbSession,
        ))
      )
        throw unauthorized();
      return Session.findOneAndUpdate(
        guard,
        {
          previousRefreshTokenDigest: digest,
          refreshTokenDigest: hash(next.refreshToken),
          refreshRotatedAt: new Date(),
        },
        { session: dbSession },
      );
    });
    if (won) return next;
    const latest = await Session.findById(session.id);
    if (!latest || latest.revokedAt) throw unauthorized();
    if (latest.previousRefreshTokenDigest === digest && Date.now() - latest.refreshRotatedAt.getTime() < 5000)
      throw denied(409, 'REFRESH_CONFLICT', 'Refresh in progress. Retry shortly.');
    await Session.updateOne({ _id: session.id }, { revokedAt: new Date() });
    await Audit.create({
      actorId: user._id,
      action: 'REFRESH_REPLAY_REVOKED',
      targetType: 'SESSION',
      targetId: session._id,
      reason: 'Stale rotated refresh token presented outside race window.',
    });
    emitSessionRevoked(session.sessionId);
    logEvent('warn', 'auth.refresh_replay_revoked', { userId: user.id, sessionId: session.sessionId });
    throw unauthorized();
  }
  async function logout(raw) {
    let claims;
    try {
      claims = verify(raw, 'refresh');
    } catch {
      return;
    }
    await Session.updateOne(
      { userId: claims.sub, sessionId: claims.sid, revokedAt: null },
      { revokedAt: new Date() },
    );
    emitSessionRevoked(claims.sid);
  }
  async function changePassword(user, input) {
    const stored = await User.findById(user.id).select('+passwordHash');
    if (!stored || !(await bcrypt.compare(input.currentPassword, stored.passwordHash)))
      throw denied(403, 'INVALID_CREDENTIALS', 'Current password does not match.');
    passwordPolicy(input.password, input.passwordConfirmation);
    const passwordHash = await bcrypt.hash(input.password, 12);
    await transact(async (session) => {
      if (
        !(await User.findOneAndUpdate(
          {
            _id: user.id,
            status: 'ACTIVE',
            authVersion: user.authVersion,
            passwordHash: stored.passwordHash,
          },
          { passwordHash, $inc: { authVersion: 1 } },
          { session },
        ))
      )
        throw unauthorized();
      await Session.updateMany({ userId: user.id, revokedAt: null }, { revokedAt: new Date() }, { session });
      await Challenge.deleteMany({ userId: user.id }, { session });
      await enqueue(session, randomUUID(), 'PASSWORD_CHANGED', { userId: user.id });
    });
    emitUserRevoked(user.id);
  }
  async function editProfile(user, input) {
    const changes = {};
    const unsets = {};
    if (input.name) changes.name = input.name;
    for (const field of ['profile', 'contact'])
      for (const [key, value] of Object.entries(input[field] ?? {})) {
        if (field === 'contact' && key === 'whatsappNumber' && (value === '' || value === null)) {
          unsets['contact.whatsappNumber'] = 1;
        } else {
          changes[`${field}.${key}`] = value;
        }
      }
    const effectiveNumber = unsets['contact.whatsappNumber']
      ? null
      : (input.contact?.whatsappNumber ?? user.contact.whatsappNumber);
    const effectiveEnabled = input.contact?.whatsappEnabled ?? user.contact.whatsappEnabled;
    if (effectiveEnabled && !effectiveNumber)
      throw denied(422, 'VALIDATION_ERROR', 'Enter an international WhatsApp number first.');
    const update = {
      ...(Object.keys(changes).length && { $set: changes }),
      ...(Object.keys(unsets).length && { $unset: unsets }),
    };
    const updated = await User.findOneAndUpdate(
      { _id: user.id, status: 'ACTIVE', authVersion: user.authVersion },
      update,
      { returnDocument: 'after', runValidators: true },
    );
    if (!updated) throw unauthorized();
    return self(updated);
  }
  return {
    register,
    sendChallenge,
    consume,
    login,
    refresh,
    authenticate,
    logout,
    deliver,
    editProfile,
    changePassword,
  };
}
