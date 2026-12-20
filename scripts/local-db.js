import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

const dbPath = resolve('.local/mongo');
await mkdir(dbPath, { recursive: true });
const repl = await MongoMemoryReplSet.create({
  binary: { version: '8.0.16' },
  instanceOpts: [{ port: 27018, dbPath }],
  replSet: { count: 1, name: 'campuscart', ip: '127.0.0.1', storageEngine: 'wiredTiger' },
});
console.log('Local development replica set ready on 127.0.0.1:27018. Ctrl+C to stop.');
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await repl.stop({ doCleanup: false });
    process.exit(0);
  });
}
