import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { User } from './models.js';
import { passwordPolicy } from './service.js';
import { configure } from '../../config.js';
import { connect, verifyDatabase } from '../../database.js';
try {
  const email = z.email().parse(process.env.ADMIN_EMAIL).toLowerCase();
  const password = z.string().parse(process.env.ADMIN_INITIAL_PASSWORD);
  passwordPolicy(password, password);
  const name = z.string().trim().min(1).max(100).parse(process.env.ADMIN_NAME);
  const passwordHash = await bcrypt.hash(password, 12);
  await connect(configure(process.env));
  await verifyDatabase();
  await mongoose.connection.transaction(async (session) => {
    const [user] = await User.create(
      [{ name, email, passwordHash, role: 'admin', status: 'ACTIVE', emailVerifiedAt: new Date() }],
      { session },
    );
    await mongoose.connection
      .collection('audit_logs')
      .insertOne(
        {
          actorType: 'SYSTEM',
          action: 'PROVISION_CLOSED_TEST_ADMIN',
          targetType: 'USER',
          targetId: user._id,
          createdAt: new Date(),
        },
        { session },
      );
  });
  console.log('Closed-test administrator provisioned.');
} catch {
  console.error('Provisioning refused. Check operator inputs, database readiness and identity uniqueness.');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
