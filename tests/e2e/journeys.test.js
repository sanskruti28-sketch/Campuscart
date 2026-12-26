import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import express from 'express';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import bcrypt from 'bcrypt';
import sharp from 'sharp';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connect, migrate, Outbox } from '../../server/src/database.js';
import { identityService } from '../../server/src/modules/auth/service.js';
import { User } from '../../server/src/modules/auth/models.js';
import { createApp } from '../../server/src/app.js';
import { realtime } from '../../server/src/modules/messaging/routes.js';
import { dispatchOne } from '../../server/src/outbox.js';
import { Order } from '../../server/src/modules/orders/models.js';

test('browser: verification, moderation, offline reservation and handoff on desktop and mobile', async (t) => {
  const rs = await MongoMemoryReplSet.create({ binary: { version: '8.0.16' }, replSet: { count: 1 } });
  let browser, gateway, timer;
  t.after(async () => {
    clearInterval(timer);
    await browser?.close();
    await gateway?.io.close();
    await mongoose.disconnect();
    await rs.stop();
  });
  await connect({ uri: rs.getUri(), name: 'campuscart_ci_browser' });
  await migrate();
  const wrapper = express(),
    server = createServer(wrapper);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const config = {
    origin,
    domains: ['campus-cart.test'],
    keys: { access: randomBytes(32), refresh: randomBytes(32) },
    outboxKey: randomBytes(32),
    cursorKey: randomBytes(32),
  };
  const identity = identityService(config),
    images = new Map(),
    mail = new Map();
  const app = createApp({
    config,
    identity,
    ready: async () => true,
    media: {
      store: async (id, bytes) => {
        images.set(id, bytes);
        return {
          asset_id: id,
          public_id: id,
          resource_type: 'image',
          type: 'authenticated',
          format: 'webp',
          width: 16,
          height: 16,
          version: 1,
        };
      },
      read: async (image) => images.get(image.publicId),
    },
  });
  wrapper.use('/api', (req, res, next) => {
    req.url = '/api' + req.url;
    app(req, res, next);
  });
  wrapper.use(express.static('client/dist'));
  const index = await readFile('client/dist/index.html', 'utf8');
  wrapper.get('/{*path}', (_, res) => res.type('html').send(index));
  gateway = realtime(server, identity, origin);
  let working = false;
  timer = setInterval(async () => {
    if (working) return;
    working = true;
    try {
      await dispatchOne({
        NOTICE: gateway.notify,
        CHALLENGE_EMAIL: (event) =>
          identity.deliver(event, async (to, template, data) => mail.set(to, data.url)),
      });
    } finally {
      working = false;
    }
  }, 150);
  const password = `A1!${randomBytes(22).toString('hex')}`,
    passwordHash = await bcrypt.hash(password, 10);
  for (const [name, role] of [
    ['Reviewer', 'admin'],
    ['Buyer', 'student'],
  ])
    await User.create({
      email: `${name.toLowerCase()}@campus-cart.test`,
      name,
      role,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      passwordHash,
    });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const page = await context.newPage();
  await page.goto(origin);
  await expect(page.getByRole('status')).toHaveText('Service connected');
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.getByRole('link', { name: 'Create student account' }).click();
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  assert.deepEqual(
    accessibility.violations.map((v) => v.id),
    [],
  );
  const email = 'seller@campus-cart.test';
  await expect(page.getByText('Accepted email domains: @campus-cart.test')).toBeVisible();
  await expect(page.getByRole('button', {name:'Show password'})).toHaveCount(0);
  const passwordField = page.getByLabel('Password', {exact:true});
  await passwordField.fill('lowercase123');
  assert.ok(await passwordField.evaluate(input => input.validity.patternMismatch));
  await passwordField.fill('Q7#abcde');
  assert.ok(await passwordField.evaluate(input => input.checkValidity()));
  await page.getByLabel('Full name').fill('Seller');
  await page.getByLabel('College email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create student account' }).click();
  await expect(page.getByRole('status')).toContainText('Registration request accepted');
  await expect.poll(() => mail.has(email)).toBe(true);
  await page.goto(mail.get(email).match(/http:\S+/)[0]);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Verify your email' }).click();
  await expect(page.getByRole('status')).toContainText('Email verified');
  async function login(p, email) {
    await p.goto(`${origin}/login`);
    await p.getByLabel('College email').fill(email);
    await p.getByLabel('Password', { exact: true }).fill(password);
    await p.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(p.getByRole('heading', { name: 'Profile and contact preferences' })).toBeVisible();
  }
  await login(page, email);
  await page.goto(`${origin}/sell`);
  await page.getByLabel('Title', { exact: true }).fill('Campus calculus');
  await page.getByLabel('Description').fill('Synthetic test book');
  await page.getByLabel('Category').selectOption({ label: 'Books' });
  await page.getByLabel('Condition').selectOption('GOOD');
  await page.getByLabel('Price (INR)').fill('125.25');
  await page.getByRole('button', { name: 'Save listing' }).click();
  await expect(page.getByRole('heading', { name: 'Edit listing' })).toBeVisible();
  await page.getByLabel('Listing photo').setInputFiles({
    name: 'book.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 16, height: 16, channels: 3, background: 'yellow' } })
      .png()
      .toBuffer(),
  });
  await page.getByRole('button', { name: 'Upload photo' }).click();
  await expect(page.getByRole('img', { name: 'Campus calculus' })).toBeVisible();
  await page.getByRole('button', { name: 'Submit for moderation' }).click();
  await expect(page.getByText(/PENDING_REVIEW/)).toBeVisible();
  const admin = await browser.newPage();
  await login(admin, 'reviewer@campus-cart.test');
  await admin.getByRole('link', { name: 'Review listings' }).click();
  await admin.getByRole('link', { name: 'Campus calculus' }).click();
  admin.on('dialog', (dialog) => dialog.accept());
  await admin.getByRole('button', { name: 'approve', exact: true }).click();
  await expect(admin.getByText(/ACTIVE ·/)).toBeVisible();
  const buyer = await browser.newPage({ viewport: { width: 375, height: 800 } });
  await buyer.goto(origin);
  await buyer.getByRole('link', { name: 'Browse products' }).click();
  await buyer.getByLabel('Search').fill('calculus');
  await buyer.getByRole('button', {name:'Apply filters'}).click();
  await buyer.getByRole('link', { name: 'Campus calculus' }).click();
  await expect(buyer.getByRole('img',{name:'Campus calculus'})).toBeVisible();
  await expect(buyer.getByRole('button',{name:/Reserve for/})).toHaveCount(0);
  await buyer.getByRole('link',{name:'Log in to buy or contact the seller'}).click();
  await buyer.getByLabel('College email').fill('buyer@campus-cart.test');
  await buyer.getByLabel('Password',{exact:true}).fill(password);
  await buyer.getByRole('button',{name:'Log in',exact:true}).click();
  const report = buyer
    .locator('details')
    .filter({ has: buyer.getByText('Report this listing', { exact: true }) });
  await report.locator('summary').click();
  await report.getByLabel('Details').fill('Please review the fixture listing description.');
  await report.getByRole('button', { name: 'Submit report' }).click();
  await expect(report.getByRole('status')).toContainText('Report submitted');
  await buyer.getByRole('button', { name: /Reserve for/ }).click();
  await expect(buyer.getByText(/Order: RESERVED/)).toBeVisible();
  await page.goto(`${origin}/orders/selling`);
  await page.getByRole('link', { name: 'Campus calculus' }).click();
  page.on('dialog', (d) => d.accept());
  buyer.on('dialog', (d) => d.accept());
  for (const [p, action] of [
    [page, 'confirm arrangement'],
    [buyer, 'report payment'],
    [page, 'acknowledge payment'],
    [buyer, 'confirm receipt'],
    [page, 'confirm delivery'],
  ]) {
    await p.getByRole('button', { name: 'Refresh status' }).click();
    await p.getByRole('button', { name: action, exact: true }).click();
    await expect(p.getByRole('button', { name: action, exact: true })).toHaveCount(0);
  }
  await expect(page.getByText(/Order: COMPLETED/)).toBeVisible();
  assert.equal(await Order.countDocuments({ status: 'COMPLETED', amountMinor: 12525 }), 1);
  await buyer.goto(`${origin}/account`);
  const activity = buyer.getByRole('region', { name: 'Marketplace activity' });
  await expect(activity.getByRole('heading', { name: 'Purchases' })).toBeVisible();
  const totals = activity.locator('dl > div').filter({ has: buyer.getByText('Completed', { exact: true }) });
  await expect(totals.locator('dd')).toHaveText(['1', '0']);
  await buyer.goto(`${origin}/reports`);
  await buyer.getByRole('link', { name: 'View report details' }).click();
  await expect(buyer.getByText('Status: OPEN', { exact: true })).toBeVisible();
  await buyer.getByRole('link', { name: 'Notifications', exact: true }).click();
  await expect(buyer.getByRole('link', { name: 'Open order' }).first()).toBeVisible();
  await buyer.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(buyer.getByText('Notifications marked as read.')).toBeVisible();
  await buyer.getByLabel('Show unread only').check();
  await expect(buyer.getByText('No unread notifications.')).toBeVisible();
  assert.ok((await Outbox.countDocuments()) > 0);
});
