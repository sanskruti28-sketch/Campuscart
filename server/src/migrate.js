import mongoose from 'mongoose';
import { configure } from './config.js';
import { connect, migrate, verifyDatabase } from './database.js';
try {
  await connect(configure(process.env));
  await migrate();
  await verifyDatabase();
  console.log('Database bootstrap and index verification complete.');
} catch {
  console.error('Bootstrap failed. Check local configuration, replica set and database indexes.');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
