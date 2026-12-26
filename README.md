# Campus Cart

A TCET second-hand marketplace built with React, Vite, Tailwind, Express, Socket.IO and MongoDB. This repository is a **local closed-test implementation**. Guests can use `/browse` without registering to search approved, available products and view their photos. Buying, selling, messaging, wishlists and contact details require a verified student account. This read-only catalog is the approved exception to the original M4 catalog restriction. There is no campus deployment.

## Start locally (Windows PowerShell)

Use Node **24.18.0** and npm **11.16.0**. From the repository root:

```powershell
npm.cmd ci
node scripts/local-env.js
npm.cmd run db:local:up
```

Leave the database terminal open. The first launch downloads MongoDB 8.0.16. This is a real, single-member WiredTiger replica set on loopback port 27018; development data lives in `.local/mongo/`. Do not use real student identities on this local database. In another terminal:

```powershell
npm.cmd run db:migrate
npm.cmd run dev
```

Visit **http://127.0.0.1:5173**. Use that exact origin for login and refresh. Express listens on loopback port 4000. Vite proxies `/api/v1` and `/socket.io`. Readiness: `/api/v1/health/ready`. After schema changes rerun migrations before restarting the API. The bootstrap creates missing indexes and upserts categories without dropping data. The local environment generator refuses to replace an existing `server/.env`.

## Configuration

`server/.env.example` lists settings. `scripts/local-env.js` generates three independent identity/encryption keys and a fourth cursor-signing key in ignored `server/.env`. Keep this file private; do not send it to support or export it in Postman.

| Settings | Purpose |
|---|---|
| `APP_ENV`, `APP_ORIGIN`, `PORT`, `MONGODB_URI`, `MONGODB_DB_NAME` | Local/CI environment identity, exact browser origin and isolated transaction-capable database |
| `COLLEGE_EMAIL_DOMAINS` | Exact allowed domains. `campus-cart.test` is synthetic, **not** an approved TCET domain |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CURSOR_SIGNING_KEY`, `AUTH_OUTBOX_ENCRYPTION_KEY` | Independent 32-byte hex values generated locally |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Gmail SMTP (`smtp.gmail.com`, port 465) with sender `cyph3r.spam@gmail.com`. Keep the Google App Password only in ignored `server/.env`; `.env.example` leaves `SMTP_PASSWORD` blank, which disables delivery locally and keeps challenge and transactional mail queued. Registration never bypasses verification |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Backend-only credentials for authenticated image uploads. Without them, drafts can be saved but uploads are unavailable |
| `PAYMENT_MODE` | Must be `TEST` |
| `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET`, `RAZORPAY_TEST_ACCOUNT_ID`, `ONLINE_TEST_MAX_AMOUNT_MINOR` | Supply a complete approved test configuration or leave all blank. Checkout is unavailable without it; offline orders do not use the provider |
| `RESERVATION_TTL_SECONDS` | Server-side reservation duration (default 900 seconds) |

The backend centralizes Nodemailer delivery in `server/src/email.js`. Verification, password reset, password-changed security notices, order/reservation updates, listing moderation, report decisions and account-status notices are rendered as plain-text templates and dispatched through the durable outbox to recipients looked up from stored user records. Chat messages remain in-app notifications only. With `SMTP_PASSWORD` blank, delivery is disabled and queued events are retained; temporary SMTP failures retry with exponential backoff and exhausted events are dead-lettered.

The controlled adapters and mailbox used in automated tests are injected by the tests. They are not runtime alternatives for successful Cloudinary, SMTP or Razorpay operations.

### Closed-test administrator

Use an operator-controlled terminal with `ADMIN_NAME`, `ADMIN_EMAIL` and `ADMIN_INITIAL_PASSWORD` injected into the process environment from a private source. Run `npm.cmd run admin:provision`. The command inserts a new identity and an audit event in one transaction; it cannot promote or overwrite an existing account. Remove the transient environment settings afterwards. No default administrator or password is supplied.

## Verification

```powershell
npm.cmd run test:unit
npm.cmd run test:integration
npx.cmd playwright install chromium
npm.cmd run test:e2e
npm.cmd run build
node scripts/acceptance.js
npm.cmd audit --audit-level=high
```

Integration and browser suites start independent disposable MongoDB replica sets. The browser suite serves the built SPA and real Express API on the same loopback origin. Fixture identities, inboxes, media and signed provider events are synthetic. The acceptance manifest enumerates obligations; its inventory check is not an acceptance pass.

## Repository

```text
client/src/                 React pages, account/session client, private media and checkout
server/src/modules/         auth, listings, orders, payments, messaging, admin
server/src/                 application startup, config, migration, outbox and database
scripts/                    local database/configuration and specification inventory
tests/unit/                 startup configuration checks
tests/integration/          real database, API, socket, transaction and fixture-provider checks
tests/e2e/                  Chromium journeys against the built SPA
tests/acceptance-manifest.json
postman/                    collection and local environment, no credentials
.github/workflows/          CI configuration
*.md                        the fifteen original handoff documents plus this README
```

## Release status

Local workflows and provider qualification are separate. **Do not deploy this configuration externally.** Atlas network and recovery controls, approved TCET eligibility, campus policies, MFA-protected admin access, HTTPS/WSS staging, Razorpay test account/webhook delivery, authenticated Cloudinary and actual email delivery need independent confirmation. No live checkout, real payment, automatic refund, split settlement or seller payout is implemented. The original roadmap and `tests/acceptance-manifest.json` remain the release checklist.
