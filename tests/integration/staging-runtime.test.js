import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../../server/src/app.js';

test('staging static runtime serves SPA fallback, immutable assets, API 404s and provider-safe CSP', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'campuscart-static-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'assets'));
  await writeFile(path.join(root, 'index.html'), '<!doctype html><div id="root"></div>');
  await writeFile(path.join(root, 'assets', 'app.js'), 'console.log("ok");');
  await writeFile(path.join(root, 'secret.txt'), 'must-not-serve');
  const app = createApp({ ready: async () => true, config: { staging: true }, staticDir: root });

  const home = await request(app).get('/').expect(200);
  assert.match(home.headers['content-type'], /text\/html/);
  assert.equal(home.text, '<!doctype html><div id="root"></div>');
  assert.match(home.headers['cache-control'], /no-store/);
  assert.match(home.headers['content-security-policy'], /script-src 'self' https:\/\/checkout\.razorpay\.com/);
  assert.match(
    home.headers['content-security-policy'],
    /frame-src https:\/\/api\.razorpay\.com https:\/\/checkout\.razorpay\.com/,
  );
  assert.match(home.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(home.headers['content-security-policy'], /upgrade-insecure-requests/);
  assert.match(home.headers['strict-transport-security'], /max-age=31536000/);

  const deep = await request(app).get('/browse/listing/123').expect(200);
  assert.equal(deep.text, home.text);
  assert.match(deep.headers['cache-control'], /no-store/);

  const asset = await request(app).get('/assets/app.js').expect(200);
  assert.equal(asset.text, 'console.log("ok");');
  assert.match(asset.headers['cache-control'], /immutable/);
  assert.match(asset.headers['cache-control'], /max-age=31536000/);

  const apiMissing = await request(app).get('/api/v1/not-a-route').expect(404);
  assert.equal(apiMissing.body.error.code, 'NOT_FOUND');
  assert.match(apiMissing.headers['content-type'], /json/);

  const socketMissing = await request(app).get('/socket.io/not-a-route').expect(404);
  assert.equal(socketMissing.body.error.code, 'NOT_FOUND');

  const traversal = await request(app)
    .get('/%2e%2e/%2e%2e/secret.txt')
    .expect((response) => {
      assert.doesNotMatch(response.text, /must-not-serve/);
    });
  assert.match(traversal.headers['content-type'], /text\/html/);
});
