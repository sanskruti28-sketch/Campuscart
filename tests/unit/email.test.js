import test from 'node:test';
import assert from 'node:assert/strict';
import { emailConfig, createEmailService, emailTemplates } from '../../server/src/lib/email.js';

const sender = 'mailer@example.test';
const gmail = {
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '465',
  SMTP_FROM: sender,
  SMTP_USER: sender,
  SMTP_PASSWORD: 'app-password-only-in-ignored-env',
};

test('SMTP sender accepts a plain address or constrained display name and rejects header injection', () => {
  assert.equal(
    emailConfig({ ...gmail, SMTP_FROM: 'Campus Cart <mailer@example.test>' }).from,
    'Campus Cart <mailer@example.test>',
  );
  assert.doesNotThrow(() =>
    createEmailService(emailConfig({ ...gmail, SMTP_FROM: 'Campus Cart <mailer@example.test>' }), {
      transport: { sendMail: async () => ({}), verify: async () => true },
    }),
  );
  for (const SMTP_FROM of [
    'Campus Cart <not-an-email>',
    'Campus Cart <mailer@example.test>\r\nBcc: other@example.com',
    'Campus Cart <mailer@example.test> trailing',
    'Campus Cart mailer@example.test',
  ])
    assert.throws(() => emailConfig({ ...gmail, SMTP_FROM }), /Invalid SMTP sender/);
});
test('SMTP configuration enables only with a complete, TLS-safe credential set', () => {
  assert.equal(emailConfig({}), null);
  assert.equal(emailConfig({ ...gmail, SMTP_PASSWORD: '' }), null);
  const configured = emailConfig(gmail);
  assert.deepEqual(
    {
      host: configured.host,
      port: configured.port,
      secure: configured.secure,
      requireTLS: configured.requireTLS,
      from: configured.from,
      user: configured.user,
    },
    {
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      requireTLS: false,
      from: sender,
      user: sender,
    },
  );
  const starttls = emailConfig({ ...gmail, SMTP_PORT: '587' });
  assert.equal(starttls.secure, false);
  assert.equal(starttls.requireTLS, true);
  for (const override of [
    { SMTP_HOST: '' },
    { SMTP_HOST: 'bad host' },
    { SMTP_PORT: '2525' },
    { SMTP_PORT: 'not-a-port' },
    { SMTP_USER: 'not-an-email' },
    { SMTP_FROM: 'sender@example.com\r\nBcc: attacker@example.com' },
    { SMTP_PASSWORD: 'line1\nline2' },
  ])
    assert.throws(() => emailConfig({ ...gmail, ...override }));
});

test('transactional templates render trusted links, safe money and no unknown fields', () => {
  const origin = 'http://127.0.0.1:5173';
  const orderId = '64b000000000000000000001';
  const listingId = '64b000000000000000000002';
  const verification = emailTemplates.EMAIL_VERIFICATION({
    name: 'Test Student',
    url: `${origin}/verify-email#token=one-time-token`,
    expiresMinutes: 30,
  });
  assert.equal(verification.subject, 'Verify your Campus Cart email');
  assert.match(verification.text, /http:\/\/127\.0\.0\.1:5173\/verify-email#token=one-time-token/);
  assert.match(verification.text, /expires in 30 minutes/);
  assert.match(verification.text, /password/);
  const reset = emailTemplates.PASSWORD_RESET({ url: `${origin}/reset-password#token=x` });
  assert.equal(reset.subject, 'Reset your Campus Cart password');
  assert.match(reset.text, /expires in 15 minutes/);
  assert.throws(() => emailTemplates.PASSWORD_RESET({ url: 'javascript:alert(1)' }));
  assert.throws(() => emailTemplates.PASSWORD_RESET({ url: 'https://evil.test/\nBcc: x@y.test' }));

  const reserved = emailTemplates.ORDER_UPDATE({
    name: 'Buyer',
    side: 'buyer',
    title: 'Campus calculus',
    orderId,
    status: 'RESERVED',
    paymentMethod: 'OFFLINE',
    paymentStatus: 'OFFLINE_PENDING',
    amountMinor: 12525,
    currency: 'INR',
    reservationExpiresAt: '2026-12-26T10:00:00.000Z',
    origin,
  });
  assert.equal(reserved.subject, 'Reservation confirmed: Campus calculus');
  assert.match(reserved.text, /INR 125\.25/);
  assert.match(reserved.text, /OFFLINE_PENDING|awaiting offline payment/);
  assert.match(reserved.text, /not processed by Campus Cart/);
  assert.match(reserved.text, new RegExp(`${origin}/order/${orderId}`));
  assert.doesNotMatch(reserved.text, /undefined/);

  const tested = emailTemplates.ORDER_UPDATE({
    name: 'Seller',
    side: 'seller',
    title: 'Lab kit',
    orderId,
    status: 'CONFIRMED',
    paymentMethod: 'ONLINE_TEST',
    paymentStatus: 'TEST_SUCCEEDED',
    amountMinor: 240000,
    currency: 'INR',
    origin,
  });
  assert.match(tested.subject, /Order update: Lab kit \(confirmed\)/);
  assert.match(tested.text, /TEST MODE/);
  assert.match(tested.text, /no real money/i);
  assert.match(tested.text, /INR 2400\.00/);

  const review = emailTemplates.ORDER_UPDATE({
    name: 'Buyer',
    side: 'buyer',
    title: 'Lab kit',
    orderId,
    status: 'REVIEW_REQUIRED',
    paymentMethod: 'ONLINE_TEST',
    paymentStatus: 'TEST_REVIEW_REQUIRED',
    amountMinor: 1,
    origin,
  });
  assert.match(review.text, /under review/);
  assert.match(review.text, /Do not retry payment/);

  const listing = emailTemplates.LISTING_REVIEW({
    name: 'Seller',
    title: 'Calculus',
    listingId,
    action: 'reject',
    status: 'REJECTED',
    origin,
  });
  assert.equal(listing.subject, 'Campus Cart listing rejected: Calculus');
  assert.match(listing.text, /Current status: rejected/);
  assert.match(listing.text, new RegExp(`${origin}/items/${listingId}`));

  const report = emailTemplates.REPORT_DECISION({
    name: 'Reporter',
    reportId: orderId,
    status: 'RESOLVED',
    origin,
  });
  assert.match(report.subject, /resolved/);
  assert.match(report.text, new RegExp(`${origin}/reports/${orderId}`));
  const account = emailTemplates.ACCOUNT_STATUS_SECURITY({
    name: 'Student',
    status: 'SUSPENDED',
    origin,
  });
  assert.match(account.subject, /account security notice/);
  assert.match(account.text, /suspended/);
  const changed = emailTemplates.PASSWORD_CHANGED({ name: 'Student', origin });
  assert.match(changed.text, /signed out/);
  assert.match(changed.text, /forgot-password/);
  for (const rendered of [verification, reset, reserved, tested, review, listing, report, account, changed])
    assert.doesNotMatch(rendered.text, /undefined|\[object Object\]/);
});

test('email service sends through an injected transport, validates messages and propagates failures', async () => {
  const sent = [];
  let failure = null;
  const transport = {
    sendMail: async (message) => {
      if (failure) throw failure;
      sent.push(message);
      return { messageId: '<fixture@tcetmumbai.in>' };
    },
    verify: async () => true,
  };
  const email = createEmailService({ from: sender }, { transport });
  assert.equal(await email.verify(), true);
  await email.sendTemplate('EMAIL_VERIFICATION', 'student@tcetmumbai.in', {
    name: 'Student',
    url: 'http://127.0.0.1:5173/verify-email#token=abc',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, sender);
  assert.equal(sent[0].to, 'student@tcetmumbai.in');
  assert.equal(sent[0].subject, 'Verify your Campus Cart email');
  await assert.rejects(() => email.sendTemplate('UNKNOWN', 'student@tcetmumbai.in'));
  await assert.rejects(() => email.sendTemplate('EMAIL_VERIFICATION', 'not-an-email', {}));
  await assert.rejects(() =>
    email.send({
      to: 'student@tcetmumbai.in',
      subject: 'bad\r\nBcc: attacker@example.com',
      text: 'Body',
    }),
  );
  await assert.rejects(() =>
    email.send({ to: 'student@tcetmumbai.in', subject: 'Subject', text: '   ' }),
  );
  assert.equal(sent.length, 1);
  failure = Error('SMTP temporary failure');
  await assert.rejects(
    () =>
      email.sendTemplate('PASSWORD_RESET', 'student@tcetmumbai.in', {
        url: 'http://127.0.0.1:5173/reset-password#token=abc',
      }),
    /SMTP temporary failure/,
  );
  assert.throws(() => createEmailService(null));
  assert.throws(() => createEmailService({ from: 'invalid' }));
});
