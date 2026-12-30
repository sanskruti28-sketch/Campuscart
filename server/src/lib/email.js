import nodemailer from 'nodemailer';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAMED_EMAIL_RE = /^[^<>@\r\n]{1,100}\s*<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/;
const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;
const validSender = (value) => {
  if (typeof value !== 'string' || value.length > 254 || /[\r\n]/.test(value)) return false;
  const named = NAMED_EMAIL_RE.exec(value);
  return EMAIL_RE.test(named ? named[1] : value);
};

const text = (value, fallback = '') =>
  (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '') || fallback;

const person = (value) => text(value).slice(0, 100) || 'there';

const webUrl = (value) => {
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) throw Error('Invalid email link');
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw Error('Invalid email link');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw Error('Invalid email link');
  return parsed.toString();
};

const pageUrl = (origin, path) => new URL(path, webUrl(origin)).toString();

const identifier = (value) => {
  const id = String(value ?? '');
  if (!OBJECT_ID_RE.test(id)) throw Error('Invalid email record identifier');
  return id.toLowerCase();
};

const money = (amountMinor, currency = 'INR') => {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw Error('Invalid email amount');
  return `${text(currency, 'INR').toUpperCase().slice(0, 3)} ${(amountMinor / 100).toFixed(2)}`;
};

const label = (value) => text(value, 'unknown').toLowerCase().replaceAll('_', ' ');

const expiry = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toUTCString() : '';
};

const paymentLabels = {
  OFFLINE_PENDING: 'awaiting offline payment between students',
  OFFLINE_BUYER_REPORTED: 'buyer reported offline payment; awaiting seller acknowledgement',
  OFFLINE_ACKNOWLEDGED: 'seller acknowledged offline payment (not independent platform verification)',
  OFFLINE_DISPUTED: 'offline payment disputed',
  TEST_PENDING: 'online test checkout not completed',
  TEST_PROCESSING: 'online test checkout processing',
  TEST_FAILED: 'online test payment attempt failed',
  TEST_SUCCEEDED: 'online test payment succeeded (TEST MODE, simulated)',
  TEST_REVIEW_REQUIRED: 'online test payment under review',
};

function orderGuidance(order) {
  if (order.paymentMethod === 'OFFLINE') {
    if (order.status === 'RESERVED')
      return 'Agree on a safe campus handoff with the other student. Offline payments are made directly between buyer and seller and are not processed by Campus Cart.';
    if (order.status === 'CONFIRMED')
      return 'The offline payment arrangement is confirmed. Offline payments are made directly between the two students and are not processed by Campus Cart.';
    if (order.paymentStatus === 'OFFLINE_ACKNOWLEDGED')
      return 'The seller acknowledged receiving the offline payment. This is a buyer/seller confirmation, not independent platform verification.';
  }
  if (order.paymentMethod === 'ONLINE_TEST') {
    if (order.status === 'RESERVED')
      return 'Complete the Razorpay TEST MODE checkout from the order page. No real money is charged.';
    if (order.status === 'CONFIRMED' && order.paymentStatus === 'TEST_SUCCEEDED')
      return 'The Razorpay TEST MODE payment succeeded. This is a simulated test payment; no real money was transferred.';
    if (order.status === 'REVIEW_REQUIRED' || order.paymentStatus === 'TEST_REVIEW_REQUIRED')
      return 'The test payment result needs review. Do not retry payment while review is in progress.';
  }
  if (order.status === 'REVIEW_REQUIRED')
    return 'The order is paused while the review is completed. Check the order page for updates.';
  if (order.status === 'COMPLETED') return 'This order is complete. You can view it in your order history.';
  if (order.status === 'EXPIRED')
    return 'The reservation expired and the listing was released back to the marketplace when eligible.';
  if (order.status === 'CANCELLED')
    return 'The reservation was cancelled and no longer holds the listing.';
  return '';
}

export const emailTemplates = Object.freeze({
  EMAIL_VERIFICATION(data) {
    const url = webUrl(data.url);
    const minutes = Number.isInteger(data.expiresMinutes) ? data.expiresMinutes : 30;
    return {
      subject: 'Verify your Campus Cart email',
      text: [
        `Hi ${person(data.name)},`,
        '',
        'Use this one-time link to verify your Campus Cart student email:',
        url,
        '',
        `This link expires in ${minutes} minutes. Keep it private.`,
        'When prompted, enter the password you chose during registration.',
        'If you did not create this account, ignore this email.',
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
  PASSWORD_RESET(data) {
    const url = webUrl(data.url);
    const minutes = Number.isInteger(data.expiresMinutes) ? data.expiresMinutes : 15;
    return {
      subject: 'Reset your Campus Cart password',
      text: [
        `Hi ${person(data.name)},`,
        '',
        'Use this one-time link to choose a new Campus Cart password:',
        url,
        '',
        `This link expires in ${minutes} minutes. Keep it private.`,
        'If you did not request a password reset, ignore this email; your password stays the same.',
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
  PASSWORD_CHANGED(data) {
    return {
      subject: 'Campus Cart security notice: password changed',
      text: [
        `Hi ${person(data.name)},`,
        '',
        'The password for your Campus Cart account was changed. All existing sessions were signed out.',
        `If you did not make this change, reset your password immediately: ${pageUrl(data.origin, '/forgot-password')}`,
        'Never share your password or email verification links with anyone.',
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
  ORDER_UPDATE(data) {
    const orderId = identifier(data.orderId);
    const status = text(data.status, 'UNKNOWN').toUpperCase();
    const title = text(data.title, 'your item').slice(0, 120);
    const side = data.side === 'buyer' || data.side === 'seller' ? data.side : '';
    const method =
      data.paymentMethod === 'ONLINE_TEST'
        ? 'Online checkout (Razorpay TEST MODE)'
        : data.paymentMethod === 'OFFLINE'
          ? 'Offline, directly between buyer and seller'
          : 'Unavailable';
    const payment = paymentLabels[data.paymentStatus] ?? label(data.paymentStatus);
    const intro =
      status === 'RESERVED'
        ? side === 'seller'
          ? 'A buyer has reserved your listing.'
          : side === 'buyer'
            ? 'Your reservation is confirmed.'
            : 'A reservation was created.'
        : status === 'CONFIRMED'
          ? side === 'seller'
            ? 'You confirmed the order.'
            : 'The order is confirmed.'
          : status === 'COMPLETED'
            ? 'The order is complete.'
            : status === 'CANCELLED'
              ? 'The reservation was cancelled.'
              : status === 'EXPIRED'
                ? 'The reservation expired.'
                : status === 'REVIEW_REQUIRED'
                  ? 'The order is under review.'
                  : `The order status is now ${label(status)}.`;
    const guidance = orderGuidance({
      status,
      paymentMethod: data.paymentMethod,
      paymentStatus: data.paymentStatus,
    });
    const expires = expiry(data.reservationExpiresAt);
    const subject =
      status === 'RESERVED'
        ? `Reservation confirmed: ${title}`
        : `Order update: ${title} (${label(status)})`;
    return {
      subject,
      text: [
        `Hi ${person(data.name)},`,
        '',
        intro,
        '',
        `Item: ${title}`,
        `Order ID: ${orderId}`,
        `Status: ${label(status)}`,
        `Payment method: ${method}`,
        `Payment summary: ${payment}`,
        `Amount: ${money(data.amountMinor, data.currency)}`,
        ...(expires ? [`Reservation expires: ${expires}`] : []),
        '',
        ...(guidance ? [guidance, ''] : []),
        `View the order: ${pageUrl(data.origin, `/order/${orderId}`)}`,
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
  LISTING_REVIEW(data) {
    const listingId = identifier(data.listingId);
    const title = text(data.title, 'Your listing').slice(0, 120);
    const action = ['approve', 'reject', 'remove'].includes(data.action) ? data.action : 'update';
    const word =
      action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : action === 'remove' ? 'removed' : 'updated';
    return {
      subject: `Campus Cart listing ${word}: ${title}`,
      text: [
        `Hi ${person(data.name)},`,
        '',
        `Your listing "${title}" was ${word}.`,
        `Current status: ${label(data.status)}.`,
        `Review the listing and any moderation feedback: ${pageUrl(data.origin, `/items/${listingId}`)}`,
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
  REPORT_DECISION(data) {
    const reportId = identifier(data.reportId);
    const status = text(data.status, 'UPDATED').toUpperCase();
    const outcome = status === 'RESOLVED' ? 'resolved' : status === 'DISMISSED' ? 'dismissed' : label(status);
    return {
      subject: `Campus Cart report update: ${outcome}`,
      text: [
        `Hi ${person(data.name)},`,
        '',
        `Your Campus Cart report was reviewed and marked ${outcome}.`,
        `View the report status: ${pageUrl(data.origin, `/reports/${reportId}`)}`,
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
  ACCOUNT_STATUS_SECURITY(data) {
    const status = text(data.status, 'UPDATED').toUpperCase();
    const suspended = status === 'SUSPENDED';
    return {
      subject: 'Campus Cart account security notice',
      text: [
        `Hi ${person(data.name)},`,
        '',
        suspended
          ? 'Your Campus Cart account has been suspended and active sessions were signed out.'
          : 'Your Campus Cart account has been restored. Sign in again to continue.',
        `Current account status: ${label(status)}.`,
        suspended
          ? 'If you believe this is a mistake, contact your campus administrator. Do not create another account.'
          : `Sign in: ${pageUrl(data.origin, '/login')}`,
        '',
        'Campus Cart',
      ].join('\n'),
    };
  },
});

export function emailConfig(env) {
  const password = (env.SMTP_PASSWORD ?? '').trim();
  if (!password) return null;
  const host = (env.SMTP_HOST ?? '').trim();
  const port = Number(env.SMTP_PORT ?? 465);
  const user = (env.SMTP_USER ?? '').trim();
  const from = (env.SMTP_FROM ?? '').trim();
  if (!host || /\s/.test(host)) throw Error('Invalid SMTP host');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid SMTP port');
  if (host.toLowerCase() === 'smtp.gmail.com' && ![465, 587].includes(port))
    throw Error('Gmail SMTP requires port 465 or 587');
  if (user.length > 254 || !EMAIL_RE.test(user)) throw Error('Invalid SMTP user');
  if (!validSender(from)) throw Error('Invalid SMTP sender');
  if (/[\r\n]/.test(password)) throw Error('Invalid SMTP credentials');
  return { host, port, user, from, password, secure: port === 465, requireTLS: port !== 465 };
}

export function createEmailService(config, { transport } = {}) {
  if (!config || !validSender(config.from)) throw Error('Email sender configuration required');
  const mailer =
    transport ??
    nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure ?? config.port === 465,
      requireTLS: config.requireTLS ?? config.port !== 465,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
      auth: { user: config.user, pass: config.password },
    });
  async function send({ to, subject, text: body }) {
    const recipient = typeof to === 'string' ? to.trim() : '';
    if (!EMAIL_RE.test(recipient) || recipient.length > 254) throw Error('Invalid email recipient');
    if (typeof subject !== 'string' || !subject.trim() || subject.length > 200 || /[\r\n]/.test(subject))
      throw Error('Invalid email subject');
    if (typeof body !== 'string' || !body.trim()) throw Error('Invalid email body');
    return mailer.sendMail({ from: config.from, to: recipient, subject: subject.trim(), text: body });
  }
  async function sendTemplate(template, to, data = {}) {
    if (!Object.hasOwn(emailTemplates, template)) throw Error('Unknown email template');
    return send({ to, ...emailTemplates[template](data) });
  }
  async function verify() {
    if (typeof mailer.verify === 'function') return mailer.verify();
  }
  return { send, sendTemplate, verify };
}
