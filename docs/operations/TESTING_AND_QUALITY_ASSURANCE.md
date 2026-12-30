# CAMPUS CART — Testing and Quality Assurance

**Documentation file:** 13 / 15  
**Audience:** The single implementation agent responsible for building and testing the full MERN application  
**Scope:** Automated and manual verification, realistic integration environments, concurrency/security/failure testing, traceability, and release gates

The deliverable is a working college-exclusive marketplace, not a frontend prototype. Test real React screens, Express routes, MongoDB/Mongoose persistence, JWT/bcrypt auth, moderation, order state, persistent Socket.IO chat, protected Supabase Storage assets, email delivery and Razorpay **TEST MODE ONLY**. Files 6–12 contain binding acceptance criteria; this document coordinates execution and adds cross-cutting QA gates without replacing those criteria.

## 1. Quality strategy and traceability

Test correctness at the cheapest appropriate layer and repeat high-risk integrated journeys end-to-end. A passing UI test with mocked backend does not demonstrate actual checkout, permissions, persistence or moderation. A passing provider signature unit test does not demonstrate genuine test checkout/webhook delivery.

| Layer | Recommended tools (implementation choice) | Primary verification |
| --- | --- | --- |
| Static/build | ESLint, type checking if TypeScript selected, formatter check, dependency and secret scan, Vite build | Invalid code, unsafe configuration, accidental secrets and build regression |
| Unit | Vitest; isolated deterministic dependencies | Validation, money parsing, auth/HMAC, role/transition rules, retry calculations, reducers/serializers |
| Component | Vitest + React Testing Library | Accessible interactions, forms, input validation, loading/error/processing/disconnected states |
| API + DB integration | Vitest, Supertest, actual transaction-capable MongoDB and Mongoose models | HTTP contract, authorization, indexes, atomicity, persistence, concurrency, durable worker effects |
| Realtime/integration | socket.io-client, real test server, controlled provider adapters/fixtures | Message ordering/retry/reconnect, worker leases, raw webhook/authenticated media behavior |
| Browser E2E | Playwright, distinct browser contexts for actors | Actual student/admin journeys via real app/API/DB, mobile/desktop layout and accessible behavior |
| Provider-integrated | Approved Razorpay Test Mode account/webhook endpoint, Supabase Storage test project with private product-images bucket, approved SMTP inbox | Actual sandbox/provider operations, not mock success |
| Exploratory/UAT | Postman collection + manual browser/device checks | Workflow intuition, boundary/error paths, admin reviewer and student pilot acceptance |
| Reliability/performance | k6 or equivalent authorized local/staging load harness; metrics, query plans | Race, outage, load bounds, latency, reconnection and recovery |

These libraries are proposed, not preinstalled/tested. Choose compatible pinned versions, document any substitution with equivalent coverage. Git/GitHub CI executes checks. Do not require extra infrastructure beyond the project unless approved.

```mermaid
flowchart TD
    A[Feature requirement + acceptance ID] --> B[Unit and component tests]
    B --> C[Real API and MongoDB integration]
    C --> D[Concurrency, security and worker failure tests]
    D --> E[Browser end-to-end journeys]
    E --> F[Actual test provider qualification]
    F --> G[Staging smoke, UAT and restore drill]
    G --> H{All release gates passed?}
    H -->|No| I[Record defect or blocker and fix]
    I --> B
    H -->|Yes| J[Approved test-only pilot / deployment]
```

### 1.1 Required acceptance coverage

Track **all 99 earlier acceptance IDs** in a machine-readable test manifest checked into the implementation repository. Each ID maps to executable test file/name or documented manual/provider qualification procedure and evidence. Tests may satisfy multiple IDs; no ID may be omitted, hidden behind a skipped test, or marked passed solely by reading documentation.

| Source | Coverage IDs | Count | Required verification |
| --- | --- | ---: | --- |
| File 6 — USER_WORKFLOWS | E2E-01 through E2E-12 | 12 | Full user/admin journeys |
| File 7 — DATABASE_DESIGN | DB-01 through DB-12 | 12 | Models, indexes, transactions, consistency and restore |
| File 8 — API_SPECIFICATION | API-01 through API-10 | 10 | Route matrix, DTO/error schemas and auth |
| File 9 — AUTHENTICATION_AND_SECURITY | SEC-01 through SEC-14 | 14 | Identity, session, access, data and integration security |
| File 10 — PAYMENT_INTEGRATION | PAY-01 through PAY-20 | 20 | Test checkout, verified capture, failure/reconciliation/expiry/offline |
| File 11 — REALTIME_AND_EXTERNAL_INTEGRATIONS | INT-01 through INT-16 | 16 | Chat, media, email, notification and external contact |
| File 12 — ADMIN_AND_MODERATION | ADM-01 through ADM-15 | 15 | Review, account/report actions, orders, metrics/audit |
| **Total** | | **99** | Plus File 13 QA gates below |

Use latest applicable documented refinements: verification password re-entry and refresh race/CSRF (File 9), payment close intent and reconciliation guards (File 10), monotonic chat sequences and authenticated media delivery (File 11), report reassignment/unmatched inbox review (File 12). Update implementation schemas, routes, DTOs, fixtures and Postman contracts together; do not keep tests asserting obsolete behavior. Files 1–5 and project brief also define requirements; cross-check their approved UX/architecture and implementation rules in trace manifest. Record and resolve conflicts explicitly before declaring a case complete.

## 2. Environments, fixtures and isolation

| Environment | Requirements |
| --- | --- |
| Unit/component | No real network/credentials; mocked dependencies or controlled stubs are acceptable; deterministic timers and random values where relevant |
| Local integration/CI | Dedicated disposable MongoDB replica set (Docker/approved ephemeral equivalent), actual indexes/transactions; Express + Socket.IO + real Mongoose; deterministic external adapter fakes only for fault injection |
| Provider qualification/staging | Separate test DB and approved provider accounts, HTTPS frontend/API and genuine Razorpay TEST webhook delivery, real protected Supabase Storage assets, controlled email inbox |
| Pilot/deployed | Isolated environment, production-safe security/origins/TLS and current eligibility policy; online payments still TEST ONLY, approved admin access; File 14 release/rollback |

Fail tests on standalone DB where transaction tests are required. Pin compatible DB/library versions; wait for replica-set readiness and named unique/partial/TTL indexes before any write/race tests. Verify bootstrap creates category seeds once. Do not use a fake Mongoose success response for transaction tests. Use isolated database name per run/worker, test-only destructive cleanup with explicit allowlist/prefix and credentials that cannot access real data. Assert environment != deployed/student data before dropping collections, cleanup or load testing. No actual student personal data in seed fixtures, traces, recordings or shared logs.

Provider integration tests must run against Razorpay test credentials only; assert prefix/config/mode at startup and adapter boundary. Distinguish two classes: (1) deterministic signed synthetic fixtures with isolated test secret and controllable provider responses; (2) actual externally created TEST provider order/checkout and actual signed webhook, actual protected Supabase Storage upload/delivery, actual approved email delivery. Fixture tests never falsely label themselves provider qualification. No live credentials, real payment instruments/OTP/UPI transfers or automatic refund/payout. Provider credentials unavailable means qualification BLOCKED, not skipped-as-pass.

### 2.1 Test actor matrix (synthetic identities)

Use the configured college allowlist `tcetmumbai.in` (overridable through `COLLEGE_EMAIL_DOMAINS`) consistently in fixtures and tests; separate synthetic local configs must not be claimed as the official TCET domain. Outside-domain fixture addresses use another domain such as `outside.edu` only for rejection cases.

| Actor | Fixture / purpose |
| --- | --- |
| Student A | ACTIVE verified, listing seller and buyer in separate journeys |
| Student B | ACTIVE verified, interested buyer/participant |
| Student C | ACTIVE verified, competitor/unrelated actor |
| Student P | PENDING_VERIFICATION, email not verified |
| Student S | SUSPENDED, previously valid session and listings/orders |
| Student D | DEACTIVATED where applicable |
| Visitor | No token, malformed token, disallowed email and external origin |
| Admin X, Admin Y | Separately provisioned ACTIVE reviewers for concurrent moderation/reassignment |
| Revoked admin | Former valid admin access/session now blocked |
| Provider | Test Razorpay signed webhook origin/account context; distinct credentials/secret |

Activation and login end-to-end tests use real signup/verification/recovery pathways and an approved test inbox. Other integration tests may seed hashes/sessions through fixture factories under test runner only; never ship a bypass API, token minting test route or production fake-adapter switch.

### 2.2 Seeded domain coverage

Seed varied categories including disabled; listings in DRAFT, PENDING_REVIEW, REJECTED, ACTIVE, RESERVED, SOLD, WITHDRAWN, REMOVED; current/stale contentRevision; low/edge valid and invalid prices; opted-in/out contacts; orders RESERVED/CONFIRMED/COMPLETED/CANCELLED/EXPIRED/REVIEW_REQUIRED with correct held/released claims; ONLINE_TEST and OFFLINE cases; payment checkout/attempt states, signed duplicate and delayed events, unresolved operation, accepted simulated capture and late success; conversations/messages with sequences and removed redaction; reports OPEN/IN_REVIEW/RESOLVED/DISMISSED, notification read/unread and audit events; timestamp-boundary analytics fixtures.

Prefer reusable factories with explicit actor IDs, expected states and independent cleanup over shared mutable global seed. Negative fixtures deliberately invalid only within a named invariant test, never ordinary app seed. Test setup captures baseline counts/versions/IDs and compares DB after action. Use controlled injected server clock for deterministic expiry/refresh/rate limits and time-zone boundaries; do not lower production validation to test around time. Ensure TTL checks logically reject expired records even before physical TTL cleanup.

## 3. Repository and execution conventions

Suggested implementation repository structure (adapt exact monorepo paths to approved Files 1–4; these are code/test artifacts, not extra documentation handoff files):

- frontend/src/... plus frontend unit/component tests
- backend/src/... plus backend unit/domain tests
- tests/integration/ (real DB/API/socket/worker)
- tests/e2e/ (browser tests, separate contexts)
- tests/fixtures/ (synthetic actors, payloads, factories, test clocks)
- tests/qualification/ (controlled provider procedures and sanitized evidence manifest)
- postman/ (collection and placeholder environment)
- .github/workflows/ (CI stages and gates)

Provide root npm scripts or equivalent workspace wrappers. Expected command contract (define actual implementations; do not claim these already exist):

```bash
npm ci
npm run lint
npm run test:unit
npm run test:component
npm run test:integration
npm run test:e2e
npm run test:coverage
npm run build
npm run test:smoke
```

Additionally provide documented test DB start/seed/reset, provider-qualification and restore-drill commands; reset is test-only and guarded. Pin lockfile; CI reproducible. Use environment placeholders, injected test credentials, no published tokens or secrets; exclude sensitive artifacts. Use test runner assertions and explicit awaited conditions, avoid arbitrary fixed sleeps. Browser tests use role/label/test-id locators when needed, isolated buyer/seller/admin contexts, assertions on user-visible status and authorized persistence. Do not depend on test order, list indexes, brittle CSS class selectors or arbitrary time delays.

### 3.1 Acceptance manifest

Example entry (illustrative structure, not result):

```json
{
  "requirementId": "PAY-17",
  "priority": "P0",
  "tests": ["payment-races: close vs capture", "payment-races: late success after reassignment"],
  "layers": ["integration"],
  "environment": "isolated-replica-set",
  "status": "NOT_RUN",
  "commit": null,
  "evidence": [],
  "defectIds": []
}
```

Maintain test/result mapping for every acceptance ID: NOT_RUN, PASS, FAIL, BLOCKED (dependency/credential/policy), or documented NOT_APPLICABLE only if corresponding requirement is explicitly changed/approved. Record tested commit, environment, time, suite command, expected/observed behavior, sanitized artifact/link, reproducible defect ID. A blocking missing provider credential is BLOCKED, never PASS. Do not claim app implementation/tests have run based on this specification alone.

## 4. Feature verification matrix

Every row covers success + expected failure/permission/error paths. This is a concise trace grouping; individual IDs retain full obligations from source files.

| Area | Essential checks | Trace IDs (ranges/examples) |
| --- | --- | --- |
| Onboarding/auth | Exact allowed domain, normalized unique email, re-enter original password at verification, challenge expiry/rotation/consume once, password reset, session/refresh/replay/CSRF/logout, student-only self-signup | E2E-01; DB-01; API-01; SEC-01–07 |
| Listings/discovery | Draft vs publication, mandatory image validation, category/price/revision, reject/resubmit, owner edit/remove and claim restriction, filters/sort/page-number pagination, stale visibility, wishlist unique and unavailable redaction, contact consent | E2E-02–03; DB-02–03; API-02–03; INT-10–14; ADM-02–04 |
| Reservations/orders | Exclusive claim, duplicate retry, stale price/revision, actor/self-purchase, server deadline, safe release, dashboard and order history, disputed handoff | E2E-04,07,11; DB-04–09; API-04,06; PAY-15–19 |
| Online test payment | Provider creation, uncertain receipt recovery, signed checkout + actual captured fetch, raw webhook/HMAC, duplicate/out-of-order/delayed, invalid/mismatch/refund, expiry/late capture conflict; test-only display | E2E-05–06,12; DB-05–07; API-05; SEC-12; PAY-01–17,20 |
| Offline/handoff | No provider call, seller arrangement acknowledgment, separate buyer paid/seller received, both handoff actions, complete once, dispute/no-show | E2E-07; DB-08; API-06; PAY-18–19 |
| Realtime/services | Private chat, monotonic sequence/read, gap recovery, duplicate REST/socket retry, revocation, notifications/outbox, protected media, actual email, contact opt-in, outage | E2E-08,11; DB-03,10; API-07; SEC-10–11; INT-01–16 |
| Admin/moderation | Exact revision review, assignment/reassignment, suspension/restore, target evidence, message redaction, guarded order review, unmatched inbox, audit | E2E-09; DB-09; API-08; SEC-08–09; ADM-01–12,14–15 |
| API/data/security | Every route schema and authorization matrix, direct ID substitution, mass assignment/NoSQL inputs, error projection, credentials/safe storage, CSRF/XSS, rate limits | E2E-10; DB-11; API-09–10; SEC-01–14 |
| Analytics/operations | Real snapshot and period counts/timezone, dedup test totals vs offline acknowledgments, restore/index readiness, worker recovery and deployment security | E2E-12; DB-10–12; API-08; SEC-14; PAY-20; ADM-13–15 |

## 5. Required transaction, race and recovery tests

For each test, assert response and durable postcondition directly through real DB read/protected API. Inspect named unique indexes, actor associations, timestamps, event/outbox counts and listing/order/payment invariants. Test-only controlled fault hooks/adapter barriers live in test harness dependency injection, never externally exposed service routes. Synchronize competitors with explicit barriers, not nondeterministic sleeps; run race suite repeatedly (initial target 20 iterations per core race) and record seed/reproducible schedule.

### 5.1 Exclusive claim and lifecycle

| Case | Stimulus | Assertions |
| --- | --- | --- |
| Q-R01 | B and C simultaneously reserve same ACTIVE listing after reviewing same price/revision | Exactly one 201 created; other legitimate conflict; one holdsClaim=true, matching listing.claimOrderId and no duplicate Order/event |
| Q-R02 | Same buyer repeats same key/digest, lost committed response, altered payload with same key | Existing outcome recoverable; altered digest 409; no second order/claim/notification |
| Q-R03 | Seller material edit/withdraw, stale moderation approval, user suspension racing reservation | Only valid ordering commits; stale version/eligibility blocked, no public ineligible/incorrect revision purchase |
| Q-R04 | Inject failure after each transactional write (listing claim, Order, event, idempotency, outbox) | Rollback leaves none of intended partial effects; retry succeeds at most once |
| Q-R05 | Repeated expiry worker and new buyer request at boundary | Server now >= expiry, safe reconciliation only; old claim safely released once; new buyer cannot steal unresolved hold |
| Q-R06 | Offline payment/handoff duplicate and wrong participant actions; completion vs review/cancellation | Buyer/seller guarded separate acknowledgments, no provider calls, valid payment/handoff/claim before completed once |
| Q-R07 | Admin deletes/removes reserved/sold item or suspends associated user | No unsafe release/deletion; retained snapshots/claim/history; reassigned order never overwritten |
| Q-R08 | Concurrent admin approve/reject/claim/reassign/resolve, stale expectedVersion/contentRevision | Exactly one valid decision at current version; audit/action linkage consistent; stale reviewer denied |

### 5.2 Payment and worker races

- Checkout create starts, provider accepts, response lost/crash before DB mapping. Use simulated adapter uncertainty and actual matching lookup fixture; assert UNCERTAIN persisted, stable merchant receipt recovered, no blind duplicate creation. Test definite no-create error separately.
- Feed valid checkout signature while provider merely authorized; assert processing until captured and full matching order/payment amount/currency, no refund and valid claim. Invalid/tampered signature, missing mapping, mismatched amount/ID/currency, partial/refunded/payment from other order must not confirm.
- Send concurrent identical signed raw webhook, distinct event keys for same payment, out-of-order failure/authorized/captured, retry after DB persistence failed, worker lease expiry after claim. Verify durable inbox acknowledgment only after persistence, no downgrade of capture, one accepted attempt/event/notification, safe retry/review. Verify malformed or different bytes fail HMAC; test same event key/different digest review.
- Race close intent/expiry with verification. Confirmation first blocks ordinary expiry; close first stops new checkout/automatic confirmation, retains evidence for review. Late verified capture after safe release and new buyer claim does not accept/reassign. Multiple candidate captured attempts can't both be accepted; conflict evidence remains. Unmatched webhook visible only to authorized admin event review, no arbitrary remapping.
- Kill/restart worker between durable operation creation, external call, commit and dispatch. Assert recoverable lease/fence, consistent operation IDs and deduped outbox/notification, no fake email/media/payment success. Inject provider timeout/rate limit/5xx/DB failure, retry/backoff and dead-letter handling. Stop offline provider adapter entirely; offline journey still works without invoking it.
- Admin review held vs released claims, completed order later conflicting refund observation, reconciliation request retries: no forced accepted attempt, re-claim, fake refund, seller payout or completion history rewrite.

### 5.3 Realtime and media recovery

- Concurrent message sends with transaction rollback and worker reverse ordering: committed sequence contiguous, unique retry pair, client dedupe, ordered history. Lost socket ack retry via REST same clientMessageId produces one saved record.
- Disconnect/join/history race, missed update, server restart, reconnect with stale/revoked token: page-based history catch-up recovers all allowed messages; gaps filled, auth rechecked, no unverified/out-of-date protected emission. Read cursors across tabs cannot regress, removed content redacted and unread count correct.
- Supabase Storage upload accepted but response lost or listing reserved before attachment: stable operation ID and trusted object lookup in the private product-images bucket; one association or durable safe cleanup; no arbitrary object path or deleting retained snapshot/report asset. Retry replacement and worker restart; no orphan leak. Test protected delivery, logout, moderated listing hiding, unrelated order and direct unauthenticated object access denial.
- Email resend races, link scanners/GET, obsolete challenge queued, reset/verify concurrent, wrong original verification password: challenge current/unused checks, expired/replaced token denied, single consumption, no plaintext token persisted/logged; real user recovery remains possible.

## 6. API contract, security and privacy

Generate and maintain a consolidated route inventory from File 8 plus refinements in Files 9–12; all routes need at least success or explicitly valid no-op, invalid payload, appropriate permissions and failure state assertions. Use JSON schema checks from shared enums/DTOs or equivalent typed schema; compare frontend requests to server contract. Check status code, content type, response envelope, request ID, server time, bounded pagination/meta, exact amountMinor and dates, missing/unknown fields, safe error details. Binary media and raw webhook tested separately. Ensure no accidental raw Mongoose output. Postman collection organized auth, listings, wishlist, orders, test payments/webhook fixtures, conversations, notifications/reports, admin/analytics; placeholder env, test IDs, login-generated short access token, required origins/CSRF and key/version fields. Never commit secret or raw signature/credential.

### 6.1 Object and role test matrix

For each protected read/write/socket route, test absent/invalid/expired token, unverified/restricted account, wrong role, unrelated verified user, legitimate actor and stale/conflicting resource when applicable. Reuse valid IDs from other test actors and inspect response + unchanged DB. Inaccessible private object returns safe 404 (or appropriate 403) without leaked existence/content. Admin-only direct HTTP and Socket.IO attempts fail; role/status/userId/buyerId/sellerId/paymentStatus fields forged in body rejected/ignored safely by explicit validator, never accepted. Test nested related IDs, pagination parameter manipulation (including rejected cursor/after parameters), media snapshot access, report-evidence scopes, unauthorized room and user-specific outbound events.

### 6.2 Security cases (approved isolated test environment only)

- Exact domain lookalikes/unapproved suffix, duplicate canonical identity, malformed address, unsolicited registration account activation attempt, token reuse/expiry/purpose, correct password verification, reset started without ownership does not lock/rewrite account.
- bcrypt byte-length bound, common password rejection, no plaintext/hash exposure, login/resend/reset enumeration-safe outputs and rate-limits. Test known valid and absent user without asserting impossible exact wall-clock timing; look for substantial enumeration differences under controlled baseline.
- JWT wrong key/type/algorithm/audience/issuer/expiry/sid/version; refresh token as access; revoked current access denied before expiry. Concurrent rotation race vs authenticated stale replay, forged token cannot revoke unrelated session, lost response bounded recovery. Logout/security event closes sockets and denies future actions. Cookie flags/path, trusted Origin/custom-header constraints on auth cookie routes, cross-origin request refusal and no persistent frontend token.
- Invalid operators/prototype-related keys, unexpected sorts/regex/page sizes, malformed ID/JSON/content type and oversized bodies; safe handling and no server exceptions or unintended writes. Render hostile listing/chat/report text inert; validate contact schemes and no token forwarded to external links.
- Reject forged MIME/SVG/HTML/oversized decoded image and unauthorized asset ID/path; no open media proxy or publicly accessible private bucket objects. Test proxy access denial and revoke Blob cache/logout behavior.
- Invalid raw webhook/payment signature or mismatched trusted test provider facts cannot confirm. Dedupe and state constraints remain enforced with simultaneous actions. Scan source/bundle/package env/CI logs/audit/trace for secrets, session tokens, passwordHash, private evidence/PII; only safe public test key when intended.
- Dependency and secret scans, secure configured headers/HTTPS/WSS and exact CORS, readiness fail-closed, restricted test DB credentials. Do not run intrusive security testing against unrelated systems or campus/production users. Escalate findings under approved change/security process.

## 7. Browser journeys and UX QA

Automate complete journeys using actual app at test URL (not screenshot-only). Use different isolated contexts for admin/seller/buyer/competitor. Assert visual status and durable API/DB outcome; capture sanitized trace/screenshot on unexpected failure.

| E2E journey | Required visible and persisted outcome |
| --- | --- |
| Onboard → verify with password → login → reset/logout | Mail link flow, unverified/foreign blocked, auth UI updates/session revocation |
| Seller draft + real/controlled upload → submit → admin reject → revise → approve | Review feedback/action and public market visibility only approved revision; seller dashboard shows state |
| Buyer searches/filters/sorts/pages → detail/wishlist → contact | Accurate page/empty state, price, private wishlist; consent-based external link only |
| Two buyers reserve concurrently from separate contexts | One reservation, losing UI refreshes availability; stale price prompt |
| Online TEST checkout success and failure/dismiss, refresh, delayed result | Strict test label, processing/error, backend authoritative confirmation only; real provider qualification separate |
| Offline reservation → seller arrangement → buyer paid/seller receipt → both handoff | No checkout call, both dashboards agree order completion and listing SOLD |
| Chat send/reconnect/read/retry and notice | Durable chronological chat, deduped bubbles and unread state, private rooms |
| Report listing/message/order → admin review/remove/suspend/reconcile | Genuine audit/notice, eligibility restriction and state consistency; no hidden evidence leakage |
| Session expiry/authorization failure/slow or lost network | Pending/retry or login route, preserves safe form input, no double-submit |
| Admin dashboard date filters | Real derived metrics, test totals distinct from offline acknowledgments, useful empty/error feedback |

Viewport defaults: mobile ~360×800, tablet ~768×1024, desktop ~1440×900; test supported Chromium plus Firefox/WebKit smoke or agreed browser matrix, and actual mobile pilot/device for provider checkout and external link behavior. Responsive navigation/dashboards, long names/title wrapping, empty states, modals/confirmation, image placeholder and expiry countdown; no clipping/horizontal scroll or inaccessible action. Verify keyboard/tab order, labels, contrast, focus/escape and error announcements where appropriate, no color-only payment/moderation status. Run automated accessibility scan (e.g., axe with Playwright) on main flows plus manual keyboard/screen-reader spot check. Record defects rather than claim full accessibility compliance.

## 8. Actual provider qualification checklist (separate from routine CI)

Only human/authorized test environment, approved test keys, synthetic data, approved inbox and private media. Store redacted screenshots/event correlation IDs, no secrets, token links or real card/bank info. Do not automate against provider's live account/real services with production credentials.

| Qualification | Execution and proof |
| --- | --- |
| Q-P01 Razorpay real Test Mode | Create checkout from internal reservation, actual provider documented synthetic success and failure, real signed test webhook to controlled HTTPS staging endpoint. Evidence provider order/payment test status + local accepted attempt/order event, webhook record and dashboard; client dismissal and interrupted return reconcile. |
| Q-P02 Payment negative boundary | Verify all PAY cases including wrong/live/missing config rejection, signed fixtures invalid/replay/out-of-order, authorization vs capture, ambiguous create, expiry/late result; actual TEST account never live charge/payout. |
| Q-P03 Supabase Storage real test project | Backend actually uploads to the private product-images bucket, validates returned metadata, protected proxy renders through backend authorization, direct anonymous object access is denied; ownership/redaction, cleanup only orphan object, retained snapshot accessible only authorized. |
| Q-P04 Approved email | Actual verification/reset/security notice delivered to controlled test inbox; fresh token required, resend invalidates old, reset revokes sessions; no token in trace/log. Controlled SMTP failure and retry tests supplement. |
| Q-P05 Socket transport | Real HTTPS/WSS reconnect and revoked-session test in staged reverse-proxy topology; persistent history and notifications recovered after restart. |
| Q-P06 Offline/contact | Real application offline no Razorpay adapter call, contact opt-in link opens intended client with no autosend; both acknowledgments/handoff persisted. |

Follow Files 10–11 and current official provider test instructions. Actual payment success only verified captured simulated provider evidence. If credentials, approved domain/sender, webhook host or authenticated media access missing, block claim of complete integrated release and record requested owner action; do not substitute mocked success. Do not manufacture an API result, screenshot or test receipt.

## 9. Performance, accessibility and operational resilience

Targets are **initial proposed pilot budgets**, not measured results or guaranteed platform capacity. Validate with representative synthetic fixtures, agreed staging capacity and test-approved load. Measure p50/p95, error rates, resource saturation, queue lag and query plans, excluding external provider latency when separately reported.

| Scenario | Initial budget / pass condition |
| --- | --- |
| Marketplace list/detail, own dashboards | 50 concurrent simulated authenticated students, realistic fixture with ~2,000 listings and 10,000 messages; common indexed read p95 <= 750ms excluding verified media/provider latency |
| Critical local write (reserve, send, moderation) | p95 <= 1.5s under same agreed staging load; no duplicate claims, accepted payments or lost messages; expected domain conflicts excluded from unexpected error count |
| Socket | 50 simultaneous clients, burst sends and reconnect; persisted message-to-recipient signal p95 <= 2s when healthy; recover all authorized missed history |
| General service | Unexpected 5xx <1% during controlled pilot load, no auth/access breach, DB/worker saturation or uncontrolled retries; zero invariant violations |
| Protected images | Bounded decode, streaming/timeouts, placeholder/retry; no memory growth from stale blobs |
| Worker/readiness | Inject provider/DB failure and restart; safe no premature readiness, recover leased items and visible backlog/dead-letter, no stuck hidden work |
| Backup/restore | File 14 approved recovery procedure; restore isolated test copy, start verified indexes and services, verify counts, order/claim/payment/sequence/audit invariants |

Load only authorized local/staging environment; use controlled provider simulator for high-rate HTTP/worker tests, never mass-call Razorpay/SMTP/Supabase Storage. Test slow bandwidth/browser load separately; no test traffic to actual users. Review MongoDB explain for common filters/status/price/sort and chat/order history, detect unbounded inefficient queries; optimize based on measured workload and re-run regression. Operational gates: alert on webhook lag, uncertain payments, dead letters, orphan media, auth failures; confirm real monitoring and secret-safe logs. File 14 establishes actual backup frequency, recovery targets and environment configuration; document measured restore outcome and unmet target.

## 10. CI, defect triage, evidence and release gates

### 10.1 Pipeline

1. Pull request: install from lockfile, lint/static/secret/dependency checks, frontend/backend build, units/components; run replica-set integration including critical concurrency/security and API contracts, browser smoke.
2. Main branch/release candidate: full integration/races, full browser journey and supported viewport/browser smoke, coverage report and 99-ID trace manifest validation. Do not merge broken core checks or silently skip for missing setup; classify blockers.
3. Staging: same commit/build, secure/test-only config, real provider qualification, smoke, performance/resilience/backup restore and approved admin/college policy checks. Record actual evidence.
4. After deployment: verify readiness/health and approved synthetic smoke (no live payment), login/test fixture visibility, private images, socket/notifications, worker no backlog; rollback/disable affected feature per File 14 if critical issue. Don't use real student data for scripted smoke/cleanup.

Use secret-scoped CI environments, no provider secrets in untrusted PRs, controlled approval for provider calls, artifact retention/redaction. No unapproved real webhooks/SMTP traffic in every commit suite. Manage test flakiness: capture first failure, fix race/time/data dependency, don't mask P0 with blanket retries; any retried case must substantiate pass.

### 10.2 Severity and coverage targets

| Severity | Examples | Release treatment |
| --- | --- | --- |
| P0 critical | Security/PII leak, unverified/admin bypass, live charge risk, false accepted payment, double sale, lost transaction history | Stop ship immediately, fix/retest full affected suite |
| P1 major | Core journey broken, unresolved claim stuck without review, persistent chat/verification/required integration unavailable, moderation/action inconsistent | Block completion/release until resolved |
| P2 normal | Non-core edge issue, minor performance/UX problem with workaround | Track and obtain explicit acceptance, no core scope silently omitted |
| P3 minor | Cosmetic/polish issue not blocking functional/accessibility requirement | Record priority and owner |

Suggested minimum line/branch coverage thresholds: overall implementation 80% lines, 75% branches; critical auth/order/payment/authorization 90% lines, 85% branches. Test meaningful decisions and failure branches; excludes only documented generated/third-party/bootstrap artifacts, not difficult business logic. Coverage numbers alone never waive a failed acceptance ID, integration or security gate.

Bug record: ID, severity, mapped acceptance ID(s), tested commit/environment, reproduction actor/fixture/steps, expected vs observed, sanitized evidence/request ID, suspected affected module, fix and regression test, actual re-test result. Record known limitations and owner decision.

### 10.3 Final release checklist (all required)

- [ ] All 99 earlier acceptance IDs mapped and passed with actual evidence; no unapproved skips, failed P0/P1, or unresolved core feature.
- [ ] Full workflows demonstrated via real frontend/backend/database, automated tests run for actual commit and results archived safely.
- [ ] Real test-mode Razorpay success/failure, genuine valid webhook and reconciliation, no-live checks; no real-money/seller-payout claim.
- [ ] Actual authorized Supabase Storage private-bucket delivery + real approved email verification/recovery + persistent Socket.IO flows; offline payment acknowledgment passes without provider calls.
- [ ] Critical indexes/transactions, repeated races, access/revocation and security/projection/scanner checks pass; no fake data success or secret leak.
- [ ] Responsive/accessibility/manual UX, measured performance & recovery, backup restore, staging smoke, dashboard metrics and operator alerting reviewed.
- [ ] Approved college domain/eligibility/moderation/privacy policy, provider configuration and proper admin access gate for campus rollout; deployment rollback/incident plan tested under File 14.
- [ ] Document current tested commit, commands and suite counts/PASS/FAIL/BLOCKED, measured coverage/latency, actual evidence and unresolved limitations. Obtain appropriate approval for rollout; **do not label incomplete or blocked integration as finished**.

## 11. Technical references

- [Playwright — Best Practices and Test Isolation](https://playwright.dev/docs/best-practices)
- [Playwright — Browser Contexts](https://playwright.dev/docs/browser-contexts)
- [MongoDB — Transaction Production Considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/)
- [Razorpay — Validate and Test Webhooks](https://razorpay.com/docs/webhooks/validate-test/)
- [Razorpay — Test Cards](https://razorpay.com/docs/payments/payments/test-card-details)

File 13 is a test plan, not fabricated test execution evidence. The implementing agent must run and report actual test results before calling CAMPUS CART complete.
