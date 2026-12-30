import mongoose from 'mongoose';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { configure } from './config.js';
import { connect, verifyDatabase } from './database.js';
import { createApp } from './app.js';
import { identityService } from './modules/auth/service.js';
import { dispatchOne } from './lib/outbox.js';
import { createEmailService } from './lib/email.js';
import { createEmailHandlers } from './lib/emailOutbox.js';
import { logEvent } from './lib/logger.js';
import { supabaseAdapter } from './modules/listings/storage.js';
import { recoverUpload, cleanupAsset } from './modules/listings/media.js';
import { Order } from './modules/orders/models.js';
import { expireOne } from './modules/orders/service.js';
import { razorpayAdapter } from './modules/payments/provider.js';
import { paymentTick } from './modules/payments/service.js';
import { realtime } from './modules/messaging/routes.js';

try {
  const config = configure(process.env);
  const staticDir = process.env.SERVE_STATIC ? path.resolve(process.env.SERVE_STATIC) : null;
  if (staticDir && !existsSync(path.join(staticDir, 'index.html')))
    throw Error('Static application build missing');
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
  const media = supabaseAdapter(config.storage);
  const email = config.email ? createEmailService(config.email) : null;
  const emailHandlers = email
    ? createEmailHandlers({ email, identity, origin: config.origin })
    : null;
  const timers = [];
  const inFlight = new Set();
  function schedule(name, intervalMs, task) {
    let running = false;
    const id = setInterval(() => {
      if (running || draining) return;
      running = true;
      const promise = Promise.resolve()
        .then(task)
        .catch((err) =>
          logEvent('error', 'worker.tick_failed', {
            worker: name,
            errorName: err?.name,
            errorCode: typeof err?.code === 'string' || typeof err?.code === 'number' ? err.code : undefined,
          }),
        )
        .finally(() => {
          running = false;
          inFlight.delete(promise);
        });
      inFlight.add(promise);
    }, intervalMs);
    timers.push(id);
  }
  const server = createApp({ ready, identity, config, payments, media, staticDir }).listen(
    config.port,
    config.bindHost,
    () => logEvent('info', 'server.listening', { port: config.port, staging: config.staging }),
  );
  const socket = realtime(server, identity, config.origin);
  schedule('expiry', 2000, async () => {
    const expired = await Order.find({
      status: 'RESERVED',
      holdsClaim: true,
      'reservation.expiresAt': { $lte: new Date() },
    })
      .select('_id')
      .limit(20);
    for (const order of expired) await expireOne(order.id);
  });
  schedule('notices', 1000, () => dispatchOne({ NOTICE: socket.notify }));
  if (emailHandlers) schedule('email', 3000, () => dispatchOne(emailHandlers));
  if (media)
    schedule('media', 5000, async () => {
      await dispatchOne({ CLEAN_MEDIA: (event) => cleanupAsset(media, event) });
      await recoverUpload(media);
    });
  if (payments) schedule('payments', 5000, () => paymentTick(payments));
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      if (draining) return;
      draining = true;
      for (const id of timers) clearInterval(id);
      socket.io.disconnectSockets(true);
      const forceExit = setTimeout(() => {
        logEvent('warn', 'server.shutdown_timeout', { signal });
        process.exit(1);
      }, 10000);
      forceExit.unref?.();
      server.closeIdleConnections?.();
      server.close(async () => {
        await Promise.allSettled([...inFlight]);
        await mongoose.disconnect();
        clearTimeout(forceExit);
      });
    });
} catch {
  console.error('API startup failed: verify environment, replica set and migrations.');
  await mongoose.disconnect();
  process.exitCode = 1;
}
