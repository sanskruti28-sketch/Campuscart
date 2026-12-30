# Campus Cart

A college-exclusive second-hand marketplace for **Thakur College of Engineering and Technology (TCET)**, built as a full-stack modular monolith with React, Vite, Tailwind CSS, Express, Socket.IO, and MongoDB.

> **Status:** Closed-test implementation. **Razorpay TEST MODE ONLY** — no live payments, automatic refunds, or seller payouts are enabled, and no campus-wide production rollout has been approved.

---

## Key Features

- **Guest Catalog (`/browse`):** Unauthenticated visitors can search and browse approved, available listings and view public listing photos.
- **One Verified Student Account:** One `student` role covers both buying and selling (no separate buyer/seller accounts), gated by the configured college email allowlist (`COLLEGE_EMAIL_DOMAINS=tcetmumbai.in`).
- **Listing Lifecycle & Moderation:** Drafts, image uploads (JPEG/PNG/WebP up to 5 MB converted to WebP), reordering, moderation queue (`PENDING_REVIEW` → `ACTIVE` / `REJECTED` / `REMOVED`), wishlists, and opt-in contact sharing.
- **Atomic Orders & Dual Payments:**
  - Concurrent-safe reservation claims with TTL expiry (`RESERVATION_TTL_SECONDS`, default `900s`).
  - **Offline handoff:** direct buyer–seller payment acknowledgement (explicitly labelled unverified by the platform).
  - **Online checkout:** **Razorpay TEST MODE** with server-side signature verification, raw-body webhook HMAC verification, and idempotent event reconciliation.
- **Real-Time Messaging & Notifications:** Participant-only Socket.IO chat with reconnect catch-up, cursor pagination, instant session revocation, and persistent in-app notifications.
- **Admin Console (`/admin/*`):** Analytics dashboard, listing moderation, category management, student suspension/restoration, report queue with private evidence review, order review resolution, webhook inbox, and audit logs.
- **Durable Outbox Workers:** Independent non-overlapping in-process workers for reservation expiry, in-app notifications, SMTP transactional emails, media cleanup/recovery, and payment reconciliation.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 19, Vite 8, React Router 7, Tailwind CSS 4, Socket.IO Client |
| **Backend** | Node.js `24.18.x`, Express 5, Socket.IO 4, Mongoose 9, Zod 4, Helmet, `express-rate-limit` |
| **Database** | MongoDB Replica Set / MongoDB Atlas (`strict: 'throw'` schemas, transactions, partial/TTL/compound indexes) |
| **Auth & Security** | JWT access tokens, rotating `HttpOnly` refresh cookies (`__Secure-campuscart_rt` in staging), bcrypt, CSRF origin checks, encrypted outbox |
| **Storage** | Supabase Storage — private `product-images` bucket proxied through `/api/v1/media/...` |
| **Email & Payments** | Nodemailer (SMTP outbox) · Razorpay **TEST MODE** only |
| **Testing & Tooling** | Node Test Runner, Supertest, `mongodb-memory-server-core`, Playwright (Chromium), ESLint, Postman |

---

## Roles & Access Control

Campus Cart enforces **exactly two account roles** server-side (`student` and `admin`):

| Level | Access |
| --- | --- |
| **Guest** *(unauthenticated)* | Read-only catalog (`/browse`, `/browse/:id`), auth flows (`/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`), health endpoints |
| **`student`** | Marketplace, wishlist, own listings/images, buying/selling orders, Razorpay test checkout (buyer-only), participant-only chat, own reports & dashboard |
| **`admin`** *(CLI-provisioned only)* | Moderation, categories, users (suspend/restore), reports & evidence media, order review/reconciliation, webhook events, analytics, audit logs — cannot buy, sell, or chat |

---

## Quick Start (Local)

Requires **Node.js `24.18.x`** and **npm `11.16.0`**. See [startup.md](startup.md) for the minimal reference.

```powershell
# 1. Install dependencies
npm ci

# 2. Create server/.env from template (or generate local keys with `node scripts/local-env.js`)
#    Keep server/.env private and never commit it.

# 3. Start local MongoDB replica set (skip if using MongoDB Atlas in server/.env)
npm run db:local:up

# 4. Run database migrations & index verification
npm run db:migrate

# 5. Start API (http://127.0.0.1:4000) + Vite frontend (http://127.0.0.1:5173)
npm run dev
```

- **Frontend:** `http://127.0.0.1:5173`
- **Backend API & Socket.IO:** `http://127.0.0.1:4000`
- **Readiness check:** `http://127.0.0.1:4000/api/v1/health/ready`

### Provisioning an Admin Account

Admin accounts cannot be created via public registration. Pass credentials transiently from a trusted shell (never store them in `.env`):

```powershell
$env:ADMIN_NAME="Admin"
$env:ADMIN_EMAIL="admin@tcetmumbai.in"
$env:ADMIN_INITIAL_PASSWORD="<strong-password>"
npm run admin:provision
```

---

## Environment Configuration

All settings are documented in [server/.env.example](server/.env.example) and strictly validated at startup in `server/src/config.js`:

| Group | Variables |
| --- | --- |
| **Runtime** | `APP_ENV` (`local` \| `staging` \| `ci`), `APP_ORIGIN`, `PORT`, `COLLEGE_EMAIL_DOMAINS`, `RESERVATION_TTL_SECONDS`, `ADMIN_ACCESS_POLICY` (`closed_test` in staging), `TRUST_PROXY_HOPS` (`1` behind a single proxy / Funnel) |
| **Database** | `MONGODB_URI`, `MONGODB_DB_NAME` (`campuscart_dev`, `campuscart_staging`, or `campuscart_ci_*`) |
| **Security Keys** | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_OUTBOX_ENCRYPTION_KEY` (3 distinct 64-char hex strings) |
| **Razorpay (TEST)** | `PAYMENT_MODE=TEST`, `RAZORPAY_TEST_KEY_ID` (`rzp_test_*`), `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET`, `RAZORPAY_TEST_ACCOUNT_ID`, `ONLINE_TEST_MAX_AMOUNT_MINOR` |
| **SMTP** | `SMTP_HOST`, `SMTP_PORT` (`465` or `587`), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` |
| **Supabase Storage** | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (private bucket: `product-images`) |

- Leave `VITE_SOCKET_URL` unset for local proxy or single-origin serving (only needed for split-origin hosting).
- Never expose backend secrets in `VITE_*` variables, Postman environments, logs, or commits.

---

## Deployment

### Primary: Single-Origin Ubuntu + GHCR + Docker Compose + Tailscale Funnel

See [note.md](note.md) and [docs/operations/DEPLOYMENT_AND_ENVIRONMENT.md](docs/operations/DEPLOYMENT_AND_ENVIRONMENT.md) §6.2.

1. Push to `main` — [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml) builds the multi-stage [`Dockerfile`](Dockerfile) and publishes `ghcr.io/<owner>/<repo>:main` and `:sha-<short>`.
2. On Ubuntu, keep private `.env` (`chmod 600`) next to [`docker-compose.yml`](docker-compose.yml) (bound strictly to `127.0.0.1:4000:4000`), run **one** container:
   ```bash
   docker compose pull && docker compose up -d
   ```
3. Expose over HTTPS via Tailscale Funnel:
   ```bash
   tailscale funnel --bg http://127.0.0.1:4000
   ```
4. Register the Razorpay **TEST** webhook URL: `https://<node>.<tailnet>.ts.net/api/v1/webhooks/razorpay`.

### Legacy Alternative: Vercel + Render

`vercel.json` and `render.yaml` are retained for split-origin staging if needed; see [docs/operations/DEPLOYMENT_AND_ENVIRONMENT.md](docs/operations/DEPLOYMENT_AND_ENVIRONMENT.md) §6.1.

---

## Verification & Testing

```powershell
npm run lint                # ESLint across client, server, scripts & tests
npm run test:unit           # Config, email, password, payment & storage unit tests
npm run test:integration    # Real replica-set API, auth, commerce, payment, chat & hardening suites
npm run build               # Production Vite bundle (client/dist)
npm run test:e2e            # Chromium desktop + mobile journeys (run `npx playwright install chromium` once)
node scripts/acceptance.js  # Validates 111-criterion specification manifest inventory
npm audit --audit-level=high
```

Integration and E2E suites spin up isolated disposable MongoDB replica sets and synthetic provider adapters.

---

## Project Structure

```text
client/src/
  components/         UI primitives, accessible dialogs (Dialog.jsx), ReportForm
  lib/                API client, auth state, formatting, LRU media cache, hooks
  pages/              Lazy-loaded Account, Marketplace, Community & Administration pages
  main.jsx, style.css Route definitions, per-view titles & design system styles
server/src/
  lib/                Structured logger, email templates/outbox, session event bus, pagination
  modules/            auth, listings, orders, payments, messaging, admin
  app.js, config.js, database.js, migrate.js, server.js
scripts/              local-db, local-env, acceptance inventory, postman, smoke
tests/                unit/, integration/, e2e/, helpers/, acceptance-manifest.json
postman/              API collection & local environment (no credentials)
docs/                 Product, architecture & operations specifications
.github/workflows/    CI checks and GHCR image publishing
Dockerfile            Single-origin production build (non-root node, port 4000)
docker-compose.yml    Loopback-bound Ubuntu deployment behind Tailscale Funnel
```

---

## Documentation

Start with [`docs/README.md`](docs/README.md) for the full specification index:
- **Product:** `docs/product/` (`PROJECT_OVERVIEW.md`, `PRODUCT_REQUIREMENTS.md`, `UI_UX_SPECIFICATION.md`, `USER_WORKFLOWS.md`)
- **Architecture:** `docs/architecture/` (`SYSTEM_ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_SPECIFICATION.md`, `AUTHENTICATION_AND_SECURITY.md`, `PAYMENT_INTEGRATION.md`, `ADMIN_AND_MODERATION.md`, `REALTIME_AND_EXTERNAL_INTEGRATIONS.md`)
- **Operations:** `docs/operations/` (`DEPLOYMENT_AND_ENVIRONMENT.md`, `TESTING_AND_QUALITY_ASSURANCE.md`, `IMPLEMENTATION_ROADMAP.md`)
- **Quick References:** [`startup.md`](startup.md) (local dev) · [`note.md`](note.md) (Ubuntu staging)

---

## Release & Security Notes

- **Do not expose this build for live campus-wide use.** Formal TCET policy approval, admin MFA / identity-aware proxy gating (`DEP-11`), live staging provider qualification (`DEP-06`), backup/restore drill (`DEP-10`), post-deploy smoke checks (`DEP-12`), and an online `npm audit --audit-level=high` pass are still required.
- No live checkout, real funds, automatic refunds, split settlements, or seller payouts are implemented.
- [`tests/acceptance-manifest.json`](tests/acceptance-manifest.json) tracks all 111 specification criteria.
