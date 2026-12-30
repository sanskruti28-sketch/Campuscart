import { enqueue } from './outbox.js';
import { emailTemplates } from './email.js';
import { User } from '../modules/auth/models.js';

const USER_ID_RE = /^[a-f0-9]{24}$/i;

export async function enqueueEmail(session, eventKey, userId, template, data = {}) {
  if (!Object.hasOwn(emailTemplates, template)) throw Error('Unknown email template');
  if (!USER_ID_RE.test(String(userId))) throw Error('Invalid email recipient');
  await enqueue(session, eventKey, 'EMAIL', { userId: String(userId), template, data });
}

export function createEmailHandlers({ email, identity, origin }) {
  if (!email || typeof email.sendTemplate !== 'function') throw Error('Email service required');
  const trustedOrigin = new URL(origin).origin;
  const sendTemplate = (to, template, data = {}) =>
    email.sendTemplate(template, to, { ...data, origin: trustedOrigin });
  async function recipient(userId) {
    if (!USER_ID_RE.test(String(userId))) throw Error('Invalid email recipient');
    return User.findById(userId).select('name email');
  }
  return {
    CHALLENGE_EMAIL: (event) => identity.deliver(event, sendTemplate),
    PASSWORD_CHANGED: async (event) => {
      const user = await recipient(event.payload?.userId);
      if (user) await sendTemplate(user.email, 'PASSWORD_CHANGED', { name: user.name });
    },
    EMAIL: async (event) => {
      const { userId, template, data } = event.payload ?? {};
      if (!Object.hasOwn(emailTemplates, template)) throw Error('Unknown email template');
      const user = await recipient(userId);
      if (!user) return;
      await sendTemplate(user.email, template, { ...(data ?? {}), name: user.name });
    },
  };
}
