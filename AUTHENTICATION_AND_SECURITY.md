# CAMPUS CART — Authentication and Security

**Documentation file:** 09 / 15  
**Stack:** Express, Node.js, JWT, bcrypt, MongoDB/Mongoose, React/Vite, Socket.IO  
**Audience:** The single implementation agent responsible for implementing and testing the complete application

CAMPUS CART is a private college marketplace. Authentication proves account access; authorization checks whether the actor can see or modify a particular resource. Both must be enforced server-side. This document builds on Files 6–8 and defines cross-cutting security requirements for all modules. File 10 owns Razorpay implementation, File 11 owns integrations, File 12 owns moderation procedures, and File 14 owns deployment configuration.

## 1. Security objectives and boundary

- Only active, verified, eligible TCET students can access student marketplace functionality. Public routes are limited to account onboarding/recovery and minimal health checks.
- Only two roles exist: `student` and `admin`. Buyer and seller are order relationships, not roles. Privileged accounts are separately provisioned; no public role-change or admin-registration route.
- Prevent unauthorized access to orders, listings, private contact information, messages, reports, moderation data and admin actions even if IDs are guessed or requests are manipulated.
- Protect passwords, tokens, image assets, payment evidence and provider credentials; make authentication revocable and replay-resistant.
- Maintain exclusive reservations, verified payment state and audit history during concurrent actions, retry, suspension and provider failure.
- **Razorpay TEST MODE ONLY** initially. No live keys, live-payment activation, automatic refunds, payout or split-settlement assumptions.

### Security-specific contract refinements to Files 7–8

These are proposed implementation refinements, not additional product roles or independent security services. The implementing agent must reconcile them in schemas, API validators, frontend and tests rather than silently implementing the weaker interpretation.

1. Add `password` to the `POST /auth/verify-email` body alongside `token`. Requiring the original registration password helps prevent activation of a pending account created by another person with a victim's college email. A mailbox owner who did not register can safely recover the pending account through password reset and a new verification challenge.
2. In File 7 Session, add optional `previousRefreshTokenDigest` and `refreshRotatedAt` for bounded concurrent-refresh handling; continue storing only digests. A refresh JWT is separately signed and audience-scoped; never accepted as an access token.
3. Require the custom `X-CSRF-Protection: 1` request header and exact trusted browser Origin on login, refresh and cookie-authenticated logout; see §5. Return 403 CSRF_REJECTED for failures, and 409 REFRESH_CONFLICT for the bounded concurrent-refresh case. Update Postman and frontend contracts accordingly.
4. File 7/8 image references are not access control. Use Cloudinary authenticated assets with authorization-gated, short-lived delivery access; never persist a temporary signature as a permanent image URL. If the configured plan cannot provide acceptable time-limited private delivery, use a backend-authorized media streaming fallback as specified in File 11. The agent must reconcile image DTOs/rendering and any required media route with File 8 rather than making private assets publicly accessible.

The college domain(s), actual student eligibility rules, approved retention periods, production admin MFA/access-control arrangement and production deployment origins are not supplied. Configure them only after confirmation; do not invent values or represent the MVP as formally security/compliance certified.

## 2. College identity and account lifecycle

### 2.1 Eligibility and email normalization

- Configure `COLLEGE_EMAIL_DOMAINS` as an explicit, approved list. Match the canonical domain after parsing the email exactly against the allowlist. No substring/suffix tricks, arbitrary subdomains, domain guesses or user-provided allowlist changes.
- Trim surrounding email whitespace, validate one syntactically valid mailbox with bounded length, canonicalize domain case, and use the confirmed TCET account provider policy for local-part case normalization. Preserve meaningful aliases and never remove dots/plus tags unless the provider's verified policy explicitly guarantees equivalence. Apply the same canonicalization at registration, login, resend and reset; enforce a unique canonical email index.
- Email access proves control of that mailbox, not necessarily ongoing enrollment. If TCET permits alumni/staff/shared mailboxes, the app needs an approved student-specific eligibility rule or authorized enrollment verification before granting access. Do not claim email alone proves current student status when that is not confirmed. Use an approved eligibility review/reverification policy for changes in student status; suspend ineligible accounts without deleting orders/history.
- Public registration can only create role student and status PENDING_VERIFICATION. ACTIVE student requires emailVerifiedAt and current eligibility. SUSPENDED and DEACTIVATED accounts cannot authenticate or use protected API/socket operations. Admins are provisioned through restricted operational tooling.

### 2.2 Registration and email verification

```mermaid
sequenceDiagram
    actor S as Student
    participant UI as React
    participant A as Auth service
    participant DB as MongoDB
    participant W as Email worker
    S->>UI: Register with eligible email and password
    UI->>A: POST auth/register
    A->>A: Validate domain, password and rate limits
    A->>DB: Pending account, challenge and outbox transaction
    A-->>UI: Generic accepted response
    W->>DB: Claim current email event
    W-->>S: Limited-life verification link
    S->>UI: Open link and re-enter registration password
    UI->>A: POST auth/verify-email with token and password
    A->>DB: Check/consume challenge and activate eligible account
    A-->>UI: Verification result; sign in separately
```

1. Validate name, email, password confirmation and terms acknowledgment. Keep only applicable policy version/timestamp as acceptance evidence. Password mismatch or invalid domain is a validation error. For eligible addresses, return a generic 202 to avoid distinguishing a new account, pending duplicate or active account.
2. Insert pending account with bcrypt password hash, role student and no verified date, or preserve an existing account. A duplicate registration must never overwrite the password, reactivate a restricted user, grant privileges or reset a verified account.
3. Generate a 32-byte cryptographically random token, encode base64url, store SHA-256 digest only in AuthChallenge with purpose EMAIL_VERIFICATION, server expiration and unused state. Bind to user and exact purpose; unique current challenge per user/purpose.
4. Enqueue email delivery durably. Resend rotates token for a pending eligible account subject to limits, invalidating old token. Generic output for resend regardless of account existence. A request does not imply a sent/delivered email.
5. Frontend receives the link on a dedicated verification page, removes token from browser URL/history as soon as practical, and submits it via POST after the student re-enters the original registration password. Password is compared with stored hash; token cannot activate an account absent correct password. Tokens must not be consumed by GET, preview bots or link scanners.
6. On valid digest, purpose, unexpired unused challenge, correct password and current eligibility, atomically consume challenge and update pending account to ACTIVE with emailVerifiedAt. Check expected user security version/hash to prevent concurrent password reset from activating an obsolete password. Verification issues no session; student logs in explicitly.
7. Show generic invalid/expired verification error with resend or forgot-password recovery. Limit attempts. A student who receives an unsolicited verification can ignore it or recover the pending account by mailbox-confirmed password reset and new verification. Do not display token, existing account detail or password hint in email or error.

### 2.3 Token delivery and secret handling

- Construct links from trusted configured `APP_ORIGIN`, never the incoming Host or untrusted forwarded header. Prefer a client route URL fragment for the token (e.g. `/verify-email#token=...`) with no third-party scripts/analytics, `Referrer-Policy: no-referrer` and no-store response. Remove the fragment immediately after loading the challenge into transient UI state.
- Raw token exists only in issuance/delivery memory and the user's intended email. To make asynchronous outbox delivery recoverable without storing plaintext, seal token/link payload using vetted authenticated encryption (e.g. AES-256-GCM with unique nonce and purpose/event binding), using a separate managed key unavailable to database readers. Persist only ciphertext, nonce/tag and required delivery metadata. Never include plaintext challenge, link or password in outbox logs.
- Worker decrypts only to send authorized email, checks bound challenge still current and unexpired, and removes token ciphertext after acknowledged delivery or expiry/supersession. Retry only under bounded email policy; duplicates may resend the same still-valid link but never activate account twice. No plaintext fallback if encryption key is unavailable.
- TTL cleanup of AuthChallenge is not an authorization mechanism. Compare server time explicitly and require unused token in the same guarded mutation that changes account state.

## 3. Password policy and recovery

Use bcrypt because it is explicitly selected in the project stack. OWASP prefers newer password hashing schemes for new applications; do not silently change the requested stack, and do not claim this policy is full NIST conformity.

| Setting | Initial configurable default |
| --- | --- |
| Minimum password length | 8 Unicode code points for new or changed passwords |
| Maximum accepted encoded password | 72 UTF-8 bytes (bcrypt input constraint; enforce lower if chosen library requires) |
| Bcrypt cost | 12 after benchmarking; never below 10 |
| Password rules | Require at least one uppercase letter, decimal digit and punctuation mark or symbol. Spaces are allowed but do not count as special characters. Keep the local password blocklist; existing passwords remain valid for login. |
| Verification challenge lifetime | 30 minutes |
| Password reset challenge lifetime | 15 minutes |

- Check byte length before bcrypt; reject excess rather than silently truncating. Reject NUL/invalid input; do not trim, lowercase or silently normalize passwords. Retain compatibility for existing valid hashes during future password-policy changes.
- Use maintained bcrypt library asynchronous hash/compare, random salt per password, cost chosen to meet capacity and latency limits. Never store plaintext, reversible password ciphertext, or use a fast digest in place of bcrypt. Do not perform custom pre-hashing as a workaround for bcrypt input limits.
- Benchmark hashing and rate limit before expensive operations. Rehash with current cost after valid login if old stored cost is insufficient; guard update against concurrent password changes. Hashes are excluded from default projections and never logged.
- On login, normalize email and validate bounded password input. Compare against actual hash or a precomputed dummy bcrypt hash for absent user; avoid obvious timing-based enumeration. Return generic INVALID_CREDENTIALS on invalid email/password. After correct password only, show actionable verification/restriction feedback when appropriate.
- Password confirmation is a transient input only, never persisted.

### Password reset

```mermaid
flowchart TD
    A[Request forgot password] --> B[Generic accepted response]
    A --> C[If eligible, create or rotate reset challenge]
    C --> D[Send limited-life reset link]
    D --> E[Submit token and new password twice]
    E --> F{Token valid, unused, unexpired?}
    F -->|No| G[Safe error and request again]
    F -->|Yes| H[Atomic consume and replace bcrypt hash]
    H --> I[Increment authVersion and revoke sessions]
    I --> J[Require fresh login]
```

- Generate distinct purpose PASSWORD_RESET, unique current challenge and short expiry, with the same secure delivery process. No automatic login, no account locking or password change merely because reset was requested. Preserve generic response for nonexistent/restricted account.
- On valid reset, compare confirmation and policy, compute new bcrypt hash, atomically consume challenge and replace password, increment authVersion, revoke sessions and invalidate outstanding security challenges; emit revocation/update event. Record security audit and send a safe password-change notice without secrets.
- Reset never removes a suspension, changes a role or automatically declares a pending account verified. For a recovered pending account, enqueue a fresh verification challenge tied to the new password and require verification.
- Authenticated change-password requires correct current password plus valid replacement and confirmation; same revocation/re-login semantics. Never allow email changes through generic profile PATCH. A future email-change workflow would require explicit proof of old/new ownership, allowlist and re-verification approval.

## 4. JWT and session design

### 4.1 Tokens and database state

Use two distinct signed JWT types, separate high-entropy server-only signing keys, explicitly pinned algorithm (HS256 as selected MVP single-service default), issuer and audiences. Use maintained JWT library, never implement or trust ad hoc JWT decoding as verification.

| Field | Access JWT | Refresh JWT |
| --- | --- | --- |
| Header typ | `at+jwt` | `rt+jwt` (application-specific) |
| Claims | sub, sid, ver, jti, iss, aud, iat, exp, tokenUse=access | sub, sid, ver, jti, iss, aud, iat, exp, tokenUse=refresh |
| Audience | `campus-cart-api` | `campus-cart-refresh` |
| Lifetime | 10 min students; 5 min admins | Fixed absolute session expiry: 7 days student / 8 hours admin (initial defaults) |
| Where held | Browser memory only, Bearer header; socket handshake auth | Secure HttpOnly cookie sent only to permitted auth paths |
| DB | No raw token persisted; validate sid, user and authVersion against Session/User | SHA-256 digest of full current signed JWT in Session; previous digest only for race handling |

Validate exact algorithm, signature, issuer, audience, explicit token type, expiry/not-before (if present), required claims and reasonable clock skew. Reject algorithm none, untrusted key selection, forged role/version, expired/malformed tokens and refresh token used at API. Keys are independently generated with at least 256 bits of entropy; use pinned configured key identifiers if rotating. No external key URLs from token headers. Do not put passwords, contact details, payment identifiers or other sensitive data in token claims. Role and access decisions come from authoritative User state, not from self-asserted JWT fields.

Session fields: userId, random high-entropy sessionId, refreshTokenDigest, authVersion, expiresAt, revokedAt?, lastUsedAt?, previousRefreshTokenDigest?, refreshRotatedAt?. `sub` identifies user, `sid` identifies session and `ver` matches authVersion. Use unique indexes and atomic updates. Default session lifetime is absolute; rotation never extends expiresAt automatically.

### 4.2 Login and API authentication

1. Validate user credentials and current eligibility. For valid ACTIVE account, create new random sessionId, unique random token jti values and separate signed access/refresh JWTs. Store refresh digest, session version, user and expiration. Update login time and audit safe metadata.
2. Return access token and SelfUser only via auth login/refresh response; set refresh cookie. Frontend holds access token in JS memory and loads protected account via authenticated /me. Never place access/refresh tokens in localStorage, sessionStorage, IndexedDB, URL, history, analytics or error logs.
3. Every private API request validates Bearer access JWT, then loads current Session and User: matching sub/sid/ver, session not revoked/expired, user eligible and role/status allowed. Do not authorize based only on token expiry or cached client role. Fail closed if required session state unavailable.
4. Populate trusted request.actor object from database. Apply role check, object/action permissions and service-level state checks. On auth failure, use safe File 8 errors. CORS or client route guards are not authorization.
5. Access token expires no later than session expiry. After page reload, refresh cookie restores session via auth route; frontend never exposes refresh JWT. If renewal fails or session ends, clear local auth state, disconnect socket, show login.

### 4.3 Refresh rotation and replay

Refresh requires valid signed refresh JWT, current session/user and CSRF gate. Compare digest of exact received JWT to current digest using a safe comparison. Generate distinct replacement refresh jti and access token. Atomically CAS update session with matching current digest and unexpired/unrevoked status; move old digest to previousRefreshTokenDigest and set refreshRotatedAt. Recheck account authVersion/status under security concurrency guards. Only process a rotation winner's response with replacement cookie/token.

- Same browser may have concurrent API failures across tabs. Frontend uses a shared in-tab single-flight refresh and cross-tab serialization where supported. Never persist raw tokens to coordinate tabs.
- If a still-cryptographically-valid presented refresh JWT equals immediate previous digest and lies within a short **5-second** configurable race window, return 409 REFRESH_CONFLICT with retry hint, no new token and no cookie overwrite/clear. The browser waits briefly and retries once with current cookie. This is race tolerance, not permission to reuse old token.
- Authentic previously issued refresh JWT for the same session that is no longer current, outside the bounded race case, indicates replay risk: atomically revoke that session, clear cookie, audit security event, require new login; disconnect affected sockets. Never revoke a session merely because an unauthenticated random/forged token claims its sid.
- If the rotation succeeded but response was lost and current cookie never arrived, old token cannot recover a new token; require fresh login after bounded retry. No infinite refresh loop.
- On password reset/change, suspension, admin security action, or suspected account compromise: increment user authVersion and revoke affected sessions. If simultaneous refresh or sensitive business action races with account-status change, use guarded transactional state checks, deny future access and reconcile already-committed operations coherently.

### 4.4 Logout, revocation and socket invalidation

Logout identifies only the caller's authenticated session using verified access or refresh capability. Revoke that session server-side, clear its cookie using identical attributes/path and return idempotent success; server may additionally disconnect by sid. Already-issued access token must fail its Session lookup after logout, not remain usable for its JWT lifetime. Logout without active session clears the cookie safely. Account-wide revocation invalidates all sessions/version; application-level middleware checks current state regardless of TTL cleanup.

If logout network call fails, client clears its local UI tokens but must not falsely claim server session was revoked; surface retry/security guidance. Use no-store auth responses. On shared devices, recommend explicit logout.

## 5. Cookie, origin, TLS and client protection

### Refresh cookie and browser CSRF

- Prefer same-origin deployment (React and /api through same HTTPS reverse proxy; Vite development proxy). Supported same-site separate origin requires exact allowlist and appropriate credentialed CORS, not wildcard/subdomain regex.
- Production cookie: name `__Secure-campuscart_rt`, HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth, no Domain (host-only), Max-Age bounded by remaining session expiry. Use separate local-development cookie name and Secure=false only for explicitly configured localhost HTTP development; reject insecure settings elsewhere.
- Login, refresh and cookie-authenticated logout use POST application/json (including empty object), `X-CSRF-Protection: 1`, and exact Origin match to approved frontend; reject missing/null/untrusted Origin on browser cookie routes. Only approved API test clients may emulate the same headers in a test environment. The custom header is not a secret/token; its protection depends on strict browser CORS and origin enforcement. Never authorize a request merely because this header exists.
- Add CSRF guards on any future cookie-authenticated state changes. Other endpoints require explicit Bearer JWT; refresh cookie is not an implicit general API session. Protect login against login CSRF as well.
- CORS only needed for approved separate origins: explicitly list origins, allowed methods and headers (Authorization, Content-Type, Idempotency-Key, X-CSRF-Protection), enable credentials only for authorized origins, include Vary: Origin. Avoid reflecting arbitrary origins. Validate browser origins independently of CORS; CORS is browser behavior, not user authentication.
- Frontend API wrapper includes credentials only as needed for auth, attaches memory access token to own API, retries once after successful refresh without losing idempotency key, and does not attach credentials to arbitrary external URLs or provider contact links.

### HTTP and rendering controls

- TLS for deployed frontend, API, Socket.IO and provider connections. Enable HSTS at correct HTTPS entry point after configuration; do not disable certificate verification.
- Configure vetted security-header middleware (e.g., Helmet) and deploy a tested restrictive Content Security Policy for SPA, API, approved Cloudinary media and Razorpay test checkout scripts/frames/connections. Verify provider requirements from official docs in Files 10–11; no blanket wildcard or disabling CSP to make checkout work. Block framing of Campus Cart pages where not required, add nosniff and conservative referrer policy.
- React renders seller descriptions, messages, names, moderation notes and search input as text; no unsafe HTML injection, inline script generation or unsanitized rich content. Allow only validated URL schemes/hosts for approved assets and contacts; construct WhatsApp/mailto links from validated data and user gesture. Use noreferrer/noopener for external browsing as applicable; no auto external messaging.
- Private responses and media must not be cached publicly; invalidate UI queries and memory token on logout or account change. Do not include challenge, token or private data in analytics, route params, browser console or error monitoring.

## 6. Authorization matrix and middleware implementation

| Resource/action | Student | Admin |
| --- | --- | --- |
| Marketplace browse/detail | Eligible visible listings; owned/safe linked unavailable detail | Admin review routes with legitimate context |
| Listing draft, upload, edit, submit, withdraw | Own listing only; legal states/current version | Cannot use student edit routes to rewrite another user's listing |
| Moderation approve/reject/remove | Never | Exact revision, permitted status, reason and audit |
| Wishlist/profile/notifications | Own records | Own account notifications/profile; no arbitrary student private wishlist |
| Reservation/online checkout | Buy another eligible seller's listing; buyer only payment actions | Monitor/review, no arbitrary payment confirmation |
| Order read / offline / handoff | Authorized buyer/seller; actor-specific acknowledgments and guarded state | Legitimate order-review/monitoring scope, valid reviewed resolution only |
| Conversation/message history | Actual participants; active eligibility on sending | Minimal evidence via authorized report/review, not unrestricted chat browsing |
| External contact | Eligible context plus seller opt-in; verified email only | No bulk contact export |
| Reports | Create/report authorized target, see own safe outcome | Review queue, relevant evidence, decision and audit |
| User status, admin metrics, audit logs | Never | Privileged routes only; student account management; no public admin provisioning |

Request pipeline:

```mermaid
flowchart TD
    A[HTTPS request or socket action] --> B[Body bounds and schema validation]
    B --> C[JWT signature and claims]
    C --> D[Current Session and User status]
    D --> E[Role and object relationship]
    E --> F[Domain state and concurrency checks]
    F --> G[Guarded DB mutation and audit/outbox]
    G --> H[Allowlisted DTO or event]
```

Provider webhook uses separate raw-byte signature middleware; public onboarding/health routes use explicitly limited permissions and rate limits. Default deny for unlisted actions. Use central authentication helpers and service-level authorization even when caller is a socket, job, admin route or future internal controller. Never trust body userId, role, room name, sellerId, order amount, status, linked report ID or ownership assertion.

For sensitive business transitions (reservation, checkout, handoff, moderation, user status), enforce File 7 conditional writes/transactions and current eligibility guards. A status check only before a race-prone mutation is not enough. For reads, scope query itself to permitted IDs or visibility; then use explicit projections. Return 404 for inaccessible private targets without revealing their existence. Administrative access and changes require reason where defined, and audit prior/resulting state and correlation ID. Ordinary admin cannot provision privileged peers or modify password hash.

## 7. Threats and preventive controls by module

| Threat | Required defensive controls |
| --- | --- |
| Credential stuffing/brute force/user enumeration | Bcrypt, local blocklist, uniform public errors, dummy hash comparison, per-IP/email/session limits, backoff and anomaly telemetry; no attacker-triggerable permanent lockout |
| Session theft/CSRF/joining malicious sites | Short JWT expiry, database revocation, distinct signed token types, refresh rotation, cookie/origin/custom-header controls, TLS/CSP, no URL token |
| IDOR/BOLA and mass assignment | Scope every read/write to actual actor/target; role and field allowlists; no raw model updates/populates; negative access tests |
| NoSQL injection/prototype pollution | Strict request schemas; reject unexpected operators/keys/prototype-related fields; construct filters server-side; allowlisted sort/search and IDs; no arbitrary regex or raw query |
| XSS/unsafe link | Text rendering, validated protocol/host, restrictive CSP, no unsanitized HTML, no secret exposure in frontend |
| Race/duplicate transaction | Partial unique claim/payment indexes; guarded transitions; idempotency keys/digests, event dedupe and durable outbox |
| Oversized requests/resource abuse | Per-route body/file/page bounds, request timeout, rate limits, concurrency/backpressure around bcrypt, uploads and sockets |
| Data leakage via analytics/logs/support | Redacted DTOs/events, role-scoped metrics, reasoned audit access, secret scanning, retention and restricted backup permissions |

Suggested starting rate limits (adjust with realistic campus NAT and load tests, declare values in config): login 5 failures/15 min per email + 30/15 min per IP; register/resend/reset request 3/15 min per email + 20/15 min per IP; verify/reset submission 10/15 min per IP/challenge; message sends 30/min/student; reports 5/hour/student; upload 10/min/student. Add global service capacity limits and retry/backoff. Do not rely on only a single IP limit shared by college networks. Use reliable shared counters for multi-instance deployment or explicit single-instance pilot; never trust spoofable forwarding headers (configure known reverse proxy trust). Webhooks have distinct provider verification/size/availability controls; legitimate retries are not treated as duplicate student abuse.

### 7.1 Image uploads and access

- Authenticate and check listing/avatar ownership, state and version before accepting upload. Limit count, bytes (initial 5 MB/image), supported formats (JPEG/PNG/WebP), decoded dimensions/pixels and processing time. Verify actual bytes and decode/re-encode safely; do not rely on filename/MIME alone. Strip EXIF/location metadata, disallow SVG/HTML/executable/polyglot representations and arbitrary remote URL fetching. Use server-generated asset identifiers, maintained image decoder and constrained processing.
- Server signs provider upload or sends validated bytes through restricted backend adapter. Credentials server-only; no open unsigned presets. Store trusted asset identifier/type and stable metadata; user cannot delete or attach arbitrary publicId, transformed URL or path.
- Cloudinary HTTPS delivery alone is not private: default publicly delivered uploads must not expose campus-only photos. Require authenticated assets (including derived images) and time-limited protected delivery mechanism verified against configured plan. After authorized visibility/ownership check, issue short-lived media access (initial 5 minutes). A normal signed URL is not necessarily expiring; select actual expiring access or server-authorized streaming fallback. Never treat possession of a public URL, guessable publicId or cookie on frontend only as authorization. Use no-store/private delivery and do not persist temporary signatures.
- Short-lived links can still be shared before expiry; disclose this limitation internally, never present them as DRM. If instant revocation/private delivery is required or entitlement unavailable, stream through authorization-checked backend and fetch with authenticated client instead. Retain historical snapshot/report access where authorized, clean orphaned assets safely, and never delete media still referenced by a transaction/retained evidence.

### 7.2 Realtime and external contact

Validate explicit trusted Origin on Socket.IO handshake/transport (not just CORS), accept access JWT in auth payload rather than query URL, reject refresh tokens. Validate session/actor at join, message send/read and other protected operations; derive recipient rooms from server-side membership, not guessed IDs. Limit connection counts, message body size and event frequency. Re-check eligibility and token expiry during long-lived connections; close revoked sessions at once via sid/user mapping and revocation events. Enforce expiry even if no messages arrive; deliver protected events only to currently eligible authorized sockets. REST and socket actions share one service, validators and idempotency. Persist before broadcast, reconnect with fresh access token and authorized history; no private content in unrestricted logs. Contact is opt-in and limited to legitimate visible/linked context, does not send a message or create an order automatically.

### 7.3 Payments and external integration security

- Separate Razorpay test key ID/secret, webhook secret, Cloudinary and email credentials; use backend configuration only. Refuse non-test payment startup configuration, no live toggle or secret in Vite env/client payload. Public test checkout key is the only appropriate provider key exposed to buyer.
- Backend derives amount/currency/order mapping from immutable order snapshot. Verify checkout HMAC signature against server-stored provider order ID, separately verify webhook signature on original request bytes before trusting payload, use constant-time validated comparisons and trusted provider-side payment status reconciliation. File 10 owns exact protocols/test evidence.
- No client success/dismissal signal may mark payment settled. Signature verification does not alone authorize fulfillment; check identifiers, amount, currency, claim, expiry, trusted payment status, event deduplication and concurrency. Invalid signatures/data never confirm order. Pending/late/conflicting results go through review. Test payment success represents simulation, not actual seller money.
- Limit raw webhook size and do not expose public replay tooling. Persist minimal verified inbox evidence before 2xx; deduplicate and atomically process transitions, no external calls inside retryable DB transaction. Keep event and audit history; no automatic refund/payout or ordinary checkout split-settlement assumption.

## 8. Security operations, privacy and deployment gates

- Secret inventory: MongoDB URI, separate access/refresh signing keys, email challenge/outbox encryption key, email provider credentials, Cloudinary secret, Razorpay test key/secret and test-webhook secret. Generate unique strong values per environment, manage via secret store/environment injection, commit only placeholder .env.example. Rotate exposed keys immediately, revoke affected sessions, replay/reconcile outages and audit response. No secret in Git history, screenshots, Postman/exported env or frontend bundle.
- MongoDB Atlas least-privilege app user limited to application DB, restricted network/TLS, no broad world-open production access. Separate migration/backup/admin permissions; restrict audit/operational readers. Protect backups, test restore, no real student data in developer fixtures/logs. Use transaction-capable environments and verify critical indexes before serving traffic.
- Structured audit/security events: registration/verification outcome, throttling, login failures/success, resets, session revocation/replay, privileged moderation/status changes, payment signature failures, review resolution. Capture request/correlation ID, safe actor/target identifiers, reason/time and bounded metadata. Never log password, raw token, signature, cookie, contact or private message text. Alert on anomalous failures, webhook reconciliation backlog and repeated unauthorized actions; avoid disclosing secrets to ordinary admin.
- Data minimization: collect only necessary student/profile/contact data, opt-in contact defaults false, redact report identities and evidence from unrelated students, expose no credentials or provider internals. Define retention and authorized deletion/anonymization with campus policy owner; preserve required dispute/payment/order/audit history and backups under approved policy. Do not infer legal compliance or statutory retention periods.
- Admin provisioning via restricted one-time operational CLI/bootstrap with explicitly approved identity, secure initial password setup and no default/hardcoded admin credentials. Separate, protected operator access and audit. For initial closed test environment password+JWT is the defined app flow. Require approved strong MFA or separately secured MFA-enforced admin access before a real campus-wide deployment; that additional access-control integration must be approved and tested, not faked or assumed present.
- Dependency lockfiles, maintained libraries, reproducible CI, secret scanning, dependency vulnerability review, pre-deploy security tests. Configure allowed origin/proxy/URL and test-only provider assertions at startup; fail closed on missing keys or invalid settings. Keep a tested security incident response plan (disable affected access, investigate, rotate, revoke, reconcile, restore, notify authorized stakeholders).

## 9. Security acceptance criteria

Integration tests must use real authentication middleware and MongoDB session/transaction constraints, not mocked auth success. Exercise direct HTTP requests, sockets and frontend recovery as well as valid flows.

| ID | Test / required result |
| --- | --- |
| SEC-01 | Foreign, deceptive suffix and unapproved-domain emails rejected; duplicate canonical identity blocked; pending/external/suspended user cannot enter marketplace; no public admin creation. |
| SEC-02 | Verification single-use, purpose-bound and expiry checked even before TTL cleanup; resend supersedes; GET does not consume; unsolicited pending account cannot activate using link only; reset+new verification works. |
| SEC-03 | Bcrypt hash and salt in DB only; longer-than-allowed byte input rejected; generic credential failures; blocked common passwords and throttling; no secret in logs, responses or mail metadata. |
| SEC-04 | Correct JWT accepted; forged signature, wrong alg/issuer/audience/type, expired token, malformed required claims and refresh-as-access rejected; stale user/session/version denied. |
| SEC-05 | Rotation replaces digest, previous-token race yields bounded 409, genuine stale replay revokes session, forged token does not revoke arbitrary sid; refresh response lost requires safe recovery. |
| SEC-06 | Logout/password change/reset/suspension invalidate already issued access credentials and open sockets; restored account does not revive revoked sessions. |
| SEC-07 | Cookie flags/path/origin/header validated; malicious-origin refresh/login/logout and CORS misuse rejected; frontend stores no raw token in persistent web storage; safe retry after refresh. |
| SEC-08 | Cross-account order/wishlist/listing/messages/report/notification IDs blocked; ownership/role/mass-assignment/NoSQL input attempts rejected; admin report evidence minimal. |
| SEC-09 | Stale moderation revision, competing reservation, duplicate handoff/checkout and suspension race maintain atomic listing/order/payment invariants; audit/outbox written once. |
| SEC-10 | Invalid file types, forged content type, oversized/huge decoded image, arbitrary publicId and unauthorized upload/download denied; image metadata sanitized; no public access via unsigned media URL. |
| SEC-11 | Untrusted socket Origin/session/room blocked; expiry/revocation disconnects; private realtime history/delivery protected; spam limits and reconnect recovery work. |
| SEC-12 | Invalid provider signature/amount/order/currency and replayed/late events cannot falsely confirm; verified event durable and idempotent; no live credentials/charges/payouts enabled. |
| SEC-13 | Real frontend tests render hostile listing/chat text inert; safe external links/CSP and test checkout function; private/no-store responses and redaction checked. |
| SEC-14 | Deployment startup validates HTTPS/allowed origins/secrets/indexes; environment isolation, dependency/secret scans, backup restore and incident response verified; admin deployment access gate reviewed. |

**Completion condition:** all required authentication, authorization, security and failure-handling controls are implemented and tested across the full application. A working UI or a locally working JWT login alone is not evidence of secure completion.

## 10. Technical references

Official guidance for the implementation mechanics; CAMPUS CART's exact defaults and choices above are project-specific.

- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [OWASP CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)
- [RFC 8725 — JWT Best Current Practices](https://www.rfc-editor.org/rfc/rfc8725.html)
- [NIST SP 800-63B-4 — Authentication](https://pages.nist.gov/800-63-4/sp800-63b.html)
- [Cloudinary — Media Access Control and Authentication](https://cloudinary.com/documentation/control_access_to_media)
- [Cloudinary — Delivery Types](https://cloudinary.com/documentation/upload_parameters#delivery_types)
