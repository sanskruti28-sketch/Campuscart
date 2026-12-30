import { paymentConfig } from './modules/payments/provider.js';
import { emailConfig } from './lib/email.js';
import { storageConfig } from './modules/listings/storage.js';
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
  const atlas =
    uri.protocol === 'mongodb+srv:' &&
    uri.hostname.endsWith('.mongodb.net') &&
    !!uri.username &&
    !!uri.password &&
    (uri.pathname === '/' || uri.pathname === '') &&
    !/[<>\s]/.test(env.MONGODB_URI) &&
    ![...uri.searchParams.keys()].some((k) => /tls|ssl|proxy/i.test(k));
  if (staging) {
    if (!atlas) throw Error('Expected authenticated Atlas TLS configuration');
    for (const key of [
      'SMTP_HOST',
      'SMTP_PORT',
      'SMTP_USER',
      'SMTP_PASSWORD',
      'SMTP_FROM',
      'SUPABASE_URL',
      'SUPABASE_ANON_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'RAZORPAY_TEST_KEY_ID',
    ])
      if (!env[key]) throw Error('Staging requires configured providers');
  } else if (
    !atlas &&
    (uri.protocol !== 'mongodb:' ||
      uri.hostname !== '127.0.0.1' ||
      !!uri.username ||
      !!uri.password)
  )
    throw Error('Expected loopback database');
  const email = emailConfig(env);
  if (staging && !email) throw Error('Staging requires configured providers');
  const storage = storageConfig(env);
  if (staging && !storage) throw Error('Staging requires configured providers');
  const port = Number(env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
  const trustProxyHops = Number(env.TRUST_PROXY_HOPS ?? (staging ? 1 : 0));
  if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 5)
    throw Error('Invalid TRUST_PROXY_HOPS');
  const secrets = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'AUTH_OUTBOX_ENCRYPTION_KEY'].map(
    (key) => env[key],
  );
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
    trustProxyHops,
    bindHost: staging ? '0.0.0.0' : '127.0.0.1',
    port,
    name,
    uri: env.MONGODB_URI,
    domains,
    reservationSeconds,
    email,
    storage,
    payments: paymentConfig(env),
    keys: { access: Buffer.from(secrets[0], 'hex'), refresh: Buffer.from(secrets[1], 'hex') },
    outboxKey: Buffer.from(secrets[2], 'hex'),
  };
}
