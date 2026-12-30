# CAMPUS CART — Deployment and Environment

**Documentation file:** 14 / 15  
**Stack:** React/Vite/Tailwind, Node.js/Express, MongoDB Atlas/Mongoose, JWT/bcrypt, Socket.IO, Supabase Storage, Razorpay  
**Audience:** The single implementation agent building and testing the complete application

This is the operational handoff: reproducible development, environment isolation, secure configuration, deployment, workers, observability, backups and rollback. Implement the application's actual code and test requirements in Files 1–13. **All online payments remain Razorpay TEST MODE ONLY**, even when the rest of the application is hosted for a campus pilot.

## 1. Deployment decision and environment boundaries

**Proposed MVP topology:** one same-origin HTTPS application host; reverse proxy/static React build; a long-running single Node.js Express + Socket.IO process with durable worker loops; external MongoDB Atlas replica-set deployment and configured image/email/test-payment providers. Use an approved VM or managed long-running container host supporting WebSocket upgrade, stable egress and background jobs. No separate microservices, Redis or request-only/serverless worker dependency for initial implementation.

Specific hosting vendor, domain, region, capacity tier, Atlas plan, provider accounts, college email allowlist and campus policy are **not provided or approved**. The user-selected closed-test staging target is Vercel (static frontend), Render (single Node API/Socket.IO/worker service), MongoDB Atlas and Supabase Storage; the exact vendor setup is documented in §6.1. Campus-pilot hosting, domain, capacity, backup entitlement and admin MFA gate remain unapproved and blocked under DEP-11. Select after validating budget, privacy, egress, backups, availability and provider limitations. Avoid claiming free tiers support all required backups, private media or always-on jobs. Closed test/staging can proceed with isolated approved test credentials; campus rollout is a separate release decision. Availability is not high-availability with one app instance; record downtime/restart limits. Size and benchmark based on File 13 pilot targets, not a claimed capacity.

```mermaid
flowchart LR
    U[Student and admin browsers] -->|HTTPS and WSS| RP[Same-origin TLS reverse proxy]
    RP --> SPA[Vite-built static SPA]
    RP -->|API and Socket.IO| APP[Long-running Express + Socket.IO]
    APP --> DB[(MongoDB Atlas replica set)]
    APP --> W[Durable app workers]
    W --> DB
    APP --> CL[Supabase Storage private bucket]
    W --> SMTP[Approved email provider]
    W --> RZ[Razorpay TEST API]
    APP --> RZ
    RZ -->|Signed TEST webhook| RP
    CI[GitHub Actions approved release] --> RP
```

| Environment | Purpose and isolation |
| --- | --- |
| local | Vite dev proxy + local backend; separate dev DB/credentials or disposable replica set; controlled inbox/provider fixtures |
| ci | Disposable transaction-capable replica-set DB and synthetic users; test harness adapters; no real user data, no provider/live secrets on untrusted PRs |
| staging | Dedicated HTTPS host, separate Atlas DB/project permissions, approved Supabase Storage project with private `product-images` bucket, SMTP test inbox and actual Razorpay test account/webhook; full provider qualification |
| pilot | Approved campus-accessible host/DB/media/email and **TEST** Razorpay account only; proper admin access/college eligibility/retention policies; real protected functionality, no real online payments |

Keep environment-specific values, data, JWT signing keys, challenge encryption, provider credentials, webhook endpoints, media namespace and database identities segregated. Never connect staging/local/CI to the pilot DB or share session cookies across hostnames. Production build (`NODE_ENV=production`) affects runtime optimization, **not payment mode**. No live key generation, activation, switch, settlement, refund or payout path.

## 2. Repository, runtime and local setup

Use approved repository layout in Files 1–4; suggested conventional module layout if unspecified: frontend/ (React/Vite), backend/ (Express domain modules, worker code and adapters), tests/ (unit/integration/E2E fixtures), postman/, .github/workflows/. Root npm workspaces/scripts coordinate builds and test commands or equivalent. Keep one Git/GitHub repository, pin dependencies/lockfile, Node major/minor and package manager compatible with selected Vite/Mongoose/Socket.IO versions. Select maintained Node LTS, verify current support; do not pin arbitrary outdated version. Record runtime using version file/engine constraints and CI/container base image. Use non-root runtime and minimal dependencies.

### Local onboarding steps (implementation command contract)

1. Clone authorized private Git repository, install pinned Node LTS/npm and optional container tooling for disposable replica-set testing. Use Postman with sanitized environment.
2. From repo root, install locked dependencies. Create local backend.env (or runtime environment injection) and frontend env from tracked placeholder examples; never commit actual secrets. Set the approved local college email domain (`tcetmumbai.in` by default, configurable through `COLLEGE_EMAIL_DOMAINS`), development SMTP/inbox or test adapter, a Supabase Storage project with the private `product-images` bucket, Razorpay test-only settings.
3. Start/init a disposable transaction-capable MongoDB replica set for local integration (verify member addresses reachable from runner, initialized primary, actual transactions), or use approved isolated Atlas dev deployment. Do not run integration suite against standalone MongoDB or pilot database.
4. Run repeatable DB bootstrap/migrations, critical index verification and idempotent category seed. Provision approved local/test admin using restricted CLI (no default credentials); do not seed live/pilot user accounts or expose seed via HTTP.
5. Run backend and Vite frontend, verify liveness/readiness and same-origin API/socket proxy. Execute test suites from File 13; provider qualification requires HTTPS staging and actual test credentials.

```bash
# Proposed script names; implement and document actual root scripts.
npm ci
npm run db:local:up
npm run db:migrate
npm run db:verify
npm run db:seed:categories
npm run dev
npm run test:unit
npm run test:integration
npm run test:e2e
npm run build
```

Suggested local ports: Vite 5173, backend 4000, replica set on explicitly configured loopback/container ports. Frontend proxy forwards `/api/v1` preserving full path and `/socket.io` including upgrade; set APP_ORIGIN/API_ORIGIN to browser-facing dev host, configure backend exact Origin checks and local-only cookie behavior. Do not use Vite dev/preview server to serve deployed app. Destructive `db:test:reset` and synthetic seed only when explicit disposable DB prefix + test environment + scoped credential verified. Never expose admin provision/reset/worker fault injection remotely.

## 3. Environment variable inventory

Use tracked `.env.example` with placeholder names, safe nonsecret defaults and comments. Actual variables loaded from a validated config module; prefer host secret manager or protected injection, not environment files in Git/image. Fail startup on missing/invalid required config for deployed environment. For optional integrations, declare explicit feature readiness and safe failure state; staging/pilot completeness still requires all intended integrations configured/tested. Never allow silent fake backend, anonymous socket, public media or live payment fallback.

### 3.1 Backend application and security

| Variable | Example/default | Purpose / validation |
| --- | --- | --- |
| APP_ENV | local / ci / staging / pilot | Explicit isolation; no automatic mode from NODE_ENV |
| NODE_ENV | development / test / production | Runtime mode; independent of PAYMENT_MODE |
| PORT / BIND_HOST | 4000 / private interface or container bind | Internal app listener; public access only via approved proxy |
| APP_ORIGIN | approved browser-facing origin | Exact scheme/host/port, no wildcard; trusted email links |
| API_ORIGIN | same approved origin | Public API-facing origin, not a private container host |
| TRUST_PROXY_CIDRS | approved proxy network(s) | Validate real trusted hops only; don't trust arbitrary forwarded headers |
| MONGODB_URI | secret, blank placeholder | TLS configured, restricted DB credentials, correct environment |
| MONGODB_DB_NAME | campuscart_dev / campuscart_ci_... / campuscart_staging / campuscart_pilot | Explicit DB identity; guard reset/seed commands |
| COLLEGE_EMAIL_DOMAINS | comma-separated approved exact domains | Confirm with TCET policy owner, no guessed domains; test-only synthetic allowlist separately |
| JWT_ACCESS_SECRET / JWT_REFRESH_SECRET | independent random >=256-bit secrets | Separate HS256 keys, backend only, no same value or default |
| JWT_ISSUER | stable environment-specific issuer | Validate for both token kinds |
| JWT_ACCESS_AUDIENCE / JWT_REFRESH_AUDIENCE | campus-cart-api / campus-cart-refresh | Distinct pinned audiences and tokenUse as File 9 |
| SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY | project URL and backend-only keys for the private `product-images` bucket | Validate URL, keep the service-role key backend-only, and refuse incomplete storage configuration |
| AUTH_OUTBOX_ENCRYPTION_KEY / AUTH_OUTBOX_KEY_ID | secret / versioned key ID | Vetted authenticated encryption; rotate safely with existing challenge outbox |
| ACCESS_TTL_STUDENT_SECONDS / ACCESS_TTL_ADMIN_SECONDS | 600 / 300 | Short-lived access JWT bounded by session |
| SESSION_TTL_STUDENT_SECONDS / SESSION_TTL_ADMIN_SECONDS | 604800 / 28800 | Fixed absolute refresh session lifetime |
| REFRESH_RACE_WINDOW_SECONDS | 5 | Bounded previous-digest conflict, never replay token |
| EMAIL_VERIFICATION_TTL_SECONDS / PASSWORD_RESET_TTL_SECONDS | 1800 / 900 | Server-enforced single-use challenge expiry |
| BCRYPT_ROUNDS | initial 12, benchmark, >=10 | Async hashing, password byte limits and rate bounds |
| ADMIN_ACCESS_POLICY | closed_test / approved_mfa_gate | Operational boundary, reject campus rollout without approved enforced MFA gate; not client setting |
| LOG_LEVEL | info | Structured redacted logging, no secrets/debug PII |

Configure rate limits, maximum JSON/body sizes, password policy, listing/message limits, approved Terms/Privacy policy version and support contact centrally with File 7–9 defaults. Cookie policy fixed in File 9: deployed `__Secure-campuscart_rt`, HttpOnly, Secure, SameSite=Strict, host-only, Path=/api/v1/auth. Local HTTP exception only explicit localhost dev, separate cookie. Login/refresh/cookie logout require `X-CSRF-Protection: 1` and trusted Origin; all other protected endpoints Bearer JWT + server current session/role/object checks. No client config can weaken security or change admin/payment authorization.

### 3.2 Integrations, workers and limits

| Variable | Initial default / requirement |
| --- | --- |
| PAYMENT_MODE | **TEST**, only allowed value in all environments |
| RAZORPAY_TEST_KEY_ID | approved rzp_test_ key, backend and public-safe checkout projection only |
| RAZORPAY_TEST_KEY_SECRET | secret matching test key |
| RAZORPAY_TEST_WEBHOOK_SECRET | distinct environment-specific secure secret |
| RAZORPAY_TEST_ACCOUNT_ID | verified intended test account context |
| ONLINE_TEST_MIN_AMOUNT_MINOR | 100 (paise, verify provider rules) |
| ONLINE_TEST_MAX_AMOUNT_MINOR | approved test account limit, required; no invented value |
| RESERVATION_TTL_SECONDS | 900 (proposed) |
| PAYMENT_RECONCILIATION_GRACE_SECONDS | 60 (proposed; not extension of claim) |
| PAYMENT_PROVIDER_TIMEOUT_MS | 8000 |
| PAYMENT_WORKER_POLL_MS | 5000 |
| SOCKET_PATH | /socket.io |
| SOCKET_ALLOWED_ORIGINS | same approved frontend origin(s), exact |
| SOCKET_MAX_EVENT_BYTES | 16384 |
| Storage bucket (fixed configuration constant, not an env override) | `product-images`, private backend-only bucket | Direct anonymous/public access must be denied by bucket policy |
| MEDIA_DELIVERY_MODE | AUTHENTICATED_PROXY default; SIGNED_URL only if approved expiring private entitlement proven |
| MEDIA_MAX_IMAGE_BYTES / MEDIA_MAX_DECODED_PIXELS | 5242880 / 16000000; enforce decoded dimensions/format |
| SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD / SMTP_FROM | approved verified sender/provider, secret auth; TLS |
| SMTP_TLS_MODE | approved implicit TLS or required STARTTLS; no insecure fallback |
| OUTBOX_POLL_MS | 5000; bounded leased retry and dead-letter policy |
| WORKER_LEASE_SECONDS | initial 60, tune for bounded task length and renewal |
| WORKER_MAX_ATTEMPTS | initial 10 for normal outbox, provider-specific rules in File 10/11 |
| SHUTDOWN_GRACE_SECONDS | initial 30, configure host termination grace accordingly |

Prefer typed startup config schema: reject invalid integers, empty placeholders, inappropriate origins/TLS, equal signing keys, unsupported media mode, non-test Razorpay settings or ambiguous DB identity. Verify key prefix **and** actual account/matching test secret/provider capability; secret string alone may not reveal mode. No generic live credentials names or runtime live toggle. Ensure provider calls only approved endpoints/SDK configured for intended environment. Worker controls are internal/operational only; no public debug or replay endpoints.

### 3.3 Frontend (public build values only)

The client uses relative `/api/v1/...` requests and the default `/socket.io` path. The only optional frontend build setting is the direct Socket.IO origin for a split-origin deployment:

```dotenv
# Optional public build-time setting for split-origin deployments only (non-secret)
VITE_SOCKET_URL=
```

Leave `VITE_SOCKET_URL` empty for local Vite proxy or single-origin Express serving. In the Vercel + Render topology set it in the Vercel project's Production environment to the Render HTTPS origin (for example `https://campus-cart-api.onrender.com`) and redeploy so the static bundle is rebuilt. All VITE-prefixed values are public build output. Never put VITE_ database URI, JWT keys, email/Supabase secret or Razorpay secret/webhook secret. TEST checkout public key is returned by the authorized API. Build-time values cannot control backend permissions or activate live payment. Do not put payment or auth secrets in container build args, source maps, logs or exported Postman env.

### 3.4 Secret rotation and configuration changes

Use least-privileged runtime identity and secure secret manager; make .gitignore cover local env files (except example), credentials, DB dumps and test traces. Protect GitHub workflow environment access. Do not print env or URI to logs, error page, telemetry/command transcripts. Key rotation: keep approved versioned keyrings where needed for bounded token/challenge/webhook retries; old refresh/access secrets compromised means revoke affected sessions immediately; keep encryption keys safely under approved retention only to decrypt valid outbox. Rotate separate test webhook secret respecting provider's older signed retry policy; never accept a live key. If leaked, remove from source/history using authorized incident process, rotate/revoke, requalify and audit. Changes require config validation, smoke and rollback plan.

## 4. MongoDB Atlas provisioning and database operations

1. Create approved Atlas project/deployment supporting multi-document transactions (replica set) in chosen compliant region. Separate staging/pilot credentials and ideally projects/environments; least privilege data user scoped to application DB. Restrict operator/migration/backup privileges separately; Atlas console accounts are distinct from app users/admins.
2. Restrict Atlas IP access list to approved stable app/worker egress and authorized operational sources, or approved private network where plan supports. Do not use broad world-open ingress (0.0.0.0/0) for pilot. If host has no stable egress or plan/private network constraints conflict, choose viable approved architecture; don't weaken network controls to make connectivity work.
3. Enable TLS certificate validation, secure DB connection strings and credentials, necessary private/approved outbound DNS and provider connectivity, pool/timeouts configured for runtime capacity. Verify application service account can perform required DB operations but not administrative backup/cluster operations. No public direct browser-to-Atlas access.
4. Bootstrap via explicit versioned migration/seed command with suitable isolated credentials. Use migration version ledger and one guarded migration execution per environment (deployment job; not every replica racing). Disable destructive auto-sync of indexes in deployed process. Verify expected schema/version and named critical indexes before ready: normalized email, session/challenge, one active claim + one completed sale per listing, one accepted payment per order, provider IDs, webhook event, chat sequence and retry keys, wishlist/conversation and outbox/idempotency dedupe. Keep File 7 schema/refinements consistent.
5. Add new index/data migration safely: inspect preexisting duplicate/conflicting records and report review, never silently delete orders/payment evidence. Apply backward-compatible expand/migrate/contract strategy, validate index creation, test actual old→new schema and rollback compatibility in staging. Back up before consequential migration. For breaking change with risk, require approved downtime/migration and tested restore plan.
6. Seed taxonomy idempotently; no fixture users, fake listings, test analytics or fake payment results in actual pilot dataset. Admin provision via separately authorized one-time CLI/process with reviewed identity, secure password setup, audit and no default credentials. File 9 policy requires real approved admin MFA/access control before campus-wide use; test admin account is not deployment approval.

## 5. Provider setup and readiness

### 5.1 Razorpay — always TEST

Approved owner configures intended test account and test keys, authorized capture settings, HTTPS signed test webhook at `https://<approved-host>/api/v1/webhooks/razorpay`. Subscribe required File 10 events. Key secret and webhook secret separate; verify test account context with genuine test checkout and signed webhook; no assumption ordinary checkout splits merchant funds. In local/CI use signed synthetic fixtures and controlled adapters only; actual provider delivery via approved staging HTTPS reachable endpoint. Do not use third-party public inbox/tunnel without approval. Separate test endpoints/secrets per environment, account/provider receipt context segregated.

The app fails invalid payment config rather than choosing live. A healthy app can display degraded payment availability during transient test-provider outage while protecting existing claims, offline flow and durable reconciliation. No fake checkout response, no actual charge, no automatic settlement/refund/payout API, no live key stored anywhere. Deployment label ("production" host) never activates real money. Existing late/pending test orders reconciled through File 10, not cancelled en masse.

### 5.2 Supabase Storage

Create/select an approved Supabase project and a private bucket named `product-images`. Supply the project URL, anon key and backend-only service-role key through environment secrets; never expose the service-role key to Vite or browser responses. Keep bucket policies and configuration such that anonymous/public object URLs are inaccessible; all image reads go through the backend-authorized `/api/v1/media/...` proxy. Use backend upload, lookup, download and removal with `upsert: false`, generated `users/<actorId>/<objectId>` paths and re-encoded WebP bytes only. Validate max upload/decode, timeouts and dimensions, and confirm a backup/retention plan for referenced assets. Test actual authorized image rendering and direct-object access denial. Provider access missing or plan limitations mean media qualification is BLOCKED: preserve drafts and present a safe error rather than making the bucket public.

### 5.3 Email and college identity

Approve actual TCET student-only mailbox domains/eligibility and authorized sender. Configure SMTP transport with proper TLS and verified domain/sender SPF/DKIM/DMARC as applicable; use controlled test inbox/sender in staging. Test actual verification, password reset, credential-change notices and worker recovery. Do not use personal email credentials, spoof college sender or guess domain. Verification doesn't prove enrollment if alumni/faculty share domain; require approved eligibility rule. Email outage queues retry/resend; never auto-verify student.

## 6. Build, reverse proxy and runtime

Build immutable release artifact from tested commit: npm ci, required code tests/lint, Vite build (dist), backend compiled/runtime production dependencies, pinned non-root image/process supervisor or equivalent managed service. Package exact commit/release ID and migration version. Prefer multi-stage build if containerized; no .env, developer data, admin seeds, source maps with secrets or credentials copied. Keep previous known-good release. Deploy static assets and API as compatible version pair.

Routes at same-origin HTTPS edge:

| Routing | Behavior |
| --- | --- |
| /assets/... | Hashed built static files, appropriate immutable cache |
| / and SPA deep links | static index fallback for frontend routes only; index revalidate/no long cache |
| /api/v1/... | Forward intact to internal Express; JSON/errors never rewrite as HTML SPA; protected responses no-store |
| /api/v1/webhooks/razorpay | Forward original signed request body unchanged (no parse/re-serialize); route-specific body limit, preserve signature/event headers |
| /api/v1/media/... | Authorized protected stream; private/no-store, bounded proxy/body |
| /socket.io/... | Support WebSocket upgrade + polling, HTTP/1.1 where applicable, connection/read timeouts > configured Socket.IO heartbeat sum |
| /api/v1/health/live and /ready | Minimal status only; internal detailed readiness/metrics restricted |

Use approved TLS certificate, renewal monitoring, secure protocol config, HSTS after correct TLS setup, CSP tested for approved Razorpay Test Checkout/Supabase Storage/socket resources (Files 9–11); no arbitrary wildcard or insecure workaround. Reverse proxy strips untrusted identity/forwarded headers and sets trusted Host/protocol/client IP at known hop; backend trust proxy matches exact topology. Block direct public backend port; private app network and restricted operator access. Configure HTTPS redirect, per-route payload bounds (5 MB image + multipart overhead, smaller JSON and 256 KB raw webhook as Files 10–11), timeouts/rate limits without preventing legitimate retries. Proxy handles exact origins; no public cache for private API, images or auth.

Example routing logic (illustrative Nginx-style skeleton, not certificate/production-ready full config):

```nginx
# Configure TLS, upstream and allowed host separately.
# In approved HTTPS server block:
location /api/v1/ {
    proxy_pass http://app_backend;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
location /socket.io/ {
    proxy_pass http://app_backend;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 75s;
}
location / {
    try_files $uri $uri/ /index.html;
}
```

Define approved upstream, static root, $connection_upgrade map, TLS and header/body/cache policies in actual deployment config. 75s is initial timeout; adjust to actual pingInterval + pingTimeout and proxy/host idle limits. Webhook exact path should get smaller raw limit per File 10, proxy must not alter body. Test no SPA fallback for unknown API ID, proper deep links, refresh cookie, raw webhook signature, binary media and WSS/reconnect across edge. If using managed hosting equivalents, same obligations apply.

### 6.1 Closed-test staging target: Vercel frontend + Render backend

This repository includes committed deployment configuration for the chosen closed-test staging topology. It is prepared configuration, **not evidence that a deployment already exists or that post-deploy checks have passed**: no Vercel or Render account authorization/tokens and no Git remote were available when these artifacts were authored.

| Artifact | Purpose |
| --- | --- |
| `vercel.json` | Vercel project root configuration: installs pinned lockfile deps, builds `client/dist`, rewrites `/api/v1/*` to the Render service, provides SPA fallback for non-API routes, sets immutable cache for `/assets/*` and mirrors the Express security headers/CSP. |
| `render.yaml` | Render Blueprint for one Node web service (`campus-cart-api`) running `node server/src/server.js`, readiness path `/api/v1/health/ready`, fixed `APP_ENV=staging`, `PAYMENT_MODE=TEST`, `ADMIN_ACCESS_POLICY=closed_test`, `MONGODB_DB_NAME=campuscart_staging`, `COLLEGE_EMAIL_DOMAINS=tcetmumbai.in`, and secret placeholders (`sync: false`) for all credentials. |
| `VITE_SOCKET_URL` *(env)* | Optional public frontend build setting for split-origin deployments only; leave unset for single-origin serving. No backend secret belongs in Vercel or Vite env. |

**Required pre-deploy edits and settings:**

1. Deploy the **repository root** as the Vercel project so `vercel.json` is automatically applied (`npm ci`, `npm run build`, output `client/dist`). Do not point the Vercel Root Directory at `client` unless `vercel.json` is moved there and the install/build/output paths are adjusted.
2. Create the Render Blueprint from `render.yaml`. Keep **one** instance: durable outbox workers, reservation expiry and reconciliation run in-process, and Socket.IO is in-memory; multiple instances require a shared adapter, distributed workers and cross-instance qualification first.
3. Supply every Render `sync: false` variable from a secret manager: `APP_ORIGIN`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_OUTBOX_ENCRYPTION_KEY` (independent 64-char hex values), SMTP credentials/sender, Supabase URL/anon/service-role keys (private `product-images` bucket), and Razorpay TEST key ID/secret/webhook secret/account ID plus approved `ONLINE_TEST_MAX_AMOUNT_MINOR`. Never commit these values or paste them into Vercel client variables.
4. Set `APP_ORIGIN` to the exact Vercel Production origin (`https://<vercel-production-host>`, no trailing slash, no path). Vercel rewrite requests carry that browser `Origin`, which must match both the auth CSRF check and Socket.IO `allowRequest`/CORS exact-origin validation.
5. Replace every `REPLACE-WITH-RENDER-SERVICE` placeholder in `vercel.json` (the two rewrite destinations for `/api/v1/*` and `/api/*`, plus the two CSP `connect-src` origins) with the actual Render service host, e.g. `https://campus-cart-api.onrender.com`; keep `https://` for the rewrite and include both `https://` and `wss://` in CSP `connect-src`. The `/api/(.*)` rewrite proxies all `/api/v1/*` requests (and lets unknown API paths reach Express for a JSON 404); only remaining non-file paths fall back to `/index.html`.
6. In the Vercel Production environment set `VITE_SOCKET_URL=https://<render-service>.onrender.com` (no trailing slash, same host as the CSP entries) and trigger a new deployment so the client builds with it. Socket.IO connects directly to Render because Vercel rewrites do not proxy WebSocket upgrades. Only the production Vercel origin is allowed; do not use preview origins for session-dependent testing unless `APP_ORIGIN` is updated deliberately.
7. Against the isolated `campuscart_staging` Atlas database, run the guarded migration once (`npm run db:migrate`) from a trusted operator environment with staging DB credentials and required variables, then provision the closed-test admin via the restricted one-off CLI (`npm run admin:provision` with transient `ADMIN_*` env). Do not run migrations from the browser or every instance startup, and do not use the development database for staging.
8. Register the Razorpay TEST webhook URL at the public Vercel origin: `https://<vercel-production-host>/api/v1/webhooks/razorpay`. The Vercel API rewrite must preserve the raw request bytes and signature headers; verify with a real TEST webhook delivery after deployment before calling DEP-06 qualified.

**Traffic and security contract:** browser API calls stay same-origin on the Vercel host and are proxied to Render, so the refresh cookie (`__Secure-campuscart_rt`; `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`) is received and stored on the Vercel host. The rewritten API response must keep `Set-Cookie` intact, and auth CSRF checks compare the browser `Origin` with `APP_ORIGIN` (the Vercel origin). Vercel serves the SPA and static assets with the security headers from `vercel.json`; Render serves `/api/v1/health/live`, `/api/v1/health/ready`, API/webhook routes and sets its own CSP/HSTS through Helmet with staging trusted-proxy handling. Vercel free/scale-to-zero style behavior may cold-start or limit availability; closed-test evaluation must not claim always-on capacity or production SLA.

**Post-deploy verification checklist (none of these are claimed as done until executed against the real URLs):**

- `https://<vercel-host>/` loads, `/browse` and a deep link such as `/login` return the SPA, and `/assets/*` returns immutable cache headers; no backend secret appears in built JS/source maps.
- `https://<render-service>.onrender.com/api/v1/health/ready` and the same path through the Vercel origin return `{status:"ready"}`; an unknown `/api/v1/...` path returns JSON 404 (not SPA HTML); `/api/v1/webhooks/razorpay` preserves raw body/signature.
- Login on the Vercel origin sets `__Secure-campuscart_rt` for the Vercel host with `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`; refresh, logout, and CSRF rejection of wrong origins behave correctly.
- Socket.IO from the Vercel page connects directly to the Render host over WSS and real-time messages/notifications arrive; a foreign Origin is rejected.
- Actual Razorpay TEST checkout/webhook delivery, Supabase private bucket upload/read/direct-access denial, and SMTP verification/reset delivery are exercised in staging (DEP-06 remains BLOCKED until these pass).

### 6.2 Alternative closed-test target: Ubuntu Docker + GHCR + Tailscale Funnel

For a single bare-metal Ubuntu host running Docker Compose behind Tailscale Funnel, the repository also includes a single-origin container workflow that serves the built SPA, `/api/v1/*`, Socket.IO, and in-process workers from one Node process:

| Artifact | Purpose |
| --- | --- |
| `Dockerfile` | Multi-stage build producing `client/dist` and running `node server/src/server.js` as non-root `node` on port `4000` with `SERVE_STATIC=/app/client/dist`. |
| `.github/workflows/docker-publish.yml` | Builds the root `Dockerfile` on pushes to `main` (and `workflow_dispatch`) and pushes `sha-<short>` and `main` tags to `ghcr.io/<owner>/<repo>`. |
| `docker-compose.yml` | Pulls the GHCR image, binds strictly to host loopback (`127.0.0.1:4000:4000`), loads private `.env`, checks `/api/v1/health/ready`, and rotates JSON logs (`10m` x `5`). |

**Required host setup and checks:**

1. Keep `.env` next to `docker-compose.yml` with `chmod 600` (never commit it). Set `APP_ENV=staging` (so the container binds `0.0.0.0:4000` behind Docker's `127.0.0.1:4000:4000` host binding), `PAYMENT_MODE=TEST`, `TRUST_PROXY_HOPS=1`, `APP_ORIGIN=https://<node>.<tailnet>.ts.net` (no trailing slash), and all required Atlas/JWT/SMTP/Supabase/Razorpay TEST variables. Do **not** set `VITE_SOCKET_URL`: Socket.IO connects same-origin through Funnel.
2. Replace `REPLACE-WITH-GITHUB-OWNER/campus-cart` in `docker-compose.yml` (or export `CAMPUS_CART_IMAGE`) with the actual GHCR image path, keep **one** replica, start with `docker compose pull && docker compose up -d`, and expose locally via `tailscale funnel --bg http://127.0.0.1:4000`.
3. Run `npm run db:migrate` and `npm run admin:provision` once against `campuscart_staging` from a trusted operator shell before testing, and register `https://<node>.<tailnet>.ts.net/api/v1/webhooks/razorpay` in Razorpay TEST mode.
4. Keep `DEP-06` blocked until live staging checks confirm HTTPS Funnel reachability, `__Secure-campuscart_rt` cookies, WSS Socket.IO connect/foreign-origin rejection, raw Razorpay TEST webhook signature verification, Supabase private `product-images` access, and SMTP delivery.

### Admin campus deployment gate

Password+JWT-only closed test environment is not authorization to deploy privileged access to real campus users. Require approved MFA for admin or an approved MFA-enforced access architecture. If using identity-aware proxy, protect backend privileged APIs/evidence and issuance/use of privileged sessions, not just /admin SPA page; verify trusted authenticated assertions server-side, restrict backend network and strip spoofed identity headers. No simple client toggle to bypass. Test direct API access/expired MFA/revocation as part of File 9/13. If this arrangement or college policy missing, keep deployment restricted to authorized closed testing; record blocker explicitly.

## 7. Startup, workers and graceful restart

### Startup sequence

1. Validate complete environment, secure origins, isolation, required keys, paymentMode TEST, approved admin access policy and required config. Refuse improper deployed settings. No secret printed in failure logs.
2. Connect DB, verify current schema/migration ledger and critical named indexes. No destructive migration on every app start. If DB or critical config/index check fails, readiness 503; no protected business writes.
3. Initialize Express + Socket.IO, raw Razorpay webhook route before global JSON parser, authentication/authorization/rate/error validators, protected media adapter and provider clients. Configure proper TLS/known origin. Start workers after DB/readiness; health liveness minimal process state, readiness DB/schema/startup readiness. Provider temporary outage separately reflected as per-feature readiness/degraded status and operator metrics; do not make entire healthy offline/browse flow unavailable unnecessarily or pretend provider success.
4. Open approved traffic after readiness passes. Run smoke and verify test-only display/providers from actual candidate. Fail closed on missing required provider config for completed integrated deployment; no fake alternative.

### Worker processes

| Worker | Responsibility / safety |
| --- | --- |
| Reservation expiry/closure | Scan indexed due Order states, establish close intent, reconcile provider before safe release, never TTL-delete history |
| Checkout reconciliation | Recover CREATING/UNCERTAIN/stale operations by trusted receipt, lease/fence; no blind duplicate create |
| Verified webhook inbox | Claim durable verified event, fetch trusted facts, idempotently apply; retry/dead-letter/review |
| Outbox events | Create deduped notifications, post-commit socket emissions, encrypted challenge email delivery and media cleanup tasks |
| Media/operational cleanup | Resolve orphan upload, respect retained asset references, restricted deletion and retry |
| Integrity checks | Flag inconsistent listing/order claims, accepted attempts, worker backlogs; review, no blanket overwrite |

Use DB-backed guarded leases/fence tokens, retry backoff/jitter, attempt counts and stable business keys per Files 7/10/11. For initial single process, worker loops can run with same app supervisor; never depend on one browser request, cron in SPA or volatile memory to expire/capture/notify. Prevent overlapping local job ticks and handle stale leases on restart. Run external calls outside MongoDB transactions. Future separate worker processes require coordination and correct socket broadcast adapter, not silently dropped events. Scaling to multiple application instances requires approved shared adapter, sticky polling routing as applicable, distributed rate limits and revocation; qualify cross-instance tests first.

### Graceful restart

On SIGTERM or deployment drain: readiness false, stop new protected writes/worker leases, stop accepting connections, close socket connections so clients reconnect, let bounded in-flight requests and DB transactions finish, handle webhook ingress only if it can persist durable event (otherwise return retryable non-2xx), release/expire recoverable leases safely and close DB connection. Host termination grace larger than process budget and bounded provider timeout. Avoid marking pending provider operation failed without trusted result. Crash/restart doesn't erase MongoDB outbox, session, reservation or payment state; re-run reconciliation, clients refetch message/order/notifications from REST. Test restart and interrupted critical operations.

## 8. Git/GitHub CI/CD and deployment workflow

Use private authorized repo, protected branches and reviewed changes (single implementing agent may produce code, user/operator approves actual deployment). Pin dependency lockfile and reviewed CI actions; least GitHub token privilege, no deployment secrets in untrusted PR context. Use restricted environments/protection rules where supported, manual approved release if plan unavailable; do not bypass safeguards. Store actual test/staging/pilot secret sets separately. File 13 tests determine readiness.

```mermaid
flowchart TD
    A[Feature branch and PR] --> B[Lockfile install, lint, scan, unit/component]
    B --> C[Real replica-set integration and critical races]
    C --> D[Browser tests and build]
    D --> E[Versioned immutable candidate]
    E --> F[Deploy approved staging config]
    F --> G[Actual test provider qualification and restore/smoke]
    G --> H{All QA and college/security prerequisites met?}
    H -->|No| I[Block release and report defect]
    H -->|Yes| J[Explicit approval for campus pilot]
    J --> K[Backup and migration checks]
    K --> L[Deploy tested candidate with TEST mode]
    L --> M[Readiness and health smoke]
    M --> N{Healthy and consistent?}
    N -->|Yes| O[Monitor and record release]
    N -->|No| P[Contain and rollback/reconcile]
```

1. PR pipeline: lint/static scans, dependency+secret scan, unit/component, transaction-capable DB integration including race/security, browser smoke, reproducible build. Main candidate pipeline full File 13 suites, coverage/trace manifest of 111 checks. Failed/blocked P0/P1 or missing necessary provider qualification cannot be reported complete.
2. Tag/identify release by commit SHA, artifact digest, config/migration version and test evidence. Test actual candidate staging using separate env, credentials, host/TLS, real Razorpay TEST order/actual webhook, actual protected media/email, Socket.IO reconnect, offline workflow and admin functions. Run post-deploy smoke/restart/restore/metrics. No promotion of different untested build/version.
3. Explicit owner review of rollout scope, user eligibility, policy, approved admin MFA/access control, hosting/provider costs/support/retention, actual File 13 evidence and unresolved limitations. Reserve pilot deploy permission; hosting deployment not permission to turn on live payments or access real student data before approval.
4. Maintenance release: backup/critical data check, test migration compatibility, drain old instance, apply authorized migration/bootstrap once, deploy immutable artifact using protected config, verify health and smoke before traffic. Pin previous compatible artifact for rollback. Consider maintenance window for single instance. Do not start duplicate worker deployments blindly.
5. Post-release synthetic smoke via approved test-only actors/data, not real student fixture spam: health, signup/verify, listing visibility, private media, socket/chat, order reservation/expiry, test-mode config and one authorized test provider check where appropriate, audit/no duplicate effects and worker status. Check dashboards real counts, response headers, proxy/cookie and error handling. Reconcile and remove synthetic records only via approved test data procedure; never destructively reset pilot DB.

## 9. Monitoring, incident response and support

Log structured JSON with timestamp UTC, severity, service/release ID, request/correlation ID, safe route/status/latency, authorized actor/target IDs and error/sanitized codes. Preserve redacted immutable audit records per File 12. Exclude credentials, Cookie/Authorization, challenge URLs, private chat, full emails/phone, signed asset URL, raw webhook/provider data. No public logs/metrics/stack traces; use restricted operator observability.

| Signal | Initial alert / operator action |
| --- | --- |
| API readiness, unexpected 5xx, latency | Failed health/abnormal rate; review deployment/config/DB/network; report measured File 13 budgets |
| DB connectivity/pool/storage, slow queries/indexes | Resource pressure or missing critical index: limit load, investigate, restore correct config; no unguarded writes |
| Reservation inconsistency/expiry backlog | Flag conflicting claim/state or stuck review; use File 10 guarded close/reconciliation, never bulk release |
| Test provider errors, invalid signature spikes, UNCERTAIN checkout | Verify test config/webhook health and trusted mappings; stop affected checkout if unsafe; preserve evidence |
| Verified webhook inbox lag/dead letters | Recover leases/retry/review, no fake processed state or replays with wrong data |
| Outbox/email/temp-fail/backlog | Bounded retry, authorized delivery investigation; no verification bypass or unencrypted token logs |
| Media errors/orphans/auth denials | Validate authenticated asset metadata/config, recover cleanup safely, no public URL workaround |
| Socket connects/revocations/recovery/lag | Recheck proxy heartbeat/worker/permissions, REST catch-up and stale-session blocks |
| Security failures/replay/auth abuse | Rate-limit, investigate, revoke/rotate impacted sessions/keys, restrict affected access |
| TLS expiry, backups, release history | Renew cert, verify backup success/restore drill, contain missed backups and review rollout |

Define alert thresholds using staged measured baseline and File 13 targets, on-call owner and approved contact/support channel before pilot. Initial test-only operating goal: alert critical auth/claim/live-mode mismatch immediately; warn if verified inbox/outbox oldest pending > 60s or active expiry review > 5 min (tune and distinguish expected provider uncertainty); report dead letters for review. Do not claim continuous support/emergency response without staffed plan.

Incident flow: detect, identify affected scope and release IDs, stop unsafe operations or restrict access, preserve provider/order/audit evidence and DB backup, investigate rollback/reconciliation, rotate/revoke leaked credentials, verify invariants and notify authorized stakeholders under approved campus/privacy process. Do not blindly mark paid, delete evidence, clear all reservations or expose secrets to ordinary admin. External test status evidence may arrive during outage; process only verified trusted events after recovery.

## 10. Backup, restore and rollback

**Proposed pilot objectives (require approval and actual drill):** recovery point objective (RPO) ≤ 1 hour, recovery time objective (RTO) ≤ 4 hours. Targets are not measured guarantees; confirm Atlas plan/region supports suitable backups/snapshots/PITR or approve alternative consistent schedule. A daily-only snapshot does not meet 1-hour RPO. Cloud provider entitlement and retention/costs must be reviewed; closed test fixtures can be disposable but actual pilot data cannot.

### Backup policy

- Configure Atlas managed consistent backup/point-in-time recovery where available or explicitly approved encrypted consistent alternative meeting target. Verify actual restore capability and frequency, alert missed backups. Suggested approved baseline retention 7 days short-term/30 days recovery subject to institution privacy/dispute/operational policy; do not infer legal retention or store unlimited unnecessarily. Snapshot/backup before consequential migration. Restrict backup identity and encryption keys, no public dump or copied real data in developer/CI.
- Store migration ledger/version, release/config schema metadata (not secrets), and protect encrypted key references separately. Include DB orders, claims, payment inbox/attempts/outbox, reports/audit/chat and auth metadata in consistent restore. Revoke restored sessions/challenges as needed so stale backups don't revive tokens; encrypted challenge/outbox key recovery protected, obsolete challenge deliveries suppressed.
- External side effects (emails sent, Razorpay test events, Supabase Storage removals) aren't rolled back by DB restore.

### Restore drill (isolated first)

1. Select approved backup timestamp and matching compatible app/schema version; stop unsafe writes in incident, preserve current DB/evidence snapshot and verified event/receipt references if available. Restore to **isolated target**, not overwrite running pilot by default.
2. Ensure isolated environment cannot send real emails, delete upstream assets or create checkout/provider side effects (test controlled adapters or disabled outbound worker during drill). Verify database integrity, counts, migration ledger, required indexes, user/order/listing refs, unique claims/completed sale/accepted payment, chat sequences/read cursor, audit/report and retained asset metadata.
3. Replay or reconcile verified events after backup time against authoritative test provider evidence using trusted mapping/receipts. Missing local mapping/order or captured attempts after backup become review; never recreate an order from raw webhook or allow another buyer's claim to be overwritten. Review lost local offline/handoff/notification events with authorized operators rather than fabricate reconstruction.
4. In real approved restore, revoke/revalidate stale restored sessions/auth challenges, suppress expired email events and dedupe older notification replay. Resume worker leases under fencing; recheck claims/reservations/close intents, test mode, protected media. Run File 13 smoke and integrity tests before controlled traffic cutover.
5. Record actual backup point, restore start/end, observed RPO/RTO, missing data/assets/inbox exceptions, test results and approvals. If targets unmet, adjust plan or restrict rollout. Test restore before initial pilot and after significant migration/backup configuration change; proposed regular monthly drill with authorized schedule.

### Rollback procedure

- Trigger: P0/P1, failed readiness, false order/payment transition, access/privacy issue, critical integration outage or migration defect. Stop unsafe traffic/actions, preserve history, set readiness false or maintenance, keep webhook durable acceptance when safe (retryable failure otherwise). Record incident/release/version and DB state.
- Roll application/static pair back to previous tested artifact with compatible migration schema and secure config; never restore previous live mode, insecure origins, expired keys or bypass MFA. If migration incompatible, use preapproved safe forward fix or tested data recovery plan, not arbitrary destructive down migration.
- A code rollback does not roll back MongoDB history, external simulated captures, email or Supabase Storage operations. Reconcile in-flight/late test payments using trusted provider mapping, verify claims and outbox/notification dedupe. Never auto-refund, delete paid/accepted evidence or repeat provider creates to "undo" release.
- Approve DB rollback/restore only under documented incident decision with current snapshot/evidence, assess data-loss scope and reconcile as above. Validate critical indexes and smoke, rerun impacted tests, monitor after controlled reopening. Record actual action/outcome and user/operator-facing limitations.

## 11. Deployment handoff and acceptance

| ID | Verification / release gate |
| --- | --- |
| DEP-01 | Clean checkout with pinned runtime and lockfile starts local replica set, actual indexes/seeds and API/SPA/socket through proxy; no default admin or destructive pilot command |
| DEP-02 | Separate dev/CI/staging/pilot data/credentials/hosts; no secrets in Git/Vite bundle/CI artifacts |
| DEP-03 | Required config validation; live/missing/wrong test config cannot launch actual payment; provider outage safe feature degradation |
| DEP-04 | Restricted Atlas users and network/TLS, transaction capability, versioned idempotent bootstrap and migration/rollback rehearsal |
| DEP-05 | Same-origin HTTPS, secure cookie/CSRF/CORS, deep links, no API SPA rewrite, raw signature preserved and WSS/polling heartbeat works |
| DEP-06 | Actual staging Razorpay test success/failure/webhook + private Supabase Storage bucket `product-images` + approved SMTP qualification; no real money, public private image or verification bypass |
| DEP-07 | Graceful and crash restart during checkout/expiry/webhook/outbox/message; durable recovery and no double claim or lost state |
| DEP-08 | CI full File 13 evidence + 111-ID manifest, build/artifact identity, approved staging promotion and restricted environment secrets |
| DEP-09 | Protected monitoring/alerts, redacted logs, actionable dead-letter/integrity review, no arbitrary debug/replay |
| DEP-10 | Verified backup frequency/retention and isolated restore drill incl assets/session revocation/late test reconciliation; measured RPO/RTO; rollback exercise |
| DEP-11 | Confirmed college eligibility/domain, moderation/privacy/support policy, approved admin MFA gate and rollout authorization for campus users |
| DEP-12 | Post-release actual smoke and status/evidence recorded, test-mode labels unchanged, offline flow works and operator can safely contain failure |

Deliver implementation repo with reproducible commands, placeholder env examples, deployment artifacts/config, actual migration and provision commands, CI workflow, Postman collection, tested runbook, test results and operator-approved configuration references. No credentials in handoff. This file is a deployment specification, **not evidence a host or account has already been configured or tests run**. Missing owner approval, required provider account, capacity/backup entitlement or admin gate blocks a complete campus rollout; disclose exact blocker. Until then restrict to local/staging closed test and keep all online payments simulated.

## 12. Official technical references

- [Node.js release support](https://nodejs.org/en/about/previous-releases)
- [Vite — Environment Variables and Modes](https://vite.dev/guide/env-and-mode)
- [Vite — Static Deployment](https://vite.dev/guide/static-deploy.html)
- [MongoDB Atlas — Connect to a Cluster](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/)
- [MongoDB Atlas — IP Access List](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
- [MongoDB Atlas — Back Up Your Cluster](https://www.mongodb.com/docs/atlas/backup/cloud-backup/overview/)
- [Socket.IO — Behind a Reverse Proxy](https://socket.io/docs/v4/reverse-proxy/)
- [Express — Health Checks and Graceful Shutdown](https://expressjs.com/en/advanced/healthcheck-graceful-shutdown/)
- [GitHub Actions — Manage Deployment Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
- [Razorpay — Validate and Test Webhooks](https://razorpay.com/docs/webhooks/validate-test/)
- [Supabase Storage — Buckets and Access Control](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Supabase Storage — JavaScript Upload](https://supabase.com/docs/reference/javascript/storage-from-upload)
