import { paymentConfig } from './modules/payments/provider.js';
import { emailConfig } from './email.js';
export function configure(env) {
  const staging = env.APP_ENV === 'staging';
  if (!['ci', 'local', 'staging'].includes(env.APP_ENV)) throw Error('Campus pilot is not approved');
  if (
    env.PAYMENT_MODE !== 'TEST' ||
    (env.RAZORPAY_TEST_KEY_ID && !/^rzp_test_[a-zA-Z0-9]+$/.test(env.RAZORPAY_TEST_KEY_ID))
  ) {
    throw Error('Only Razorpay test configuration is permitted');
  }
  const origin = new URL(env.APP_ORIGIN);
  if (
    origin.origin !== env.APP_ORIGIN ||
    (staging
      ? origin.protocol !== 'https:' || env.ADMIN_ACCESS_POLICY !== 'closed_test'
      : !['127.0.0.1', 'localhost'].includes(origin.hostname))
  )
    throw Error('Invalid trusted application origin');
  const name = env.MONGODB_DB_NAME;
  if (
    !(
      env.APP_ENV === 'ci' ? /^campuscart_ci_\w+$/ : staging ? /^campuscart_staging$/ : /^campuscart_dev$/
    ).test(name)
  )
    throw Error('Invalid database identity');
  const uri = new URL(env.MONGODB_URI);
  if (staging) {
    if (
      uri.protocol !== 'mongodb+srv:' ||
      !uri.hostname.endsWith('.mongodb.net') ||
      !uri.username ||
      !uri.password ||
      [...uri.searchParams.keys()].some((k) => /tls|ssl|proxy/i.test(k))
    )
      throw Error('Expected authenticated Atlas TLS configuration');
    for (const key of [
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_USER',
      'SMTP_PASSWORD',
      'SMTP_FROM',
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
      'RAZORPAY_TEST_KEY_ID',
    ])
      if (!env[key]) throw Error('Staging requires configured providers');
  } else if (uri.protocol !== 'mongodb:' || uri.hostname !== '127.0.0.1' || uri.username || uri.password)
    throw Error('Expected loopback database');
  const email = emailConfig(env);
  if (staging && !email) throw Error('Staging requires configured providers');
  const port = Number(env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  const secrets = [
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUTH_OUTBOX_ENCRYPTION_KEY',
    'CURSOR_SIGNING_KEY',
  ].map((key) => env[key]);
  if (
    secrets.some((s) => !/^[a-f0-9]{64}$/i.test(s ?? '')) ||
    new Set(secrets.map((s) => s.toLowerCase())).size !== secrets.length
  )
    throw Error('Independent 32-byte hex keys required');
  const domains = (env.COLLEGE_EMAIL_DOMAINS ?? '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim());
  if (domains.some((d) => !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(d)))
    throw Error('College email domain allowlist required');
  const reservationSeconds = Number(env.RESERVATION_TTL_SECONDS ?? 900);
  if (!Number.isSafeInteger(reservationSeconds) || reservationSeconds < 1 || reservationSeconds > 86400)
    throw Error('Invalid reservation timeout');
  return {
    origin: origin.origin,
    staging,
    bindHost: staging ? '0.0.0.0' : '127.0.0.1',
    port,
    name,
    uri: env.MONGODB_URI,
    domains,
    reservationSeconds,
    email,
    payments: paymentConfig(env),
    keys: { access: Buffer.from(secrets[0], 'hex'), refresh: Buffer.from(secrets[1], 'hex') },
    outboxKey: Buffer.from(secrets[2], 'hex'),
    cursorKey: Buffer.from(secrets[3], 'hex'),
  };
}
