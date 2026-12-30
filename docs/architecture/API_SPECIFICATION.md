# CAMPUS CART — API Specification

**Documentation file:** 08 / 15  
**Architecture:** REST JSON API with Express; MongoDB Atlas/Mongoose persistence; Socket.IO for realtime updates  
**Audience:** The single implementation agent building and testing the complete MERN application

This is the frontend/backend contract for CAMPUS CART. Implement every listed MVP route using actual authentication, domain services, persistence and integration behavior. Use the lifecycle rules in `USER_WORKFLOWS.md` (File 6) and the collections, enums, claim guards and transaction rules in `DATABASE_DESIGN.md` (File 7).

Authentication internals belong in File 9, payment protocols in File 10 and complete realtime/external integration contracts in File 11. Do not create parallel business logic in socket handlers or controllers.

## 1. API conventions

| Concern | Contract |
| --- | --- |
| Base path | `/api/v1`; development API host configurable; HTTPS outside local development |
| Transport | JSON requests/responses by default; multipart only for listed image routes; raw request bytes for Razorpay webhook |
| Versions | Versioned route namespace; breaking contract changes require coordinated frontend updates |
| Identifiers | MongoDB ObjectId represented by 24-character hex string; use `id` rather than `_id` in response DTOs |
| Time | ISO 8601 UTC date-time strings; display local time in UI; server clock authoritative |
| Money | `priceMinor` / `amountMinor` positive safe integer paise; `currency: "INR"`; no floating-point prices |
| Roles | Exactly `student` and `admin`; buyer/seller are order relationships |
| Authentication | Short-lived JWT in `Authorization: Bearer <accessToken>`; browser keeps access token in memory. Refresh uses rotated HttpOnly cookie; secure transport, restricted path/origin and CSRF protections. Reconcile implementation in File 9. |
| Pagination | 1-based `page`, default limit 20, maximum 100; concrete `page`, `limit`, `total`, `totalPages`, `hasMore` metadata; stable sort with ID tie-breaker |
| Caching | Private user/admin/checkout data: `Cache-Control: no-store`; never share authenticated results across users |
| Traceability | Server-generated request ID in `X-Request-ID` response header and envelope; redact secrets from request logs |

**Chosen implementation conventions:** page-number pagination, explicit action endpoints for guarded transitions, version checks on stale-sensitive moderation/listing edits, memory-only access tokens plus refresh cookie, and backend-mediated image uploads scoped to owned listing drafts. These are design decisions intended to keep Files 6–7 consistent; do not create extra roles, parallel reservation records, production payments or unapproved payout features.

### Access notation used below

- **P:** Public; registration/verification/account recovery and minimal health only.
- **S:** Authenticated ACTIVE, email-verified student.
- **A:** Authenticated ACTIVE admin, separately provisioned.
- **U:** Either S or A, subject to resource ownership/permissions.
- **B:** S who is the order buyer.
- **V:** S who is the order seller.
- **Party:** B or V for that specific order.
- **Provider:** Razorpay test-mode signature-authenticated webhook; no student JWT.

Role permission is necessary but insufficient. Every path ID, query selector and related ID must be checked against the actor's actual ownership, participation, visibility, account status and permitted business transition. Admin access to private messages/orders is restricted to legitimate moderation or review context; not a blanket frontend data dump.

### Validation, concurrency and idempotency

- Validate content type, body length, allowed keys, enum values, input lengths, query bounds and IDs. Reject unknown write fields, invalid types and unexpected query operators. Never pass request bodies or filters directly to Mongoose.
- Fields such as `sellerId`, `buyerId`, `userId`, `role`, `status`, `holdsClaim`, `paymentStatus`, `acceptedPaymentAttemptId` and price snapshots are assigned by authorized services, not writable through generic PATCH.
- Routes marked **K** require `Idempotency-Key` (UUID or comparable opaque key, max 128 chars). Scope it to authenticated actor + operation; compute a canonical request digest, including selected resource/path and meaningful body. For file uploads, include file-content hash. A retry with the same key and digest returns the original logical outcome or current processing state; conflicting payload returns 409. Do not replay credentials or signed sensitive payloads. Recheck authorization for retries. For DELETE and PUT, maintain natural idempotency even without a key.
- Routes marked **R** require `expectedVersion` from the last response in the JSON body, or query parameter for DELETE. On stale version, return 409 `VERSION_CONFLICT`; UI reloads before repeating the decision. Admin listing reviews additionally require the exact content revision. State-changing services always use guarded writes/transactions even when a client version is not required.
- Every payment attempt, exclusive claim, handoff acknowledgment and message send is individually protected by domain constraints; idempotency records alone do not prevent duplicates.
- Apply bounded, configurable per-IP/account/action limits to authentication, uploads, writes, messages, reports, search and provider reconciliation. Return 429 with Retry-After as appropriate.

## 2. Response envelopes and errors

Success (single resource or action result):

```json
{
  "success": true,
  "data": {
    "id": "65a000000000000000000001",
    "status": "ACTIVE"
  },
  "meta": {
    "requestId": "req_example",
    "serverTime": "2026-01-01T10:00:00.000Z"
  }
}
```

Success (paginated collection): `data` is an array; `meta` additionally contains `page`, `limit`, `total`, `totalPages`, `hasMore`. Page numbers start at 1. Reject invalid page/limit values or unknown query parameters such as `cursor` with 422 `VALIDATION_ERROR`; empty collections return 200 with an empty array. Preserve normal response envelope on actions; use 200 for successful soft deletion rather than a body with 204.

Error:

```json
{
  "success": false,
  "error": {
    "code": "LISTING_UNAVAILABLE",
    "message": "This item is no longer available.",
    "details": []
  },
  "meta": {
    "requestId": "req_example",
    "serverTime": "2026-01-01T10:00:00.000Z"
  }
}
```

Use machine-readable error codes; messages are safe user-facing strings. For field validation, details may contain `{field, code, message}`. Do not include stack traces, raw database errors, provider payloads, account-existence hints or unrelated IDs. Map Mongoose validation/duplicate-key/transaction conflicts into domain responses.

| HTTP | Codes / purpose |
| --- | --- |
| 200 | Read, update, acknowledged action, idempotent replay, safe no-op |
| 201 | Resource created (include Location where meaningful) |
| 202 | Accepted email request, durable asynchronous reconciliation/integration work whose outcome is not yet known |
| 400 | INVALID_REQUEST, INVALID_ID, MISSING_IDEMPOTENCY_KEY, INVALID_WEBHOOK_SIGNATURE, INVALID_PAYMENT_SIGNATURE |
| 401 | AUTH_REQUIRED, INVALID_CREDENTIALS, SESSION_EXPIRED, INVALID_TOKEN |
| 403 | FORBIDDEN, EMAIL_VERIFICATION_REQUIRED, ACCOUNT_RESTRICTED, SELF_PURCHASE_NOT_ALLOWED |
| 404 | NOT_FOUND; nonexistent or inaccessible private object, do not reveal its existence |
| 409 | VERSION_CONFLICT, INVALID_STATE, LISTING_UNAVAILABLE, PRICE_CHANGED, RESERVATION_EXPIRED, IDEMPOTENCY_CONFLICT, PAYMENT_IN_PROGRESS, PAYMENT_REVIEW_REQUIRED |
| 413 / 415 | PAYLOAD_TOO_LARGE / UNSUPPORTED_MEDIA_TYPE |
| 422 | VALIDATION_ERROR, INVALID_COLLEGE_EMAIL, INVALID_CHALLENGE, INVALID_FILTER |
| 429 | RATE_LIMITED |
| 500 / 503 | INTERNAL_ERROR / SERVICE_UNAVAILABLE; safe retry guidance and trace ID |

An HTTP 200/202 on a payment action does not mean a successful payment: inspect returned order/payment state. Return 200 with the existing logical result on a completed creation replay (202 if still processing) and optionally meta.replayed=true; never create another resource.

## 3. Public response DTOs (allowlists)

Notation: `?` means optional; arrays may be empty. Schemas below are API projections, not raw Mongoose documents. Date/time fields use the conventions above.

| DTO | Fields |
| --- | --- |
| SelfUser | id, name, email, role, status, emailVerifiedAt?, profile {avatarUrl?, department?, year?, bio?}, contact {whatsappEnabled, emailContactEnabled, whatsappNumber?, contactEmail?}, createdAt |
| StudentSummary | id, name, avatarUrl?, department? (only if permitted by profile privacy) |
| Category | id, name, slug, sortOrder |
| Image | publicId, secureUrl, width?, height?, format? (only approved asset references) |
| ListingSummary | id, title, category {id,name,slug}, condition, priceMinor, currency, thumbnailUrl?, status, publishedAt?, seller: StudentSummary, viewer {isOwner,isWishlisted,canReserve} |
| ListingDetail | ListingSummary + description, images: Image[], contentRevision, updatedAt, permittedActions[], version/claimOrderId/soldOrderId/moderation for owner/admin when applicable |
| OwnerListing | ListingDetail with all owned draft/submission states and present content; owner/admin-only `version`, `claimOrderId?`, `soldOrderId?` and `moderation` summary {contentRevision,action,reason?,createdAt}; paginated moderation history comes from the review-history route; drafts may omit incomplete required fields |
| OrderSummary | id, itemSnapshot {title,condition,categoryId,categoryName,image?,contentRevision,priceMinor,currency}, buyer: StudentSummary, seller: StudentSummary, listingId, amountMinor, currency, paymentMethod, status, paymentStatus, reservation {reservedAt,expiresAt,confirmedAt?,releasedAt?}, createdAt, updatedAt, permittedActions[] |
| OrderDetail | OrderSummary + offline? {arrangementConfirmedAt?,buyerPaidAt?,sellerReceivedAt?}, handoff {buyerReceivedAt?,sellerHandedOverAt?}, confirmedAt?, completedAt?, cancelledAt?, expiredAt?, reviewReason? (safe summary), version |
| OrderEvent | id, eventType, actorType, fromStatus?, toStatus?, reasonCode?, createdAt, permitted safe details |
| Conversation | id, listingId, listingPreview? (safe current/historical fields), otherParticipant: StudentSummary, orderId?, state, lastMessageAt?, lastMessagePreview?, unreadCount |
| Message | id, conversationId, senderId, clientMessageId (visible to sender only if necessary), body (or redacted placeholder), status, createdAt |
| Notification | id, type, title, body, targetType?, targetId?, createdAt, readAt? |
| StudentReport | id, targetType, targetId (only own authorized reference), reasonCode, status, createdAt, resolvedAt?, safeResolutionSummary? |
| AdminReport | StudentReport + reporterId, reporter {id,name}?, description?, evidenceImages [{publicId,format,secureUrl under /admin/reports/:reportId/media/:ref}], assignedAdminId?, resolvedBy?, restricted resolution notes/code, version |
| AdminUser | id, name, email, role, status, emailVerifiedAt?, createdAt, lastLoginAt?, statusReason?, statusChangedAt? |
| AdminOrder | OrderDetail + holdsClaim, acceptedPaymentAttemptId?, restricted review facts and sanitized payment-attempt summaries |

Never return passwordHash, challenge digests, session refresh digests, raw JWTs except the access token returned specifically on login/refresh, secrets, eligibility/internal counters, unrestricted provider payloads or unrelated private fields. Use per-route projections/serializers instead of spreading entire documents. Do not include seller contact fields in marketplace DTOs; use the dedicated consent-checked contact route.

`permittedActions` is computed server-side for UX (e.g., EDIT, SUBMIT, WITHDRAW, RESERVE, PAY_TEST, CANCEL, REQUEST_REVIEW, CONFIRM_OFFLINE_ARRANGEMENT, REPORT_PAID, ACKNOWLEDGE_RECEIPT_OF_PAYMENT, CONFIRM_ITEM_RECEIPT, CONFIRM_HANDOFF). It is not authorization and must be recalculated at mutation time. Remove ineligible actions even if a browser has an older response.

## 4. Account and profile APIs

### 4.1 Authentication

| Method and route | Access | Request body | Success / behavior |
| --- | --- | --- | --- |
| GET /auth/registration-options | P | — | 200 {emailDomains}: configured exact email domains accepted for student registration |
| POST /auth/register | P | name, email, password, passwordConfirmation, acceptTerms=true | 202 generic verification response for eligible address; create/reuse pending student and enqueue verification; no role input |
| POST /auth/verify-email | P | token | 200 verified result; atomically consume valid challenge; never issues admin role |
| POST /auth/resend-verification | P | email | 202 generic response; rate-limited rotate/enqueue for eligible pending account |
| POST /auth/login | P | email, password | 200 {user: SelfUser, accessToken, expiresIn}; set refresh cookie; invalid credentials safely rejected |
| POST /auth/refresh | Valid refresh session + CSRF/origin guard | empty | 200 {user,accessToken,expiresIn}; rotate cookie; recheck user/session/authVersion |
| POST /auth/logout | Current session (bearer and/or valid refresh cookie with CSRF guard) | empty | 200 {loggedOut:true}; revoke applicable session and clear cookie; safe no-op for absent session |
| POST /auth/forgot-password | P | email | 202 generic response; enqueue reset for eligible account |
| POST /auth/reset-password | P | token, password, passwordConfirmation | 200 {reset:true}; consume challenge, update hash, revoke affected sessions; fresh login required |

Record required terms acceptance with the applicable policy version and timestamp in a restricted account/audit record. Send verification/reset link to frontend route; frontend submits token in POST body, not an API URL. Use limited-life, single-use challenges and generic resend/forgot responses, avoid logging token/password, and preserve original college-email domain allowlist. Login of known unverified account after valid credentials may return EMAIL_VERIFICATION_REQUIRED; do not disclose account status to unauthenticated guessing attempts. Account suspension must invalidate sessions and block future protected calls.

### 4.2 Self profile and contact

| Method and route | Access | Input | Success / rules |
| --- | --- | --- | --- |
| GET /me | U | — | 200 SelfUser |
| PATCH /me | U | Allowlisted name, profile {department?,year?,bio?}, contact {whatsappEnabled?,whatsappNumber?,emailContactEnabled?} | 200 SelfUser; preserve omitted fields; explicit clear rules |
| PUT /me/avatar | U, K | multipart field image | 200 SelfUser; backend validates/uploads and associates owned avatar |
| DELETE /me/avatar | U | — | 200 SelfUser; clear reference; safe asset cleanup |
| POST /me/change-password | U | currentPassword, password, passwordConfirmation | 200 {changed:true}; revoke affected sessions, require login |
| GET /listings/:listingId/contact | S | listingId | 200 allowed channels only (whatsappNumber? and verified contact email?); seller consent and visibility/authorized context required |

Do not allow email, admin role, verification status or account status edits via profile. For MVP, email contact uses the verified account's college email only when opted in; a separate alternate address would require its own approved verification flow. Contact returns nothing for opted-out channels, self-contact or inappropriate visibility; never sends an external message automatically. WhatsApp number normalized to international format and shown only with consent. Validate profile edits even when relationship-specific permissions differ.

## 5. Marketplace, listings and uploads

### 5.1 Browsing

Visitors may browse without registering. The guest catalog is read-only and excludes seller identity, contact channels, provider identifiers and account-specific fields. It uses the same publication, category and seller eligibility rules as student discovery. Product photo requests recheck those rules. Student-only routes below retain their existing access requirements.

| Method and route | Access | Query / input | Response |
| --- | --- | --- | --- |
| GET /categories | P | — | 200 Category[] of enabled categories |
| GET /catalog | P | Same filters, sort and pagination as GET /listings | 200 public product summaries |
| GET /catalog/:listingId | P | listingId | 200 public product detail or 404 |
| GET /media/catalog/:listingId/images/:index | P | size? | Current published product image or 404 |
| GET /listings | S | q?, categoryId?, condition?, minPriceMinor?, maxPriceMinor?, sort?, page?, limit? | 200 ListingSummary[]; eligible ACTIVE listings only |
| GET /listings/:listingId | S | listingId | 200 ListingDetail if discoverable, owned, or safe linked/unavailable context; otherwise 404 |
| GET /me/listings | S | status?, page?, limit? | 200 OwnerListing[] for current seller including drafts/history |
| GET /me/listings/:listingId/reviews | S owner | page?, limit? | 200 owned listing moderation decisions, safe reasons and dates |

Search semantics: trim query; bound length (default 100 characters); match keywords in title/description via chosen database search mechanism. Category exact ID, condition enum LIKE_NEW / GOOD / FAIR / POOR; combine filters using AND. Reject negative prices or minimum greater than maximum. Sort values `newest` (default), `oldest`, `price_asc`, `price_desc` with stable ID tie-breaker. Pages are 1-based and bounded to a maximum `limit` of 100; validate integer bounds and reset to page 1 when filters or sort change.

Example: `GET /api/v1/listings?categoryId=65a000000000000000000010&minPriceMinor=10000&maxPriceMinor=100000&sort=price_asc&limit=20`.

Search excludes drafts, rejected, reserved, sold, withdrawn and removed listings; eligibility must include current seller status, current moderation revision and category enablement. A previously saved/listed unavailable item can show restricted summary only; do not make it purchasable or expose hidden content.

### 5.2 Seller operations

| Method and route | Access | Input | Response / transition |
| --- | --- | --- | --- |
| POST /listings | S, K | Optional title, description, categoryId, condition, priceMinor | 201 OwnerListing; create DRAFT, INR, seller=actor |
| PATCH /listings/:listingId | S owner, K, R | Allowlisted changed title/description/categoryId/condition/priceMinor; expectedVersion | 200 OwnerListing; material changes clear approval and require review |
| POST /listings/:listingId/images | S owner, K, R | multipart image (one file), expectedVersion | 201 OwnerListing with appended validated Supabase Storage image |
| DELETE /listings/:listingId/images/:imagePublicIdEncoded | S owner, R | URL-encoded opaque image reference; expectedVersion query | 200 OwnerListing; remove owned attachment and schedule eligible cleanup |
| PUT /listings/:listingId/image-order | S owner, K, R | imagePublicIds (exact permutation of owned current image IDs), expectedVersion | 200 OwnerListing; no new assets |
| POST /listings/:listingId/submit | S owner, K, R | expectedVersion | 200 OwnerListing; DRAFT or REJECTED -> PENDING_REVIEW; current pending revision duplicate is safe no-op |
| DELETE /listings/:listingId | S owner, R | expectedVersion query | 200 {id,status:"WITHDRAWN",version}; soft-withdraw eligible listing; preserve history |

For image removal use URL-safe base64url encoding of the stored publicId in the path (rather than raw slash-containing IDs); decode and match a current image, never pass untrusted references directly to Supabase Storage. Upload is authorized, bounded and server-mediated; no client-supplied arbitrary public ID, URL, secret or storage credentials. Validate image bytes/type/size and ownership; use durable idempotency and cleanup for orphaned upload on failed association. Do not remove an asset still required by a retained snapshot or report. File 11 specifies upload details.

Drafts may be incomplete; submission requires valid title, description, enabled category, condition, positive price and valid image count per File 7. Material text/image/order edits of an ACTIVE listing move it to PENDING_REVIEW; increment contentRevision, clear approval. Edits of pending listings create a new pending revision; admin approval of the old revision fails. Require complete valid submission content for material edits to ACTIVE or PENDING_REVIEW listings; use DRAFT or REJECTED for incomplete content. Reject reserved/sold listing mutations, review bypass, and any withdrawal that breaks an outstanding order. Treat repeated requests against an already withdrawn resource as no-op if authorized and logically identical.

Example draft creation (headers include Bearer token and Idempotency-Key):

```json
{
  "title": "Engineering Mathematics Textbook",
  "description": "Used book in good condition.",
  "categoryId": "65a000000000000000000010",
  "condition": "GOOD",
  "priceMinor": 35000
}
```

Server generates listing ID, status DRAFT, contentRevision, currency and version. Upload image(s), then submit with returned current expectedVersion. Admin review is a separate endpoint.

## 6. Wishlist API

| Method and route | Access | Input | Success |
| --- | --- | --- | --- |
| GET /me/wishlist | S | page?, limit? | 200 array of {listingId,createdAt,availability,listing?}; own entries only |
| PUT /me/wishlist/:listingId | S | empty | 201 if created; 200 if already present |
| DELETE /me/wishlist/:listingId | S | — | 200 {listingId,saved:false}; no-op if absent |

Add only eligible discoverable items (if saved earlier, allow safe retrieval/removal). Enforce unique user/listing pair. `availability`: AVAILABLE / UNAVAILABLE. Unavailable but authorized historical summary may be returned; if removed/inaccessible, no hidden description, images or seller data. Wishlist membership does not create a reservation.

## 7. Reservation and order APIs

One order resource with an embedded reservation; there is no independent reservation ID or collection. A student's buy/sell view is derived from buyerId/sellerId, never from a separate role.

| Method and route | Access | Input | Response / behavior |
| --- | --- | --- | --- |
| POST /orders | S, K | listingId, paymentMethod (ONLINE_TEST / OFFLINE), expectedPriceMinor, expectedContentRevision | 201 OrderDetail, status RESERVED; 409 if unavailable, stale revision/price or ineligible claim |
| GET /me/orders | S | side=buying or selling (required), status?, paymentMethod?, page?, limit? | 200 OrderSummary[] scoped to actor and side |
| GET /orders/:orderId | Party | orderId | 200 OrderDetail; server time and authoritative expiry |
| GET /orders/:orderId/events | Party | page?, limit? | 200 OrderEvent[] safe participant history |
| POST /orders/:orderId/cancel | B, K | reasonCode?, note? | 200 cancelled order if safe; 202 review/processing if unresolved payment must be reconciled; confirmed cancellation requires review |
| POST /orders/:orderId/request-review | Party, K | reasonCode, description? | 200 or 202 OrderDetail; create/link order report and hold/review when appropriate |
| POST /orders/:orderId/offline/confirm-arrangement | V, K | empty | 200 OrderDetail; valid OFFLINE reservation -> CONFIRMED |
| POST /orders/:orderId/offline/report-payment | B, K | empty | 200 OrderDetail; record buyer statement paid |
| POST /orders/:orderId/offline/acknowledge-payment | V, K | empty | 200 OrderDetail; record seller statement received |
| POST /orders/:orderId/handoff/confirm-receipt | B, K | empty | 200 OrderDetail; buyer confirms receipt |
| POST /orders/:orderId/handoff/confirm-delivery | V, K | empty | 200 OrderDetail; seller confirms handoff |

A seller cannot cancel/drop a valid exclusive claim by editing or deleting a listing; use request-review for seller cancellation or post-confirmation disputes. Never accept client timestamps, paid amounts, buyerId/sellerId or alternate recipient IDs. Offline payment endpoints require confirmed OFFLINE order and appropriate participant. Buyer and seller statements are separately persisted; offline status acknowledges direct payment only after both required statements. For ONLINE_TEST, verified accepted test success is required before handoff confirmation. Completion happens automatically in guarded server logic when the required payment and both handoff acknowledgments are valid; duplicate confirmations return the authoritative existing outcome. A contested order cannot be completed via student commands while review is required.

Example reservation request:

```json
{
  "listingId": "65a000000000000000000002",
  "paymentMethod": "ONLINE_TEST",
  "expectedPriceMinor": 35000,
  "expectedContentRevision": 2
}
```

Example response (abbreviated OrderDetail; illustrative IDs/timestamps):

```json
{
  "success": true,
  "data": {
    "id": "65a000000000000000000005",
    "listingId": "65a000000000000000000002",
    "status": "RESERVED",
    "paymentMethod": "ONLINE_TEST",
    "paymentStatus": "TEST_PENDING",
    "amountMinor": 35000,
    "currency": "INR",
    "reservation": {
      "reservedAt": "2026-01-01T10:00:00.000Z",
      "expiresAt": "2026-01-01T10:15:00.000Z"
    },
    "handoff": {},
    "version": 0,
    "permittedActions": ["PAY_TEST", "CANCEL"]
  },
  "meta": {
    "requestId": "req_example",
    "serverTime": "2026-01-01T10:00:00.000Z"
  }
}
```

The 15-minute expiry in the illustration is not a fixed commitment; actual deadline is server-configured. Server checks expiry and the current claim, not countdown state. Two concurrent buyers cannot both receive successful reservations. If price/revision changed, return 409, refresh listing and require buyer acknowledgement before retry. State enums: RESERVED, CONFIRMED, COMPLETED, CANCELLED, EXPIRED, REVIEW_REQUIRED. See File 7 for claim/payment invariants. Status and payment state are separate; do not provide generic `PATCH /orders/:id/status`.

## 8. Online payment API — Razorpay TEST MODE ONLY

All online orders and provider requests use Razorpay test credentials, with test labels throughout. There is no live toggle, real charge/settlement, payout or split-payment API. Checkout is a child of the existing ONLINE_TEST order, not a second marketplace order.

| Method and route | Access | Input | Success / behavior |
| --- | --- | --- | --- |
| POST /orders/:orderId/payment/checkout | B, K | empty | 200 ready checkout data or 202 processing (including uncertain creation); creates/reuses one provider test order per internal order |
| POST /orders/:orderId/payment/verify | B, K | razorpay_order_id, razorpay_payment_id, razorpay_signature | 200 verified/reconciled OrderDetail or 202 processing; invalid/mismatch rejected; never accept client success alone |
| POST /orders/:orderId/payment/dismissed | B, K | reason (DISMISSED or CLIENT_FAILURE), optional sanitized errorCode | 200 current order; record client signal only, not authoritative provider status |
| GET /orders/:orderId/payment | Party | — | 200 {orderId,mode:"TEST",paymentStatus,checkoutState?,canRetry,requiresReview,orderStatus}; no secret or signature |
| POST /webhooks/razorpay | Provider | original raw bytes; signature header; event ID when present | 200/202 only after verified event durably accepted or duplicate accounted for; 400 invalid signature, 503 if persistence unavailable |

### Checkout response

Ready (`data` projection):

```json
{
  "state": "READY",
  "mode": "TEST",
  "orderId": "65a000000000000000000005",
  "checkout": {
    "key": "rzp_test_PLACEHOLDER",
    "order_id": "order_PLACEHOLDER",
    "amount": 35000,
    "currency": "INR",
    "name": "CAMPUS CART (TEST MODE)"
  },
  "reservationExpiresAt": "2026-01-01T10:15:00.000Z"
}
```

Pending/uncertain: return 202 with `{state:"PROCESSING",mode:"TEST",orderId,paymentStatus:"TEST_PROCESSING",pollAfterMs}`; do not return checkout parameters before provider order mapping is durably stored and claim is eligible. A 409 PAYMENT_REVIEW_REQUIRED directs UI to current order/review status; not a fake checkout failure. Backend obtains amount/currency from immutable snapshot. The returned public test key is not a secret; never serialize key secret or webhook secret.

### Verification and webhook reconciliation

```json
{
  "razorpay_order_id": "order_PLACEHOLDER",
  "razorpay_payment_id": "pay_PLACEHOLDER",
  "razorpay_signature": "SIGNED_RESULT_PLACEHOLDER"
}
```

1. Verify checkout signature using the server's stored provider order reference and test credential; validate supplied provider order/payment identifiers against trusted mappings. Reconcile trustworthy provider payment state, amount and currency before accepting success.
2. Mount dedicated webhook route before general JSON parsing (or preserve original signed bytes). Validate `X-Razorpay-Signature` using webhook secret on original body; separate from checkout signature verification. Then parse allowlisted event data. Use `x-razorpay-event-id` for duplicate detection when present; fallback as designed in File 7. Respond 2xx only after durable verified inbox acceptance, not mere receipt in memory.
3. Apply accepted payment and order transition atomically under File 7 constraints; do not confirm after expiry, reassign another order's item, or downgrade verified success on out-of-order evidence. An unlinked or late verified success becomes a durable reconciliation/review case.
4. Handle client failure/dismissal, delayed callbacks/webhooks, network interruption and reconciliation. UI polls payment/order API with bounded backoff, also consumes authorized realtime order updates. Retry checkout only when server reports it safe and reservation valid.
5. Expiry or cancellation waits for unresolved payment/provider creation state to reconcile, or creates review hold. Keep test payment evidence, never promise automatic refund/payout. Future seller payouts require separately approved marketplace settlement arrangements.

```mermaid
sequenceDiagram
    actor B as Buyer
    participant API as Order and payment API
    participant GW as Razorpay Test Mode
    participant DB as Durable MongoDB state
    B->>API: POST orders with reviewed item and price
    API->>DB: Atomic exclusive claim
    API-->>B: RESERVED plus expiry
    B->>API: POST payment/checkout
    API->>DB: Persist checkout operation
    API->>GW: Create or reuse test provider order
    API->>DB: Save mapping
    API-->>B: Test checkout options or processing
    B->>GW: Test checkout
    GW-->>B: Checkout result
    par Checkout result
        B->>API: POST payment/verify
    and Provider callback
        GW->>API: Signed webhook
        API->>DB: Verify and persist event inbox
        API-->>GW: Accepted after durable write
    end
    API->>DB: Reconcile and conditionally confirm once
    B->>API: GET order or payment status
    API-->>B: Verified result or processing/review
```

Payment status values are exact from File 7: TEST_PENDING, TEST_PROCESSING, TEST_SUCCEEDED, TEST_FAILED, TEST_REVIEW_REQUIRED (online); OFFLINE_PENDING, OFFLINE_BUYER_REPORTED, OFFLINE_ACKNOWLEDGED, OFFLINE_DISPUTED (offline). A client dismissal does not set TEST_FAILED without trusted evidence. Implementation and test-provider configuration are detailed in File 10.

## 9. Messaging and Socket.IO contract

| Method and route | Access | Input | Response |
| --- | --- | --- | --- |
| POST /conversations | S, K | listingId, orderId? | 201 Conversation if new; 200 reused; derive seller/buyer from authorized context |
| GET /conversations | S | page?, limit? | 200 Conversation[] for participant only |
| GET /conversations/:conversationId | S participant | — | 200 Conversation |
| GET /conversations/:conversationId/messages | S participant | page?, limit? | 200 Message[]; page 1 is the newest page, each page returned ascending by sequence, metadata supplies page/total/hasMore |
| POST /conversations/:conversationId/messages | S participant | clientMessageId, body | 201 saved Message; 200 on identical retry; conflict on reused ID with different body |
| PUT /conversations/:conversationId/read | S participant | lastReadMessageId | 200 {conversationId,lastReadMessageId,unreadCount}; mark through valid message, never backwards |

For order-linked chat, seller may start/reuse conversation with the order's verified buyer; from ordinary listing context, only another verified student can open conversation with seller. Validate both actors' active eligibility for new sending, order/listing context, and conversation membership. Removed/moderated message body redacts for normal readers. Restriction does not permit an unrelated user to retrieve history. History is ordered by monotonic `sequence` and retrieved with page-number pagination: reconnect/recovery fetches newest pages until it overlaps with known message IDs, so no message is skipped or duplicated without trusting socket delivery. Read state is tracked by participant sequence markers; `lastReadMessageId` maps to its stored sequence and only moves forward.

Socket.IO uses the same authenticated session, domain service and DTOs. Contract outline (File 11 defines full lifecycle, event payloads and delivery/reconnection behavior):

| Direction | Event | Payload / behavior |
| --- | --- | --- |
| Client -> server | conversation:join | {conversationId}; validate membership and session; acknowledge |
| Client -> server | conversation:leave | {conversationId}; leave authorized room |
| Client -> server | message:send | {conversationId,clientMessageId,body}; same service as REST; acknowledge saved Message/error |
| Client -> server | conversation:read | {conversationId,lastReadMessageId}; same service as REST |
| Server -> participant room | message:new | Persisted Message DTO |
| Server -> participant room | conversation:updated | Conversation projection appropriate to recipient (never other participant's private unread state) |
| Server -> authorized user room | notification:new | Notification DTO |
| Server -> authorized order participants | order:updated | safe OrderDetail/summary, or ID/version requiring authorized refetch |
| Server -> seller | listing:updated | Owned listing ID/status/version for authorized refetch |

Use JWT in socket auth handshake (not URL query); validate session/current account state on each protected action, disconnect revoked/suspended sessions, authorize each join, no arbitrary room subscription. Broadcast only after persistence, from committed outbox effects. At-least-once delivery is possible; deduplicate updates by stable IDs/version and reload durable REST state on reconnect. REST send fallback and socket send share the clientMessageId. Do not introduce payment/approval/status-changing socket commands or trust socket events as payment verification.

## 10. Reports, notifications and student dashboards

| Method and route | Access | Input | Response |
| --- | --- | --- | --- |
| POST /reports | S, K | targetType (LISTING / USER / MESSAGE / ORDER), targetId, reasonCode, description? | 201 StudentReport; validate access to target; no automatic moderation outcome |
| GET /me/reports | S | status?, page?, limit? | 200 own StudentReport[] |
| GET /me/reports/:reportId | S reporter | — | 200 StudentReport with safe resolution summary |
| GET /me/notifications | U | unreadOnly?, page?, limit? | 200 own Notification[] |
| GET /me/notifications/unread-count | U | — | 200 {unreadCount} |
| PUT /me/notifications/:notificationId/read | U owner | empty | 200 Notification; idempotent |
| POST /me/notifications/read-all | U, K | empty | 200 {unreadCount}; mark eligible notifications through server action cutoff |
| GET /me/dashboard | S | — | 200 {buying:{countByStatus,wishlistCount,activeOrders},selling:{listingCountByStatus,orderCountByStatus,activeOrders},unreadNotifications,unreadConversations}; activeOrders are up to 5 current reservations/confirmed/review orders for that party |

Report reason codes: MISLEADING_LISTING, PROHIBITED_ITEM, SPAM, HARASSMENT, FRAUD_SUSPECTED, ORDER_DISPUTE, OTHER (require description for OTHER; validate reason against target type). Use bounded text (default description max 2,000 characters). Report evidence is retained securely via authorized references to existing records; no arbitrary evidence URLs or unrelated private object reads. Order-specific request-review creates or links a report with order context and appropriate review reason. Dashboard counts are derived from persisted records, not mock values; lists are retrieved via dedicated paginated endpoints.

## 11. Admin API

All routes below require A. Apply request-scoped authorization, safe projections, minimal necessary evidence, reasoned actions and immutable audit logs. Never grant admin through public registration or role-edit requests. Admin cannot bypass exclusive claims, verified payment conditions or immutable history.

| Method and route | Query/body | Successful response / rule |
| --- | --- | --- |
| GET /admin/dashboard | from?, to?, timezone? | 200 aggregated metrics (see §12) |
| GET /admin/users | q?, status?, page?, limit? | 200 AdminUser[] |
| GET /admin/users/:userId | — | 200 AdminUser |
| POST /admin/users/:userId/suspend | reasonCode, reason; K | 200 AdminUser; block user, revoke sessions, trigger linked order review |
| POST /admin/users/:userId/restore | reason; K | 200 AdminUser; restore eligibility only if verified and otherwise valid |
| GET /admin/listings | status?, categoryId?, sellerId?, q?, page?, limit? | 200 admin-authorized listing summaries |
| GET /admin/listings/:listingId | — | 200 listing with moderation revision, safe ownership and claim context |
| GET /admin/listings/:listingId/reviews | page?, limit? | 200 review history |
| POST /admin/listings/:listingId/approve | expectedVersion, contentRevision; K,R | 200 listing; exact eligible PENDING_REVIEW revision becomes ACTIVE |
| POST /admin/listings/:listingId/reject | expectedVersion, contentRevision, reason; K,R | 200 listing; exact pending revision becomes REJECTED |
| POST /admin/listings/:listingId/remove | expectedVersion, reason; K,R | 200 listing, REMOVED; preserve claim and route linked order for review if needed |
| GET /admin/reports | status?, targetType?, page?, limit? | 200 AdminReport[] |
| GET /admin/reports/:reportId | — | 200 AdminReport plus scoped minimal target context/evidence |
| GET /admin/reports/:reportId/media/:ref | — | 200 admin-only restricted evidence image bytes; otherwise 404 |
| POST /admin/reports/:reportId/claim | expectedVersion; K,R | 200 report assigned to current admin, IN_REVIEW |
| POST /admin/reports/:reportId/resolve | expectedVersion, resolutionCode, resolutionNotes, linkedActionRefs?; K,R | 200 RESOLVED; validated action references, audit and notifications |
| POST /admin/reports/:reportId/dismiss | expectedVersion, reason; K,R | 200 DISMISSED; audit |
| GET /admin/orders | status?, paymentMethod?, paymentStatus?, page?, limit? | 200 AdminOrder[] |
| GET /admin/orders/:orderId | — | 200 AdminOrder and authorized event/attempt summaries |
| GET /admin/orders/:orderId/events | page?, limit? | 200 restricted order history |
| POST /admin/orders/:orderId/reconcile | reason; K | 202 durable reconciliation request for ONLINE_TEST provider state; no direct status override |
| POST /admin/orders/:orderId/resolve-review | expectedVersion, decision, reason; K,R | 200 reviewed eligible order disposition; or 409 if facts/claim incompatible |
| POST /admin/reports/:reportId/remove-message | expectedVersion, reason; K,R | 200 report/context; redact reported message from ordinary history; retain restricted evidence |
| GET /admin/payment-events | state?, eventType?, page?, limit? | 200 restricted verified test-inbox summaries |
| GET /admin/payment-events/:eventId | — | 200 safe event state/attempt metadata; never raw provider body or secrets |
| POST /admin/payment-events/:eventId/reconcile | reason; K | 202 durable retry request for verified unresolved/retryable event |
| GET /admin/audit-logs | page?, limit? | 200 restricted/redacted audit entries |

User status actions apply to students in the MVP; admin provisioning/security management is separate (no suspend/restore or role escalation of privileged peers through these student-management routes). Restoration must not silently republish withdrawn/removed/sold listings or reassign orders. Report eligibility, assignment and stale-version guards apply to review decisions; resolution may reference actual audited listing/user/order actions only, not silently change unrelated resources. Report states: OPEN, IN_REVIEW, RESOLVED, DISMISSED.

Order review decisions: `RETURN_TO_CONFIRMED` (valid owned claim, matching trusted payment or valid offline arrangement), `CANCEL_ORDER` (permitted, safely resolved release or documented non-fulfillment decision; no automatic refund), `COMPLETE_ORDER` (exclusive claim plus required payment and recorded handoff acknowledgments). Optional exceptional re-claim discussed in File 7 is **not exposed as an MVP API**; a late success without ownership is resolved without fulfillment, never by taking another buyer's item. Any action preserves verified payment evidence; record reason, reviewer, prior/new status and review disposition in order and audit events. A student or admin cannot set arbitrary payment status from JSON.

## 12. Analytics contract

`GET /admin/dashboard?from=2026-01-01T00:00:00.000Z&to=2026-02-01T00:00:00.000Z&timezone=Asia%2FKolkata`

Define bounded date range, inclusive from / exclusive to, default to a documented recent interval. Timezone is validated IANA identifier and affects daily bucket labels, not timestamp interpretation. Snapshot metrics reflect now; period metrics use the specified range.

```json
{
  "range": {
    "from": "2026-01-01T00:00:00.000Z",
    "to": "2026-02-01T00:00:00.000Z",
    "timezone": "Asia/Kolkata"
  },
  "snapshot": {
    "activeVerifiedStudents": 0,
    "listingsByStatus": {},
    "ordersByStatus": {},
    "reportsByStatus": {}
  },
  "period": {
    "newVerifiedStudents": 0,
    "newListings": 0,
    "newOrders": 0,
    "completedOrders": 0,
    "expiredReservations": 0,
    "newReports": 0,
    "testPayments": {
      "mode": "TEST",
      "acceptedCount": 0,
      "acceptedAmountMinor": 0,
      "failedAttemptCount": 0,
      "reviewCount": 0,
      "currency": "INR"
    },
    "offlineAcknowledgedCount": 0
  },
  "daily": []
}
```

Each daily entry: `{date:"YYYY-MM-DD",newListings,newOrders,completedOrders,newReports,testAcceptedCount,testAcceptedAmountMinor,offlineAcknowledgedCount}`; include zero buckets. Define period events from created/verified/completed/expired timestamps, accepted test-payment event time, trusted failed-attempt event/observation time, offline acknowledgment event time and payment-review event history; deduplicate business events. Current review backlog is separate from period review-event count. Snapshot status maps contain known enums with zero defaults. Test totals are simulated payment volume, not revenue or seller payout. Offline acknowledgment count is not platform-verified receipt. Never mock counts or mix test and actual settlement.

## 13. Service health, routing and integration boundaries

| Method and route | Access | Response |
| --- | --- | --- |
| GET /health/live | P | 200 minimal {status:"ok"} if process running |
| GET /health/ready | P | 200 minimal ready or 503 unavailable; confirm database connectivity and required startup configuration/index verification without exposing details |

Mount route modules under the same versioned Express app. Webhook raw-body handling must precede applicable JSON middleware. Route-level validators run before service mutations; auth/role/object guards protect each operation and secure errors have a centralized handler. Register static paths such as unread-count before dynamic ID paths to prevent route conflicts. Limit CORS to configured frontend origins; honor credentials only where intended. Keep Razorpay/Supabase Storage secrets in backend environment, never Vite public env variables or JSON responses. Email, image-provider calls and Socket.IO broadcasts are integration concerns, not alternative APIs for bypassing state checks.

```mermaid
flowchart LR
    UI[React/Vite client] --> REST[Express /api/v1]
    UI --> WS[Socket.IO]
    RP[Razorpay Test] --> Hook[Raw signed webhook endpoint]
    REST --> G[Authentication and validation]
    WS --> G
    G --> S[Domain services and authorization]
    Hook --> I[Verified webhook inbox]
    I --> S
    S --> DB[(MongoDB)]
    S --> PS[External provider adapters]
    DB --> Out[Outbox and reconciliation workers]
    Out --> WS
    Out --> Email[Email delivery]
    PS --> RP
    PS --> CL[Supabase Storage private bucket]
```

## 14. API acceptance and implementation checklist

Create a Postman collection with environment variables (base URL, test actors, seeded IDs, transient access token), no committed secrets, and automated API/integration tests. Test protected endpoint matrices with S, A, ineligible/unverified student and unrelated verified student. Use transaction-capable MongoDB, real services and actual Razorpay test integration.

| ID | Required passing scenario |
| --- | --- |
| API-01 | Register/verify/login/refresh/logout/reset with proper generic public errors, allowlisted college emails, session revocation and protected access enforcement. |
| API-02 | Marketplace filters/sorts/page-number pagination, invalid page/limit/query rejection, contact consent, owner-only listing creation/edit/upload/submit/withdraw and admin exact-revision approval. |
| API-03 | Wishlist idempotency and privacy, unavailable content redaction, profile-only writable fields. |
| API-04 | Race reservations from two buyers; only one created claim; same idempotency key replays result; altered payload rejected; stale price/revision and self-purchase blocked. |
| API-05 | Test checkout ready/processing, backend-verified success, invalid signature, provider mismatch, failed attempt, dismissal, expiry, duplicate/delayed webhook and late payment review; no live checkout. |
| API-06 | Offline arrangement and separate party acknowledgments; both handoff confirmations required; no Razorpay calls for offline; unauthorized actor and duplicate transition blocked. |
| API-07 | Persistent private chat via REST and Socket.IO with page-based history/reconnect recovery and deduped retry; room/participant access tested. |
| API-08 | Reports, notifications/read states, real dashboard metrics; admin moderation, suspension/restoration, audit and order reconciliation with stale-version and role checks. |
| API-09 | Direct ID substitution, mass-assignment fields, expired session, malformed payload, rate limits, safe projection/error/HTTP code assertions across all route modules. |
| API-10 | API response schema contract tests; ensure request IDs, pagination, stable enums/amounts, no leaked secrets or raw Mongoose documents; actual frontend handles loading/errors/processing outcomes. |

Implement and test all routes before marking features complete. Update one consolidated API contract when a deliberate schema/workflow change is approved; do not invent undocumented endpoints or disable backend checks to make UI demonstrations work.

## 15. Technical references

Official resources supporting the security and payment interface mechanics:

- [OWASP API Security — Broken Object Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/)
- [OWASP API Security Top 10](https://api-security.owasp.org/editions/2023/en/0x11-t10/)
- [Razorpay — Orders](https://razorpay.com/docs/payments/orders)
- [Razorpay — Webhooks](https://razorpay.com/docs/webhooks)
- [Razorpay — Web integration documentation](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/)
