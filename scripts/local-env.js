import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
let template = await readFile(new URL('../server/.env.example', import.meta.url), 'utf8');
for (const key of [
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'CURSOR_SIGNING_KEY',
  'AUTH_OUTBOX_ENCRYPTION_KEY',
])
  template = template.replace(`${key}=`, `${key}=${randomBytes(32).toString('hex')}`);
await writeFile(new URL('../server/.env', import.meta.url), template, { flag: 'wx', mode: 0o600 });
console.log('Created ignored local config. Existing configuration is never overwritten.');
