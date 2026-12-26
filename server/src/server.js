import mongoose from 'mongoose';
import { configure } from './config.js';
import { connect, verifyDatabase } from './database.js';
import { createApp } from './app.js';
import { identityService } from './modules/auth/service.js';
import { dispatchOne } from './outbox.js';
import { createEmailService } from './email.js';
import { createEmailHandlers } from './emailOutbox.js';
import { cloudAdapter, recoverUpload, cleanupAsset } from './modules/listings/media.js';
import { Order } from './modules/orders/models.js';
import { expireOne } from './modules/orders/service.js';
import { razorpayAdapter } from './modules/payments/provider.js';
import { paymentTick } from './modules/payments/service.js';
import { realtime } from './modules/messaging/routes.js';

try {
  const config = configure(process.env);
  await connect(config);
  await verifyDatabase();
  let draining = false;
  const ready = async () => {
    if (draining || mongoose.connection.readyState !== 1) return false;
    try {
      await mongoose.connection.db.command({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  };
  const identity = identityService(config);
  const payments = razorpayAdapter(config.payments);
  const media = cloudAdapter(process.env);
  const email = config.email ? createEmailService(config.email) : null;
  const emailHandlers = email
    ? createEmailHandlers({ email, identity, origin: config.origin })
    : null;
  let active = false;
  const timer = setInterval(async () => {
    if (active || draining) return;
    active = true;
    try {
      const expired = await Order.find({
        status: 'RESERVED',
        holdsClaim: true,
        'reservation.expiresAt': { $lte: new Date() },
      })
        .select('_id')
        .limit(20);
      for (const order of expired) await expireOne(order.id);
      if (emailHandlers) await dispatchOne(emailHandlers);
      await dispatchOne({ NOTICE: socket.notify });
      if (media) {
        await dispatchOne({ CLEAN_MEDIA: (event) => cleanupAsset(media, event) });
        await recoverUpload(media);
      }
      await paymentTick(payments);
    } catch {
      console.error('Background worker unavailable');
    } finally {
      active = false;
    }
  }, 1000);
  const server = createApp({ ready, identity, config, payments, media }).listen(
    config.port,
    config.bindHost,
    () => console.log(`CAMPUS CART API listening on port ${config.port}`),
  );
  const socket = realtime(server, identity, config.origin);
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      draining = true;
      clearInterval(timer);
      socket.io.disconnectSockets(true);
      server.close(() => mongoose.disconnect());
    });
} catch {
  console.error('API startup failed: verify environment, replica set and migrations.');
  await mongoose.disconnect();
  process.exitCode = 1;
}
