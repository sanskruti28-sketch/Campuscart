# Ubuntu Staging Deployment Note

Minimal checklist for deploying Campus Cart on bare-metal Ubuntu via **Docker Compose (`127.0.0.1:4000`, local build) + Tailscale Funnel**.

## 1. Local `.env` Validation Summary
- All **23/23** required credentials are present and pass `configure(process.env)` for `APP_ENV=local` (`PAYMENT_MODE=TEST`, 3 distinct 64-char hex keys, `rzp_test_*` key format, SMTP, Supabase, Razorpay enabled).
- Missing from local `server/.env` (optional locally, add for staging where noted):
  - `RESERVATION_TTL_SECONDS` (defaults to `900`)
  - `ADMIN_ACCESS_POLICY` (**required** for staging: `closed_test`)
  - `TRUST_PROXY_HOPS` (defaults to `1` in staging; set explicitly behind Tailscale Funnel)

## 2. Exact Staging `.env` Changes (keep `chmod 600`, never commit)

Update/add these exact non-secret values when copying `.env` to your Ubuntu host next to `docker-compose.yml`:

```dotenv
APP_ENV=staging
APP_ORIGIN=https://<node>.<tailnet>.ts.net
PORT=4000
COLLEGE_EMAIL_DOMAINS=tcetmumbai.in
RESERVATION_TTL_SECONDS=900
ADMIN_ACCESS_POLICY=closed_test
TRUST_PROXY_HOPS=1

MONGODB_DB_NAME=campuscart_staging
PAYMENT_MODE=TEST
```

> **Note:** `APP_ORIGIN` must have **no trailing slash** and use `https://`. Do **not** set `VITE_SOCKET_URL` (single-origin Tailscale Funnel handles Socket.IO on the same host).

Keep your existing secret values in `.env` (must be isolated staging credentials):
- `MONGODB_URI` (must be an authenticated `mongodb+srv://...mongodb.net/` Atlas TLS URI with no path and no `tls`/`ssl`/`proxy` query params)
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_OUTBOX_ENCRYPTION_KEY` (3 distinct 64-char hex strings)
- `RAZORPAY_TEST_KEY_ID` (`rzp_test_*`), `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET`, `RAZORPAY_TEST_ACCOUNT_ID`, `ONLINE_TEST_MAX_AMOUNT_MINOR` (integer paise ≥ 100)
- `SMTP_HOST`, `SMTP_PORT` (`465` or `587`), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (private bucket: `product-images`)

## 3. One-Time Staging Setup (from a trusted shell)

```bash
# 1. Run DB migrations against campuscart_staging
npm run db:migrate

# 2. Provision closed-test admin (pass transiently — do not save in .env)
ADMIN_NAME="<Admin Name>" ADMIN_EMAIL="<admin@tcetmumbai.in>" ADMIN_INITIAL_PASSWORD="<strong-password>" npm run admin:provision
```

## 4. Deploy on Ubuntu

1. Clone the repo (or run `git pull` for updates), keep **one** container (workers and Socket.IO are in-process):
   ```bash
   git clone https://github.com/sanskruti28-sketch/Campuscart.git
   cd Campuscart
   # place your .env here
   chmod 600 .env
   docker compose up --build -d
   ```
   For later updates:
   ```bash
   git pull && docker compose up --build -d
   ```
2. Expose port `4000` over HTTPS via Tailscale Funnel:
   ```bash
   tailscale funnel --bg http://127.0.0.1:4000
   ```
3. Register Razorpay **TEST** webhook URL:
   ```text
   https://<node>.<tailnet>.ts.net/api/v1/webhooks/razorpay
   ```

## 5. Post-Deploy Checks
- `https://<node>.<tailnet>.ts.net/api/v1/health/ready` returns `{ "success": true, "data": { "status": "ready" } }`
- Unknown `/api/v1/...` returns JSON `404` (not SPA HTML)
- Login sets `__Secure-campuscart_rt` (`Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`)
- Socket.IO connects over WSS on same origin; foreign `Origin` is rejected
- Real Razorpay TEST webhook signature, Supabase private `product-images` access, and SMTP delivery pass
- Run `npm audit --audit-level=high` on an internet-connected machine before inviting testers
