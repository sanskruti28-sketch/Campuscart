let loading;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        loading = null;
        reject(Error('Test checkout could not load.'));
      };
      document.head.append(script);
    });
  return loading;
}
export async function openCheckout(order, write) {
  const path = `/orders/${order.id}/payment`;
  const data = await write(`${path}/checkout`);
  if (data.state !== 'READY') return 'Test checkout is processing. Refresh the order for the latest status.';
  if (
    data.mode !== 'TEST' ||
    !data.checkout.key.startsWith('rzp_test_') ||
    data.checkout.amount !== order.amountMinor
  )
    throw Error('Invalid test checkout configuration.');
  await loadCheckout();
  return new Promise((resolve, reject) => {
    const { key, order_id, amount, currency, name } = data.checkout;
    const checkout = new window.Razorpay({
      key,
      order_id,
      amount,
      currency,
      name,
      description: 'Simulated payment — no real funds transferred',
      handler: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
        try {
          await write(`${path}/verify`, { razorpay_order_id, razorpay_payment_id, razorpay_signature });
          resolve('Checkout result submitted. See current order status.');
        } catch (err) {
          reject(err);
        }
      },
      modal: {
        ondismiss: async () => {
          try {
            await write(`${path}/dismissed`, { reason: 'DISMISSED' });
            resolve('Checkout closed. Check the order status.');
          } catch (err) {
            reject(err);
          }
        },
      },
    });
    checkout.on('payment.failed', async () => {
      try {
        await write(`${path}/dismissed`, { reason: 'CLIENT_FAILURE' });
        resolve('Checking the test payment result.');
      } catch (err) {
        reject(err);
      }
    });
    checkout.open();
  });
}
