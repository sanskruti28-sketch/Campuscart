# CAMPUS CART — System Architecture

**Document:** 04 of 15  
**Status:** Implementation baseline  
**Project:** CAMPUS CART — TCET student-exclusive second-hand marketplace  
**Architecture style:** Modular monolith (MERN)

## 1. Purpose and architectural goals

This document defines the application structure, module boundaries, runtime components, data flows, and key architectural decisions for CAMPUS CART. It is the implementation reference for building and testing the complete application, not a UI-only prototype.

The architecture must:

- Restrict marketplace access to authenticated, verified TCET students, with a separate admin role.
- Support students acting as both buyers and sellers without separate buyer/seller account roles.
- Keep business logic in clearly separated backend modules while deploying the API as one Node.js application.
- Protect listings, orders, reservations, conversations, and payment state through server-side authorization and validation.
- Integrate Supabase Storage, Razorpay Test Mode, email, WhatsApp contact links, and Socket.IO without making these services the source of truth for core marketplace records.
- Be testable locally and deployable using environment-specific configuration.
- Avoid assumptions that ordinary Razorpay checkout automatically splits or settles funds between marketplace participants.

## 2. High-level system context

```mermaid
flowchart TB
    Student[TCET Student Browser]
    Admin[Admin Browser]
    Frontend[React + Vite + Tailwind SPA]
    API[Express REST API]
    Socket[Socket.IO Gateway]
    DB[(MongoDB Atlas)]
    Storage[Supabase Storage]
    Razorpay[Razorpay Test Mode]
    Email[Email Provider]
    WhatsApp[WhatsApp Deep Link]

    Student --> Frontend
    Admin --> Frontend
    Frontend -->|HTTPS / JSON / JWT| API
    Frontend <-->|Socket.IO events| Socket
    API --> DB
    Socket --> DB
    API -->|Validated private bucket operations| Storage
    API -->|Create and verify test orders| Razorpay
    Razorpay -->|Webhook| API
    API -->|Verification and notifications| Email
    Frontend -->|User-initiated contact link| WhatsApp
```

### 2.1 Runtime components

| Component | Responsibility | Trust boundary |
|---|---|---|
| React SPA | Pages, forms, client-side navigation, API calls, socket client | Untrusted client |
| Express API | Authentication, validation, authorization, business rules, persistence, integrations | Primary application trust boundary |
| Socket.IO gateway | Authenticated real-time messaging and notification delivery | Authenticated connection boundary |
| MongoDB Atlas | Persistent users, listings, orders, reservations, messages, payments, reports and audit data | Private database network/credentials |
| Supabase Storage | Private `product-images` bucket for listing and avatar images, accessed only through the backend adapter | External media service |
| Razorpay Test Mode | Test checkout, payment status and signed webhook events | External payment provider |
| Email provider | Verification and transactional email delivery | External messaging service |
| WhatsApp | Optional user-initiated buyer/seller contact | External communication channel |

The frontend must never be trusted to enforce access control, calculate authoritative prices, decide payment success, or set protected business statuses.

## 3. Architectural style and deployment model

CAMPUS CART uses a **modular monolith**:

- One frontend application.
- One backend deployment containing independently organized domain modules.
- One MongoDB database, with collections separated by domain.
- One Socket.IO server attached to the backend HTTP server.
- External services accessed through dedicated adapters.

A modular monolith is preferred over microservices because the initial system is a college marketplace with a bounded deployment and a shared transactional data model. It reduces operational complexity while retaining clear module boundaries for future extraction if scale or team structure requires it.

### 3.1 Logical backend structure

```mermaid
flowchart TB
    Routes[Route Layer]
    Middleware[Middleware: Auth, Role, Validation, Rate Limit]
    Controllers[Controllers]
    Services[Domain Services]
    Repositories[Repositories / Mongoose Models]
    Adapters[Integration Adapters]
    DB[(MongoDB)]

    Routes --> Middleware
    Middleware --> Controllers
    Controllers --> Services
    Services --> Repositories
    Repositories --> DB
    Services --> Adapters
    Adapters --> Cloud[Supabase Storage]
    Adapters --> Pay[Razorpay]
    Adapters --> Mail[Email Provider]
```

Responsibilities:

- **Routes:** Declare HTTP method, path, middleware and controller.
- **Middleware:** Parse and validate authentication, role, request shape, rate limits and security controls.
- **Controllers:** Translate HTTP requests into service calls and format responses. Keep them thin.
- **Services:** Own business rules, state transitions, authorization checks and orchestration.
- **Repositories/models:** Encapsulate Mongoose schemas and database operations.
- **Adapters:** Encapsulate external provider SDKs and API calls.
- **Socket handlers:** Authenticate connections and delegate message operations to the same domain services used by REST endpoints.

Do not put business rules directly in React components, route definitions, or Socket.IO event handlers.

## 4. Frontend architecture

Use React with Vite and Tailwind CSS. Organize the frontend by feature rather than by a single large collection of generic components.

Suggested structure:

```text
client/
  src/
    app/
      App.jsx
      router.jsx
      providers/
    components/
      layout/
      common/
      forms/
    features/
      auth/
      marketplace/
      listings/
      wishlist/
      orders/
      reservations/
      messaging/
      notifications/
      dashboard/
      admin/
    services/
      apiClient.js
      socketClient.js
    hooks/
    utils/
    styles/
    main.jsx
```

### 4.1 Frontend responsibilities

- Render public, authenticated student, and admin routes.
- Maintain UI state such as filters, pagination, form state and modal visibility.
- Call the backend through a shared API client.
- Attach the access token using the agreed authentication mechanism.
- Establish Socket.IO connections only for authenticated users.
- Display server-authoritative listing, order, reservation and payment states.
- Provide loading, empty, validation, success and error states.
- Never store Razorpay secrets, database credentials, JWT signing secrets or Supabase Storage service-role credentials in the frontend bundle.

### 4.2 Routing and access

- Public routes may include landing, login, registration, email verification and public information pages.
- Student routes require a valid authenticated student session.
- Admin routes require a valid authenticated admin session and server-side admin authorization.
- Route guards improve user experience only; every protected API and socket action must independently authorize the user.
- A student can use buyer and seller features from the same account.

### 4.3 API client

Use one configured API client to centralize:

- Backend base URL from environment configuration.
- Authentication header or cookie handling, according to the selected token-storage strategy.
- JSON serialization and multipart upload handling.
- Consistent error normalization.
- Handling of expired or invalid sessions.
- Request cancellation where appropriate.

Do not blindly retry non-idempotent operations such as order creation or payment creation. Use explicit idempotency controls where defined by the API contract.

## 5. Backend module boundaries

Suggested structure:

```text
server/
  src/
    config/
      database.js
      env.js
      storage.js
      razorpay.js
    modules/
      auth/
      users/
      listings/
      moderation/
      wishlist/
      orders/
      reservations/
      payments/
      messaging/
      notifications/
      reports/
      analytics/
      admin/
    middleware/
      authenticate.js
      authorize.js
      validate.js
      rateLimit.js
      errorHandler.js
    sockets/
      index.js
      handlers/
    integrations/
      supabase/
      razorpay/
      email/
    shared/
      errors/
      constants/
      utils/
    app.js
    server.js
```

### 5.1 Module responsibilities

| Module | Owns |
|---|---|
| Auth | Registration, email verification, login, logout/session invalidation, password hashing and token issuance |
| Users | Student profile, account status and user lookup |
| Listings | Listing creation, editing, deletion, search, filters, sorting and listing lifecycle |
| Moderation | Listing review, approval/rejection, reports and moderation actions |
| Wishlist | User-to-listing saved relationships |
| Orders | Buyer/seller order records, order lifecycle and completion/cancellation rules |
| Reservations | Temporary listing holds, expiry and conflict prevention |
| Payments | Razorpay test orders, payment verification, webhook processing and offline payment records |
| Messaging | Conversation access, message persistence and read state |
| Notifications | In-app notifications and email dispatch orchestration |
| Reports | User/listing/order reports and their resolution |
| Analytics | Aggregated operational metrics for authorized admin views |
| Admin | Admin-only user management and administrative workflows |

A module may call another module's public service interface. Avoid direct access to another module's internal collections or private implementation. Cross-module operations must have a clearly defined owner and consistent transaction/state-transition rules.

## 6. Core domain relationships

The detailed field definitions belong in `DATABASE_DESIGN.md`. At the architectural level, the main relationships are:

```mermaid
erDiagram
    USER ||--o{ LISTING : creates
    USER ||--o{ WISHLIST_ITEM : saves
    LISTING ||--o{ WISHLIST_ITEM : appears_in
    USER ||--o{ ORDER : buys
    USER ||--o{ ORDER : sells
    LISTING ||--o{ ORDER : referenced_by
    LISTING ||--o{ RESERVATION : reserved_for
    USER ||--o{ RESERVATION : creates
    ORDER ||--o| PAYMENT : has
    USER ||--o{ CONVERSATION : participates
    CONVERSATION ||--o{ MESSAGE : contains
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ REPORT : submits
    LISTING ||--o{ REPORT : may_be_reported
```

Key rules:

- A user has one role: `student` or `admin`.
- A student may own listings and buy listings using the same account.
- Listing ownership must be checked on every seller-only mutation.
- A listing may have multiple historical reservation/order records, but conflicting active reservations must be prevented.
- A payment record must be linked to its relevant order and provider identifiers.
- Conversation access must be limited to its participants and authorized admins where an explicit moderation policy permits it.
- Deleting or deactivating a user must not silently erase financial or audit history.

## 7. Important application data flows

### 7.1 Registration and verification

```mermaid
sequenceDiagram
    actor Student
    participant UI as React App
    participant API as Auth API
    participant DB as MongoDB
    participant Mail as Email Provider

    Student->>UI: Submit college email and password
    UI->>API: POST registration
    API->>API: Validate TCET email policy
    API->>API: Hash password with bcrypt
    API->>DB: Create unverified student
    API->>Mail: Send verification link/code
    API-->>UI: Registration pending verification
    Student->>UI: Submit verification token
    UI->>API: Verify email
    API->>DB: Mark email verified
    API-->>UI: Verification success
```

The backend must validate the allowed college email domain and verification token. A client-side domain check is only a convenience. Unverified accounts must not gain marketplace privileges.

### 7.2 Listing publication and moderation

1. An authenticated student submits listing details and images.
2. The backend validates ownership context, input constraints and image rules.
3. Images are uploaded through the backend Supabase Storage adapter into the private `product-images` bucket.
4. The listing is stored with a moderation state such as `pending`.
5. An authorized admin reviews the listing.
6. The backend changes the moderation/publication state and records the action.
7. Only listings meeting the configured visibility rules appear in marketplace search.

Use explicit listing and moderation states; do not infer approval from the presence or absence of a timestamp.

### 7.3 Reservation and order creation

1. The buyer requests a reservation for an available listing.
2. The backend rechecks listing availability and prevents conflicting active reservations.
3. The backend creates a reservation with an expiry timestamp and changes the listing's availability state consistently.
4. The buyer proceeds to the selected payment method or coordinates an offline transaction.
5. The backend creates or updates the order according to the defined business transition.
6. Expired reservations are released by a reliable expiry process and are also checked lazily during relevant operations.
7. The listing becomes available again only if no valid reservation or completed sale prevents it.

Reservation creation must be concurrency-safe. Use an atomic conditional update and/or a MongoDB transaction where supported by the deployment configuration. A client-side availability check is never sufficient.

### 7.4 Online payment — Test Mode only

```mermaid
sequenceDiagram
    actor Buyer
    participant UI as React App
    participant API as Payment API
    participant DB as MongoDB
    participant RP as Razorpay Test Mode

    Buyer->>UI: Choose online test payment
    UI->>API: Request payment for eligible order
    API->>DB: Validate order and create pending payment record
    API->>RP: Create test order using secret key
    RP-->>API: Provider order ID
    API-->>UI: Checkout details and public key ID
    UI->>RP: Open test checkout
    RP-->>UI: Checkout result and signature fields
    UI->>API: Submit payment verification data
    API->>API: Verify signature using secret
    API->>DB: Persist verified result idempotently
    RP->>API: Signed webhook event
    API->>API: Verify webhook signature
    API->>DB: Idempotently reconcile payment/order state
```

Payment and order state must be determined by backend verification and verified webhook processing, not by a frontend success callback alone.

Mandatory payment constraints:

- Razorpay must remain in **TEST MODE ONLY** for the initial implementation.
- Use test API keys supplied through server environment variables.
- Never commit credentials or expose the secret key to the browser.
- Verify checkout signatures on the backend.
- Verify webhook signatures against the raw request body using the configured webhook secret.
- Store processed provider event IDs or equivalent deduplication keys and process events idempotently.
- Handle success, failure, cancellation, duplicate, delayed and out-of-order events safely.
- Reconcile reservation expiry and order state without allowing an expired reservation to become a completed sale.
- Do not enable live keys or production payment mode through a normal UI setting or automatic fallback.
- Do not assume standard Razorpay checkout provides automatic split settlement or seller payouts. Any future payout capability requires a separately approved marketplace settlement arrangement and a separate design review.

Detailed payment states, endpoints, signature requirements and webhook rules are defined in `PAYMENT_INTEGRATION.md`.

### 7.5 Real-time messaging

1. The client connects to Socket.IO with a valid authentication credential.
2. The server verifies the credential and loads the user identity and account status.
3. The client requests to join a conversation.
4. The server checks that the user is a participant before joining the room.
5. A message is validated, persisted, and then emitted to authorized participants.
6. Read/delivery state is updated through authenticated events or REST operations.
7. If a user is offline, persisted messages and notifications are available on the next session.

Persist a message before emitting it. Socket delivery is not proof of durable storage. REST endpoints should support conversation history and recovery after disconnects.

## 8. State ownership and consistency

MongoDB is the source of truth for users, listings, reservations, orders, payments, messages, reports and notifications.

External services provide capabilities, not authoritative application state:

- Supabase Storage stores media assets in the private `product-images` bucket; MongoDB stores their object paths, asset identifiers and metadata, and the backend mediates protected reads.
- Razorpay reports provider-side payment events; the backend verifies and reconciles them into internal payment/order states.
- Email delivery does not determine whether an account is verified; successful token verification does.
- Socket.IO transports events; MongoDB stores durable messages and notifications.

### 8.1 State-transition rules

- Define allowed state transitions in backend services.
- Reject invalid or stale transitions with a consistent conflict response.
- Use atomic database operations for inventory-like listing availability and reservation claims.
- Use MongoDB transactions for multi-document operations where available and necessary; do not assume transactions work on an unsupported local standalone deployment.
- Use unique indexes and idempotency keys to prevent duplicate critical records.
- Record timestamps in UTC and convert for display in the client.
- Make expiry checks server-authoritative. A scheduled cleanup job is useful, but correctness must not depend solely on the job running on time.

## 9. Security architecture

Security is applied at every boundary.

### 9.1 Identity and authorization

- Hash passwords with bcrypt using an appropriate work factor.
- Issue and validate JWTs using server-held secrets or keys.
- Enforce email verification before marketplace access.
- Enforce `student` and `admin` roles on the backend.
- Check resource ownership for listing edits/deletes, order access, reservation actions and conversation access.
- Do not accept a user ID, role, seller ID, payment status or moderation decision from the client as trusted authority.
- Apply rate limits to login, registration, verification, messaging and other abuse-prone endpoints.

### 9.2 API and application security

- Validate and normalize all request input on the server.
- Use secure CORS configuration, security headers and safe error responses.
- Prevent NoSQL injection and unsafe query construction.
- Limit request body and image upload size/type.
- Keep secrets in environment configuration or a managed secret store.
- Avoid logging passwords, tokens, payment secrets, full sensitive payloads or unnecessary personal data.
- Protect admin actions with authorization and audit records.
- Use HTTPS in deployed environments.
- Apply appropriate cookie flags if cookies are used for authentication.

### 9.3 Socket security

- Authenticate the socket handshake.
- Recheck conversation membership before room joins and message actions.
- Validate event payloads and enforce message length/rate limits.
- Never allow a client to select arbitrary room IDs and join without authorization.
- Disconnect or reject users whose accounts are disabled or whose credentials are invalid.

Detailed security requirements are in `AUTHENTICATION_AND_SECURITY.md`.

## 10. External integration boundaries

Keep provider-specific code behind adapters so the domain services do not depend on SDK details.

| Integration | Adapter responsibility | Failure behavior |
|---|---|---|
| Supabase Storage | Upload validated WebP bytes with `upsert: false`, confirm path/asset metadata, inspect for recovery, delete/cleanup when permitted | Keep listing unpublished or return a recoverable upload error; clean up orphan objects |
| Razorpay | Create test order, verify checkout signature, verify webhook signature, map provider events | Keep payment pending/unknown until verified; reconcile retries idempotently |
| Email | Send verification and transactional messages | Retry safely; expose resend flow with rate limits |
| WhatsApp | Generate user-initiated contact link from permitted contact details | Marketplace remains usable if WhatsApp is unavailable |
| Socket.IO | Deliver persisted messages and notifications | Clients reconnect and fetch missed durable data through REST |

Do not make an external provider call while holding a long-running database transaction. Use a deliberate sequence with pending records and reconciliation where a workflow spans MongoDB and an external provider.

## 11. Error handling and observability

### 11.1 API error contract

Use a consistent JSON error shape, for example:

```json
{
  "success": false,
  "error": {
    "code": "RESOURCE_CONFLICT",
    "message": "This listing is no longer available."
  }
}
```

Do not expose stack traces, secrets, raw database errors or provider credentials to clients. Use suitable HTTP status codes, including:

- `400` — invalid request
- `401` — missing or invalid authentication
- `403` — authenticated but not authorized
- `404` — resource not found or intentionally concealed
- `409` — state or concurrency conflict
- `422` — semantically invalid input
- `429` — rate limit exceeded
- `500` — unexpected server error
- `502` / `503` — external dependency or service availability failure, where appropriate

### 11.2 Logging

Use structured logs with request/correlation IDs. Log security-relevant events such as login failures, account status changes, admin actions, listing moderation, reservation conflicts, payment verification outcomes and webhook processing results.

Do not log passwords, JWTs, API secrets, webhook secrets, full payment credentials or unnecessary private message content.

### 11.3 Health checks

Provide:

- Liveness endpoint: confirms the backend process is running.
- Readiness endpoint: confirms required dependencies, especially MongoDB, are available.
- Operational logs for external integration failures and background task failures.

Do not expose detailed dependency diagnostics publicly.

## 12. Background and scheduled work

The initial modular monolith may run lightweight scheduled tasks in the backend process, provided the tasks are safe under restarts and multiple instances.

Required tasks include:

- Expire stale reservations.
- Reconcile pending payment/order states where provider confirmation is delayed.
- Retry eligible email/notification delivery.
- Clean up orphaned media when safe and traceable.

Every task must be idempotent. If multiple backend instances may run simultaneously, use a database lock/claim strategy or move scheduling to a single dedicated worker process. Never let a cleanup task release a listing that has a valid active reservation or completed order.

## 13. Environment and configuration boundaries

Maintain separate local, test and deployment configuration. Configuration must be validated at startup.

Expected categories include:

- Application environment and port.
- MongoDB connection string.
- JWT signing secret/key and token expiry settings.
- Allowed frontend origins.
- TCET email domain/verification settings.
- Supabase project URL, anon key and backend-only service-role key for the private `product-images` bucket.
- Razorpay **test** key ID, test key secret and webhook secret.
- Email provider configuration.
- Logging and rate-limit settings.

Only public configuration, such as the Razorpay test key ID where required by checkout, may be sent to the browser. Private credentials remain server-side. No live Razorpay credentials or automatic production activation are part of this initial architecture.

## 14. Scalability and evolution

The first release should prioritize correctness and maintainability over premature distributed infrastructure.

Potential future improvements, only when justified by measured demand:

- Add Redis for Socket.IO horizontal scaling, rate limits or distributed coordination.
- Move scheduled work to a dedicated worker/queue.
- Add a search engine if MongoDB search and indexes no longer meet measured needs.
- Add CDN/image transformation policies through Supabase Storage only after private-delivery and entitlement approval.
- Split a module into a service only when independent scaling, ownership or reliability requirements justify the operational cost.

Before scaling to multiple API instances, ensure shared socket coordination, background-job coordination, rate limiting and reservation concurrency controls are distributed rather than process-local.

## 15. Architecture acceptance criteria

The implementation conforms to this architecture when all of the following are true:

- [ ] The project is a working React/Vite/Tailwind frontend and Node/Express/Mongoose backend, not a static prototype.
- [ ] Backend code is separated into the defined domain modules with thin controllers and centralized middleware.
- [ ] Student and admin roles are enforced on every protected server operation.
- [ ] Students can both buy and sell with one student account.
- [ ] MongoDB is the source of truth for all core marketplace records.
- [ ] Listing availability and reservation claims are concurrency-safe.
- [ ] Moderation status controls public listing visibility.
- [ ] Socket.IO authenticates users and checks conversation membership before room access or message operations.
- [ ] Messages are persisted before real-time delivery and can be retrieved after reconnecting.
- [ ] Supabase Storage and email integrations are isolated behind adapters and handle failures safely.
- [ ] Razorpay is test-mode-only, with backend checkout signature verification and webhook signature verification.
- [ ] Payment webhook processing is idempotent and supports delayed, duplicate and out-of-order events.
- [ ] Reservation expiry and order/payment states are reconciled server-side.
- [ ] No live payment credentials, live activation path or assumed automatic seller split settlement exists.
- [ ] Environment variables are validated and secrets are not exposed in frontend code or logs.
- [ ] Automated tests cover module services, API authorization, critical state transitions, reservation concurrency, payment verification and webhook idempotency.
- [ ] Liveness/readiness checks and structured error/logging behavior are implemented.

## 16. Related documentation

- `PROJECT_OVERVIEW.md` — project scope and technology summary.
- `PRODUCT_REQUIREMENTS.md` — functional and non-functional requirements.
- `UI_UX_SPECIFICATION.md` — page structure and interaction requirements.
- `USER_WORKFLOWS.md` — end-to-end user journeys and state changes.
- `DATABASE_DESIGN.md` — collections, schemas, indexes and relationships.
- `API_SPECIFICATION.md` — REST endpoints, payloads and response contracts.
- `AUTHENTICATION_AND_SECURITY.md` — detailed identity, authorization and security controls.
- `PAYMENT_INTEGRATION.md` — Razorpay Test Mode, signatures, webhooks and payment lifecycle.
- `REALTIME_AND_EXTERNAL_INTEGRATIONS.md` — Socket.IO and provider integration details.
- `ADMIN_AND_MODERATION.md` — admin permissions and moderation processes.
- `TESTING_AND_QUALITY_ASSURANCE.md` — test strategy and release gates.
- `DEPLOYMENT_AND_ENVIRONMENT.md` — deployment topology and environment configuration.
- `IMPLEMENTATION_ROADMAP.md` — implementation sequence and milestones.
