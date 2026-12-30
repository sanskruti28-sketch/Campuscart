import { createHmac, timingSafeEqual } from 'node:crypto';
export function validSignature(secret, bytes, signature) {
  if (typeof signature !== 'string' || !/^[\da-f]{64}$/i.test(signature)) return false;
  return timingSafeEqual(createHmac('sha256', secret).update(bytes).digest(), Buffer.from(signature, 'hex'));
}
export function paymentConfig(env) {
  const {
    RAZORPAY_TEST_KEY_ID: key,
    RAZORPAY_TEST_KEY_SECRET: secret,
    RAZORPAY_TEST_ACCOUNT_ID: account,
    RAZORPAY_TEST_WEBHOOK_SECRET: webhook,
  } = env;
  if (!key && !secret && !account && !webhook) return null;
  const max = Number(env.ONLINE_TEST_MAX_AMOUNT_MINOR);
  if (
    env.PAYMENT_MODE !== 'TEST' ||
    !/^rzp_test_[a-zA-Z0-9]+$/.test(key ?? '') ||
    !secret ||
    !webhook ||
    secret === webhook ||
    !account ||
    !Number.isSafeInteger(max) ||
    max < 100
  )
    throw Error('Invalid test payment configuration');
  return { key, secret, webhook, account, max };
}
export function razorpayAdapter(config) {
  if (!config) return null;
  async function call(path, body) {
    if (!config.key.startsWith('rzp_test_')) throw Error('Test mode required');
    const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.key}:${config.secret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw Error('Test provider unavailable');
    return response.json();
  }
  return {
    create: (receipt, amount) => call('orders', { amount, currency: 'INR', receipt, partial_payment: false }),
    find: async (receipt) => {
      const items = [];
      for (let skip = 0; skip < 1000; skip += 100) {
        const page = (await call(`orders?receipt=${encodeURIComponent(receipt)}&count=100&skip=${skip}`))
          .items;
        if (!Array.isArray(page) || !page.length) break;
        items.push(...page);
        if (page.length < 100) break;
      }
      return items;
    },
    order: (id) => call(`orders/${encodeURIComponent(id)}`),
    payments: async (id) => (await call(`orders/${encodeURIComponent(id)}/payments`)).items,
    payment: (id) => call(`payments/${encodeURIComponent(id)}`),
  };
}
