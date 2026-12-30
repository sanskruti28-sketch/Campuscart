# CAMPUS CART — Database Design

**Documentation file:** 07 / 15  
**Database:** MongoDB Atlas, accessed from the Node.js/Express modular monolith through Mongoose  
**Audience:** The single implementation agent building the complete application

This document defines the persistent data model, schema rules, indexes, relationships, consistency guarantees and database acceptance tests. Use it with `USER_WORKFLOWS.md` (File 6). Endpoint shapes, authentication implementation and payment-provider protocols belong in their dedicated documents.

## 1. Design decisions and conventions

- Use MongoDB collections with Mongoose models. Create explicit schemas, strict input allowlists, service-level authorization and database-level uniqueness constraints.
- Only two roles: `student` and `admin`. Buyer and seller are transaction relationships, never distinct user roles or separate user collections.
- One saleable unit per listing. A reservation and its associated order are represented by **one Order document**, with an embedded reservation and a durable exclusive claim. This avoids maintaining two independently mutable lifecycle records.
- Keep moderation, listing availability, order lifecycle, payment and handoff status distinct. Status fields are server-controlled and must agree with the transition rules below.
- MongoDB `ObjectId` for primary and referenced IDs, serialized as strings at the API boundary. Store timestamps as BSON Date in UTC; present them in the user's timezone.
- Prices and amounts use positive integer **paise**, not floating-point rupees. INR is the only MVP currency. A listing's amount is copied to an immutable order snapshot at reservation time. Accept decimal INR UI input using exact decimal parsing and range checks.
- Use `createdAt` / `updatedAt` on mutable documents, a revision/version for concurrency where specified, and `createdAt` on append-only events. Optional fields are omitted unless a meaningful null is required. Never represent an unknown provider identifier as an empty string.
- Embed bounded subdocuments that are read and changed together (profiles, listing image references, order snapshot, handoff acknowledgments). Keep unbounded histories, messages, payment attempts, reports and notifications in separate collections.
- Data ownership is enforced in backend services; MongoDB document references alone are not authorization or foreign-key constraints.
- Do not store live Razorpay credentials, card/bank information, OTPs/passwords in plaintext, raw JWTs, webhook secrets, Supabase Storage service-role keys or unrestricted provider payloads.
- Use separate databases and credentials for development, test and deployment. Razorpay remains in **TEST MODE ONLY** in all initial environments.

**Defaults introduced by this design:** seeded categories, embedded reservation in Order, durable outbox/inbox processing, and a single reusable provider test order per internal online order. These are implementation choices, not additional product roles or paid features. Align any previously approved documentation with these choices; do not introduce a competing source of truth.

## 2. Logical entity relationship diagram

```mermaid
erDiagram
    USERS ||--o{ AUTH_CHALLENGES : receives
    USERS ||--o{ SESSIONS : establishes
    USERS ||--o{ LISTINGS : sells
    CATEGORIES ||--o{ LISTINGS : classifies
    LISTINGS ||--o{ LISTING_REVIEWS : receives
    USERS ||--o{ LISTING_REVIEWS : moderates
    USERS ||--o{ WISHLISTS : saves
    LISTINGS ||--o{ WISHLISTS : appears_in
    LISTINGS ||--o{ ORDERS : has_history
    USERS ||--o{ ORDERS : buys
    USERS ||--o{ ORDERS : sells_to
    ORDERS ||--o| PAYMENT_CHECKOUTS : uses_if_online
    PAYMENT_CHECKOUTS ||--o{ PAYMENT_ATTEMPTS : observes
    ORDERS ||--o{ ORDER_EVENTS : records
    LISTINGS ||--o{ CONVERSATIONS : concerns
    USERS }o--o{ CONVERSATIONS : participates
    CONVERSATIONS ||--o{ MESSAGES : contains
    USERS ||--o{ MESSAGES : sends
    USERS ||--o{ REPORTS : submits
    USERS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ AUDIT_LOGS : acts
```

Reports additionally target a listing, user, message or order. Webhook events, idempotency records and outbox events are operational collections linked by explicit IDs. A conversation may refer to an authorized order while remaining keyed by listing and participant pair.

## 3. Collection inventory and field definitions

The tables give Mongoose-compatible field contracts, not example data. `ref(X)` is an ObjectId referencing collection X. Unless marked optional (`?`), fields are required when the corresponding document/state applies. All enum values are exact; implement shared constants within their owning modules.

### 3.1 users — User

| Field | Type / constraint |
| --- | --- |
| `name` | String, trimmed, bounded |
| `email` | String, normalized canonical login address; unique |
| `passwordHash` | String, bcrypt hash; excluded from default projections |
| `role` | student / admin; student for public registration |
| `status` | PENDING_VERIFICATION / ACTIVE / SUSPENDED / DEACTIVATED |
| `emailVerifiedAt?` | Date; required for ACTIVE student |
| `profile` | Bounded object: optional avatar image reference, permitted department/year, bio |
| `contact` | Object: whatsappEnabled, emailContactEnabled (both default false), optional validated WhatsApp number and opted-in contact email |
| `authVersion` | Non-negative integer; increment on account security changes requiring session invalidation |
| `eligibilityVersion` | Non-negative integer; changes when access status changes and when reservation transactions acquire eligibility guards |
| `statusReason?`, `statusChangedAt?` | Restricted moderation metadata |
| `lastLoginAt?` | Date |

Validate student email domain against configured verified TCET allowlist; do not guess the college domain or accept arbitrary suffix matches. Apply a consistent normalization strategy without stripping meaningful local-part aliases. Admin accounts are provisioned through an authorized process. Only approved public fields may appear in seller responses. Never expose password hashes, private contact settings, suspension reasons or eligibility counters to other students.

### 3.2 auth_challenges — AuthChallenge

| Field | Type / constraint |
| --- | --- |
| `userId` | ref(users) |
| `purpose` | EMAIL_VERIFICATION / PASSWORD_RESET |
| `tokenDigest` | Secure digest of high-entropy token; never plaintext |
| `expiresAt` | Date |
| `consumedAt?` | Date |
| `attemptCount` | Non-negative integer |

Use one current challenge per user and purpose; resending atomically rotates token digest and expiry (subject to rate limits). Validate purpose, digest, unused status and expiry; consume atomically with the account verification/reset update. TTL is only physical cleanup.

### 3.3 sessions — Session

| Field | Type / constraint |
| --- | --- |
| `userId` | ref(users) |
| `sessionId` | Unique opaque session identifier used by JWT session claims |
| `refreshTokenDigest?` | Digest only if refresh tokens are implemented; rotate on refresh |
| `authVersion` | Integer matching user version at issue |
| `expiresAt` | Date |
| `revokedAt?`, `lastUsedAt?` | Date |

Use revocation and expiry checks in authentication; don't depend on TTL deletion for access control. Password reset, logout and suspension revoke applicable sessions and protected socket access. Auth implementation in File 9 must use this session model or an equivalent explicitly reconciled mechanism, including access-token revocation semantics.

### 3.4 categories — Category

| Field | Type / constraint |
| --- | --- |
| `name` | String, bounded display label |
| `slug` | Unique stable identifier |
| `enabled` | Boolean, default true |
| `sortOrder` | Non-negative integer |

Seed approved categories with stable slugs (e.g., books, electronics, stationery and other, subject to final taxonomy). Disabled categories cannot be newly assigned; preserve references and history. Define the effect of category deactivation on existing public listings consistently with moderation rules.

### 3.5 listings — Listing

| Field | Type / constraint |
| --- | --- |
| `sellerId` | ref(users) |
| `title`, `description` | Bounded, sanitized strings (submission requires nonempty values) |
| `categoryId` | ref(categories) |
| `condition` | LIKE_NEW / GOOD / FAIR / POOR |
| `priceMinor` | Safe integer, positive, configured upper limit |
| `currency` | INR |
| `images` | Bounded array of `{publicId, assetId, version?, secureUrl, width?, height?, format?}`; `publicId` is the private Supabase Storage object path under `users/<actorId>/`, `secureUrl` is the protected `/api/v1/media/...` URL |
| `status` | DRAFT / PENDING_REVIEW / REJECTED / ACTIVE / RESERVED / SOLD / WITHDRAWN / REMOVED |
| `contentRevision` | Positive integer, increment on material change |
| `approvedRevision?` | Integer matching reviewed content revision |
| `reviewedAt?`, `publishedAt?` | Date |
| `claimOrderId?` | ref(orders), current exclusive claim; absent when unclaimed |
| `soldOrderId?` | ref(orders), set only on completed sale |
| `version` | Non-negative integer used in conditional writes |
| `withdrawnAt?`, `removedAt?` | Date |

Drafts may be incomplete; validate all required content, category, condition, positive price and required approved images on submission. Default bounds (adjust/configure consistently): title 120 chars, description 3,000 chars, 1–5 images on submission. Validate image content/type/size through the upload service and ownership of `publicId`; clients cannot attach arbitrary URLs or assets.

Only ACTIVE listings with current approved revision, active verified seller and an enabled category are discoverable by default. Rejected/withdrawn/removed content is excluded from public search. Reserved/sold status can be displayed where authorized (wishlist, linked detail, order). Material edits to an active listing increment revision, clear approval and return it to PENDING_REVIEW; reserved/sold items cannot be changed in ways that affect an order. Admin review must target the exact submitted revision. For an admin-removed reserved listing, preserve its claim while order review is unresolved.

### 3.6 listing_reviews — ListingReview

| Field | Type / constraint |
| --- | --- |
| `listingId` | ref(listings) |
| `contentRevision` | Integer |
| `adminId` | ref(users), admin |
| `action` | APPROVE / REJECT / REMOVE |
| `reason?` | Bounded; required for rejection/removal |
| `previousStatus`, `resultingStatus` | Listing enums |
| `createdAt` | Date, append-only |

Write moderation decision, listing transition and notification outbox within one transaction. Guard approval/rejection by expected status and content revision. Keep moderation history; never overwrite a previous decision to conceal changes.

### 3.7 wishlists — WishlistEntry

| Field | Type / constraint |
| --- | --- |
| `userId` | ref(users) |
| `listingId` | ref(listings) |
| `createdAt` | Date |

One entry per user/listing pair. Add/remove idempotently. Do not embed unlimited arrays in User. Wishlist joins must reapply listing visibility rules; show safe unavailability where appropriate without leaking removed content.

### 3.8 orders — Order (includes reservation)

| Field | Type / constraint |
| --- | --- |
| `listingId`, `buyerId`, `sellerId` | ref(listings), ref(users), ref(users); buyer != seller; seller matches listing at creation |
| `itemSnapshot` | Immutable {title, condition, categoryId, categoryName, image reference, contentRevision, priceMinor, currency}; captured at reservation |
| `amountMinor` | Positive safe integer; equals agreed snapshot price |
| `currency` | INR |
| `paymentMethod` | ONLINE_TEST / OFFLINE |
| `status` | RESERVED / CONFIRMED / COMPLETED / CANCELLED / EXPIRED / REVIEW_REQUIRED |
| `reservation` | {reservedAt: Date, expiresAt: Date, confirmedAt?: Date, releasedAt?: Date} |
| `holdsClaim` | Boolean; true while exclusively holding item, even if review required |
| `paymentStatus` | See method-specific enums in §4 |
| `acceptedPaymentAttemptId?` | ref(payment_attempts); accepted verified test success only |
| `offline` | Optional for OFFLINE only: {arrangementConfirmedAt?, arrangementConfirmedBy?, buyerPaidAt?, sellerReceivedAt?} |
| `handoff` | {buyerReceivedAt?, sellerHandedOverAt?}; actor derived from immutable buyer/seller IDs |
| `confirmedAt?`, `completedAt?`, `cancelledAt?`, `expiredAt?` | Date |
| `reviewReason?`, `reviewFromStatus?` | Restricted explanation and previous state |
| `version` | Non-negative integer for conditional writes |

No separate reservation collection is required. The embedded expiry is immutable after creation unless an explicitly designed, audited extension policy is introduced. A cancelled or expired reservation remains queryable history. Order status never changes solely because the client timer, UI checkout callback or socket sends a status.

Buyer/seller IDs, item snapshot, amount, currency and payment method are immutable after creation. If changing payment method is needed, safely cancel/release the old reservation first and begin a new order; do not mutate an in-flight payment order.

### 3.9 payment_checkouts — PaymentCheckout

One record per ONLINE_TEST order, created lazily before opening checkout. The provider order may be reused for multiple eligible payment attempts against that same internal order.

| Field | Type / constraint |
| --- | --- |
| `orderId` | ref(orders), unique |
| `provider` | RAZORPAY |
| `mode` | TEST (only allowed value) |
| `expectedAmountMinor` | Integer matching Order amount |
| `currency` | INR |
| `merchantReference` | Unique opaque reconciliation reference |
| `providerOrderId?` | Provider order ID; unique when present |
| `state` | CREATING / READY / UNCERTAIN / FAILED / CLOSED |
| `operationId` | Unique internal operation ID |
| `leaseUntil?`, `lastReconciledAt?` | Dates for recovery |
| `lastErrorCode?` | Sanitized operational code |

A network timeout creating a provider order is UNCERTAIN, not an assertion of failure. Reconcile against trusted provider data using stored references before repeating external creation; never assume a provider creation call is idempotent. Persist the resulting provider order ID before returning checkout data. A provider call is not made inside a MongoDB transaction.

### 3.10 payment_attempts — PaymentAttempt

One record per provider-identified payment, or a locally tracked pending attempt until a provider reference is known. Distinct provider-identified attempts against the checkout are allowed.

| Field | Type / constraint |
| --- | --- |
| `orderId` | ref(orders) |
| `checkoutId` | ref(payment_checkouts) |
| `provider`, `mode` | RAZORPAY, TEST |
| `providerPaymentId?` | Unique when present; bind only using verified evidence |
| `amountMinor`, `currency` | Expected amount and INR |
| `observedAmountMinor?`, `observedCurrency?` | Actual trusted observations for conflict investigation |
| `status` | PENDING / FAILED / SUCCEEDED / REVIEW_REQUIRED |
| `providerStatus?` | Sanitized provider state |
| `verifiedAt?`, `lastObservedAt?` | Dates |
| `verificationSource?` | CHECKOUT / WEBHOOK / RECONCILIATION |
| `acceptedForOrder` | Boolean, default false |
| `failureCode?`, `reviewReason?` | Restricted sanitized values |

A frontend dismissal is not provider-confirmed failure; track it as an order event (without changing verified payment state). Set SUCCEEDED only after trustworthy success evidence and matching identifiers/amount/currency. A late or conflicting verified success may be stored as SUCCEEDED with `acceptedForOrder=false`, with order/payment exception recorded. Never downgrade verified success because an older event arrives. Never overwrite financial evidence with a false failure. At most one attempt per order is accepted; require `acceptedPaymentAttemptId` to match it. Online state is explicitly simulated, not a payout or proof of real payment.

### 3.11 payment_webhook_events — PaymentWebhookEvent

| Field | Type / constraint |
| --- | --- |
| `provider`, `mode` | RAZORPAY, TEST |
| `eventKey` | Provider event identifier when available, otherwise deterministic digest-based key with distinct namespace |
| `eventType`, `payloadDigest` | String; digest of authenticated payload |
| `providerOrderId?`, `providerPaymentId?` | Provider references |
| `orderId?` | ref(orders), resolved from trusted mappings |
| `normalizedData` | Minimal allowlisted fields needed for durable reconciliation |
| `receivedAt`, `processedAt?` | Dates |
| `state` | RECEIVED / PROCESSING / PROCESSED / RETRYABLE / REVIEW_REQUIRED |
| `attemptCount`, `nextAttemptAt?`, `leaseUntil?`, `leaseToken?` | Recovery metadata |
| `errorCode?` | Sanitized diagnostic code |

Verify webhook signature using the authenticated raw request before recording as a trusted event; never process invalid signatures. Deduplicate by provider/mode/eventKey; repeated key with different digest is a review/security exception. An event that cannot yet resolve to an order remains durable and retryable/reviewable. Record the business transition, accepted payment, audit/outbox and event completion in one transaction when processing succeeds. Prevent double-processing with guarded leases, data constraints and idempotent transitions. Retain sufficient deduplication history for the configured retry/replay and reconciliation policy; do not prematurely TTL-delete evidence.

### 3.12 order_events — OrderEvent

Append-only business history: `orderId`, `actorType` (STUDENT / ADMIN / SYSTEM / PROVIDER), optional `actorId`, `eventType`, `fromStatus?`, `toStatus?`, `reasonCode?`, `correlationId`, `eventKey` (unique per order), bounded safe `details`, `createdAt`. Cover reservations, expiration, cancellation, test-checkout dismissal/reconciliation, payment acceptance, offline arrangement/acknowledgments, handoff and disputes. Restrict details to allowed readers. No secrets or unbounded raw payment payloads.

### 3.13 conversations — Conversation

| Field | Type / constraint |
| --- | --- |
| `listingId` | ref(listings) |
| `participantIds` | Exactly two distinct student IDs, sorted canonically |
| `participantKey` | Stable key derived server-side from the sorted pair |
| `sellerId` | ref(users), matches listing's seller |
| `orderId?` | Optional authorized order context; belongs to same listing and participants |
| `state` | ACTIVE / RESTRICTED |
| `lastMessageAt?`, `lastMessageId?` | Most recent persisted message metadata |
| `readCursors` | Map of participant ID to monotonic last-read message `sequence` |

Create/reuse by listing and participant pair, not arbitrary client room IDs. Order links must be checked against current authorization; messages retain historical context. Update latest-message metadata monotonically and participant read cursors without moving them backward.

### 3.14 messages — Message

| Field | Type / constraint |
| --- | --- |
| `conversationId` | ref(conversations) |
| `senderId` | ref(users), must be active authorized participant on send |
| `clientMessageId` | Client-generated stable retry ID, scoped to conversation and sender |
| `body` | Nonempty bounded text; default maximum 2,000 chars |
| `status` | VISIBLE / REMOVED (admin-moderated; preserve restricted evidence) |
| `createdAt` | Server-assigned Date |

Persist before acknowledgment/broadcast; deduplicate by conversation/sender/clientMessageId. Reusing an ID with different content is a conflict, not a new message. History ordered by monotonic `sequence`, with page-number pagination (`page`/`limit`) and stable ordering. Do not expose private conversations through other listing endpoints or generic search.

### 3.15 reports — Report

| Field | Type / constraint |
| --- | --- |
| `reporterId` | ref(users) |
| `targetType` | LISTING / USER / MESSAGE / ORDER |
| `targetId` | ObjectId; resolve within allowlisted target collection for type |
| `reasonCode`, `description?` | Allowed reason; bounded details |
| `evidence?` | Minimal restricted references/snapshot necessary for investigation |
| `status` | OPEN / IN_REVIEW / RESOLVED / DISMISSED |
| `assignedAdminId?`, `resolvedBy?` | ref(users), admin |
| `resolutionCode?`, `resolutionNotes?`, `resolvedAt?` | Restricted decision metadata |
| `version` | Integer for review conflict detection |

Validate reporter's legitimate access to target; prevent arbitrary enumeration of private orders/messages. Enforce rate limits and idempotency on submissions. Audit each assignment/decision/action; reports do not automatically suspend users or cancel orders. Preserve reporter confidentiality and avoid returning evidence indiscriminately.

### 3.16 notifications — Notification

`userId: ref(users)`, `type` (allowlisted domain event), `title`, `body` (safe, bounded), `targetType?`, `targetId?`, `dedupeKey`, `createdAt`, `readAt?`. Unique per recipient and dedupeKey. Generate from committed events, support paginated inbox/read-all and unread queries, reauthorize when opening target. Sensitive message/payment content must not appear in public previews.

### 3.17 audit_logs — AuditLog

Append-only `actorType`, `actorId?`, `action`, `targetType`, `targetId?`, `reasonCode?`, minimal redacted `before?` / `after?`, `correlationId`, `createdAt`. Record privileged moderation, user status changes, administrative review resolutions, security-sensitive actions, and manual reconciliation. Immutable through normal application routes; restrict access and retention. Never log passwords, tokens, signature secrets, raw private conversations or unrestricted financial data.

### 3.18 idempotency_records — IdempotencyRecord

`actorId`, `operation`, `key`, `requestDigest`, `state` (IN_PROGRESS / COMPLETED), `resourceId?`, sanitized result metadata, `expiresAt?`, timestamps. Unique by actor/operation/key. Reusing a key with a different canonical request digest is a conflict. Persist successful critical business mutations and outcome atomically; processing records use guarded timeout/recovery if needed. Return the earlier result on valid retry after rechecking access. Expiry permits housekeeping only; permanent business uniqueness constraints must continue preventing duplicate claims/payment acceptance.

### 3.19 outbox_events — OutboxEvent

`eventKey` (unique), `type`, `aggregateType`, `aggregateId`, minimal `payload`, `state` (PENDING / PROCESSING / DELIVERED / RETRYABLE / DEAD_LETTER), `attemptCount`, `nextAttemptAt`, `leaseUntil?`, `leaseToken?`, `deliveredAt?`, `lastErrorCode?`, timestamps. Write alongside business mutations in the transaction. A worker claims due events conditionally with a recoverable lease, sends notifications/email or realtime updates after commit, and records completion. Consumers deduplicate on eventKey. Delivery is retryable/at-least-once; do not claim distributed exactly-once delivery. Recover stale leases and surface dead-letter items for authorized operational review.

## 4. State constraints and invariants

### 4.1 Listing and claim

| Listing status | Claim requirement | Publicly purchasable? |
| --- | --- | --- |
| DRAFT / PENDING_REVIEW / REJECTED | No claim | No |
| ACTIVE | No claim; approved current revision; no soldOrderId | Yes, if seller/category eligible |
| RESERVED | claimOrderId identifies an Order holding that listing | No |
| SOLD | soldOrderId identifies completed order; no active claim | No |
| WITHDRAWN | No claim | No |
| REMOVED | Claim may remain only for unresolved linked order/review | No |

`holdsClaim=true` on exactly one order at most for a listing. A live claim requires `listing.claimOrderId == order._id`. Do not allow moderation decisions or seller edit/delete to break this relationship. A sold listing cannot be reactivated or reserved. Retain the sold-order pointer and historical snapshots.

### 4.2 Order lifecycle

| Order status | holdsClaim | Preconditions / next states |
| --- | --- | --- |
| RESERVED | true | Valid uncommitted reservation; can confirm, safely cancel/expire, or enter review |
| CONFIRMED | true | Accepted verified test success, or seller-acknowledged offline arrangement; can complete or enter review |
| COMPLETED | false | Required payment conditions and both handoff confirmations; listing SOLD or moderated-hidden REMOVED with soldOrderId |
| CANCELLED / EXPIRED | false | Confirmed safe release; late verified payment evidence may open review |
| REVIEW_REQUIRED | true or false | Preserve actual claim state; transition only after authorized, valid reconciliation |

A late payment to an already released order can enter review without owning the item. It cannot confirm/complete the order or take another buyer's claim. For an exceptional reviewed re-claim, require fresh approval of a still-eligible, unsold, unclaimed listing, explicit availability and buyer agreement, and the same atomic exclusivity guards; otherwise resolve the exception without fulfillment. Never clear another order's claim.

### 4.3 Payment state by method

| Method | Order.paymentStatus enum | Meaning |
| --- | --- | --- |
| ONLINE_TEST | TEST_PENDING / TEST_PROCESSING / TEST_SUCCEEDED / TEST_FAILED / TEST_REVIEW_REQUIRED | Summarized trusted test-payment state; attempts retain precise history. TEST_FAILED is retryable only if reservation remains valid and earlier attempt is resolved. |
| OFFLINE | OFFLINE_PENDING / OFFLINE_BUYER_REPORTED / OFFLINE_ACKNOWLEDGED / OFFLINE_DISPUTED | Separate direct-payment acknowledgment, not platform-verified transfer. |

An offline arrangement may be confirmed before payment acknowledgment; set status OFFLINE_ACKNOWLEDGED only when required buyer and seller acknowledgments exist. For online orders, TEST_SUCCEEDED requires a matching accepted payment attempt and valid order claim at time of acceptance; later exceptions preserve that evidence and may set TEST_REVIEW_REQUIRED. Successful test payment never triggers seller settlement or a live charge.

## 5. Index plan

Notation: `{field: 1}` ascending, `-1` descending. U = unique, P = partial, TTL = expireAfterSeconds: 0. Create indexes via a deployment/bootstrap migration and verify success before accepting traffic. Normalize business keys before indexing.

| Collection | Indexes (in addition to _id) |
| --- | --- |
| users | U {email:1}; {role:1,status:1,createdAt:-1}; {status:1,createdAt:-1} |
| auth_challenges | U {userId:1,purpose:1}; U {tokenDigest:1}; TTL {expiresAt:1} |
| sessions | U {sessionId:1}; P U {refreshTokenDigest:1} for string values; {userId:1,revokedAt:1}; TTL {expiresAt:1} |
| categories | U {slug:1}; {enabled:1,sortOrder:1} |
| listings | {status:1,publishedAt:-1,_id:-1}; {status:1,categoryId:1,publishedAt:-1,_id:-1}; {status:1,priceMinor:1,_id:1}; {status:1,categoryId:1,priceMinor:1,_id:1}; {status:1,condition:1,publishedAt:-1,_id:-1}; {sellerId:1,status:1,updatedAt:-1}; {status:1,updatedAt:1}; text index on title and description |
| listing_reviews | {listingId:1,createdAt:-1}; {adminId:1,createdAt:-1} |
| wishlists | U {userId:1,listingId:1}; {userId:1,createdAt:-1,_id:-1}; {listingId:1} |
| orders | **P U {listingId:1} where holdsClaim=true**; **P U {listingId:1} where status=COMPLETED**; {buyerId:1,createdAt:-1,_id:-1}; {sellerId:1,createdAt:-1,_id:-1}; {listingId:1,createdAt:-1}; {status:1,holdsClaim:1,reservation.expiresAt:1}; {status:1,updatedAt:-1}; {paymentMethod:1,paymentStatus:1,updatedAt:-1} |
| payment_checkouts | U {orderId:1}; U {merchantReference:1}; U {operationId:1}; P U {providerOrderId:1} for string values; {state:1,leaseUntil:1} |
| payment_attempts | P U {providerPaymentId:1} for string values; **P U {orderId:1} where acceptedForOrder=true**; {orderId:1,createdAt:-1}; {checkoutId:1,createdAt:-1}; {status:1,updatedAt:1} |
| payment_webhook_events | U {provider:1,mode:1,eventKey:1}; {state:1,nextAttemptAt:1}; {state:1,leaseUntil:1}; {providerOrderId:1,receivedAt:1}; {orderId:1,receivedAt:1} |
| order_events | U {orderId:1,eventKey:1}; {orderId:1,createdAt:1,_id:1} |
| conversations | U {listingId:1,participantKey:1}; {participantIds:1,lastMessageAt:-1,_id:-1} |
| messages | U {conversationId:1,senderId:1,clientMessageId:1}; {conversationId:1,createdAt:-1,_id:-1} |
| reports | {status:1,createdAt:1}; {reporterId:1,createdAt:-1}; {targetType:1,targetId:1,createdAt:-1}; {assignedAdminId:1,status:1,createdAt:1} |
| notifications | U {userId:1,dedupeKey:1}; {userId:1,createdAt:-1,_id:-1}; {userId:1,readAt:1,createdAt:-1} |
| audit_logs | {targetType:1,targetId:1,createdAt:-1}; {actorId:1,createdAt:-1}; {action:1,createdAt:-1}; {correlationId:1} |
| idempotency_records | U {actorId:1,operation:1,key:1}; TTL {expiresAt:1} only after safe expiry policy |
| outbox_events | U {eventKey:1}; {state:1,nextAttemptAt:1}; {state:1,leaseUntil:1} |

Critical Mongoose definitions (also enforce required Boolean defaults and prevent client updates):

```js
orderSchema.index(
  { listingId: 1 },
  { name: 'one_claim_per_listing', unique: true,
    partialFilterExpression: { holdsClaim: true } }
);
orderSchema.index(
  { listingId: 1 },
  { name: 'one_completed_sale_per_listing', unique: true,
    partialFilterExpression: { status: 'COMPLETED' } }
);
paymentAttemptSchema.index(
  { orderId: 1 },
  { name: 'one_accepted_payment_per_order', unique: true,
    partialFilterExpression: { acceptedForOrder: true } }
);
paymentAttemptSchema.index(
  { providerPaymentId: 1 },
  { name: 'unique_provider_payment', unique: true,
    partialFilterExpression: { providerPaymentId: { $type: 'string' } } }
);
authChallengeSchema.index(
  { expiresAt: 1 },
  { name: 'auth_challenge_cleanup', expireAfterSeconds: 0 }
);
```

MongoDB partial unique indexes constrain the subset matching the filter; they are the database backstop against application races. Deploy compatible named indexes; verify the target MongoDB version supports required index definitions. Treat duplicate-key errors as expected domain conflicts and reread the authoritative record. Mongoose's unique option declares an index, not a validator. Use explicit input/schema validations plus guarded service updates.

Do not add TTL indexes to orders, listings, accepted payments, reports or transaction/audit history. TTL deletion is asynchronous and cannot implement a precise expiry or release. Use server timestamp predicates and scheduled expiry/reconciliation jobs.

## 6. Transaction and data-flow design

Use a transaction-capable MongoDB deployment (Atlas replica set; replica-set equivalent for local integration tests). Use Mongoose session-based transactions for multi-collection business invariants, pass the same session to every operation, execute transaction operations sequentially, and handle transient failures/retries. No provider requests, Socket.IO emissions, email or Supabase Storage calls inside transactions; commit outbox records instead. External calls require separate recoverable state. Transaction callbacks may be retried, so no non-idempotent effects inside them.

### 6.1 Exclusive reservation creation

```mermaid
sequenceDiagram
    actor B as Buyer
    participant S as Order service
    participant D as MongoDB transaction
    B->>S: Reserve listing + idempotency key + reviewed price
    S->>D: Begin; read prior key and guard eligible users
    S->>D: Revalidate ACTIVE, approved revision and price
    S->>D: Conditional listing update to RESERVED + order ID
    S->>D: Insert Order with holdsClaim=true and expiry
    S->>D: Insert order event, idempotency result and outbox
    alt All invariants hold
        D-->>S: Commit
        S-->>B: Reservation and server expiry
    else Claim conflict or stale/ineligible data
        D-->>S: Abort
        S-->>B: Conflict or safe validation response
    end
```

Implementation requirements:

1. Authenticate/authorize; check stable idempotency key and request digest. Resolve listing and parties on server.
2. Within transaction, read current listing and acquire conditional eligibility guards on both active verified Student users (e.g., conditional increment of eligibilityVersion in deterministic ID order). Suspension/status changes write the same user documents. For mutable category eligibility, guard the category document or serialize deactivation with active-listing updates. These guards prevent stale eligibility snapshots from winning a reservation race.
3. Require listing status ACTIVE, no current claim or completed sale, latest approval match, expected version/revision and agreed price. For stale price, require fresh buyer review.
4. Allocate Order ID, conditionally assign listing claim, insert Order and snapshot, append event/idempotency/outbox. All writes commit together or none do. Handle partial unique conflicts and conditional update misses.
5. A lost response after commit retrieves the previously stored outcome. A different simultaneous buyer cannot succeed. A request encountering an expired claim runs safe reconciliation/release before retrying reservation; never overwrites the claim.

### 6.2 Payment reconciliation

1. Reserve a checkout operation row and persist CREATING before requesting provider test order. Save trusted provider order ID only against the original order. Block expired/ineligible checkout starts and explicitly handle stale creation leases.
2. Validate checkout result/webhook via File 10 mechanisms; persist trusted minimal observations. Order ID, provider order/payment IDs, expected amount/currency and test mode must all match.
3. Apply trusted event in a transaction; conditionally update payment attempt with monotonic evidence, check order status/expiry and claim ownership, accept only one successful attempt, set confirmed status, append event/outbox and mark webhook processed.
4. If successful provider evidence arrives after release or another payment was accepted, store evidence without reassigning the listing, flag exception and notify authorized reviewers. No automatic live charge, refund or payout.
5. Reconcile pending/uncertain provider states via scheduled worker and trusted provider evidence; maintain durable leases/backoff and admin visibility. Provider reconciliation cannot perform an unguarded overwrite of order state.

### 6.3 Expiry, cancellation, moderation and completion

- Worker queries orders with RESERVED state, holdsClaim=true and reservation.expiresAt <= server time. Recheck state inside conditional transaction; browser countdown is informational.
- Before freeing online claims, establish that no unresolved payment or provider creation/processing remains. If uncertain, retain claim and enter REVIEW_REQUIRED until reconciliation. Re-check checkout/payment state with concurrency guards shared with checkout creation/verification.
- On safe expiry/cancel: set final status/time, holdsClaim=false; clear listing.claimOrderId only if it equals that Order ID. Set listing ACTIVE only if current approved content and seller/category eligibility permit; otherwise leave it in a moderated/unavailable state, never unconditionally publish. Record events/notifications.
- Suspend account or remove listing: immediately deny new protected business actions; exclude from discovery. Existing claims need explicit order review/cancellation/reconciliation, not deletion. Record account/listing mutation plus outbox to identify affected orders; workers must revalidate current state. Moderation must not clear a contested claim.
- Offline arrangement/payment and handoff acknowledgments use conditional writes for the respective actor, append events once, and cannot be recorded as another participant. Completion transaction checks confirmed/review-authorized state, payment conditions, both valid acknowledgments and exclusive claim. Set order COMPLETED, holdsClaim=false, listing SOLD (or retain hidden REMOVED for a moderated listing), soldOrderId and no claim. Write event/outbox.
- Do not physically delete or reactivate sold listings. Admin resolution must follow guarded transitions and preserve history. Add a reconciliation job that flags claim/listing/payment inconsistencies instead of silently overwriting them.

## 7. Query, analytics and data protection

- Marketplace: start from ACTIVE/listing approval constraints, enforce current seller/category eligibility server-side, apply allowlisted text/category/condition/price filters and stable sorting by published time or price plus _id. Use bounded page sizes and page-number pagination. Native MongoDB text search is the initial choice; define predictable keyword semantics and verify query plans before enabling combined search/sort at scale. No arbitrary regex, operators, sort fields or raw MongoDB filters from clients.
- Buyer/seller dashboard: query authorized order participant IDs, status and time; paginate histories. Fetch snapshots, not current listing prices. Admin queues use status/date indexes, role-protected filters and bounded projections.
- Analytics: use aggregation over actual users/listings/orders/payment attempts/reports. Define time windows consistently in UTC and display in local time; use verified active student counts, listing statuses, distinct orders, completed sales, test-payment attempt outcomes and offline acknowledgments. Calculate test volume from accepted simulated payments once per order and label it clearly; offline acknowledgments are not verified transfer records or revenue. Avoid a second source of truth for analytics until scale requires materialized summaries.
- Confidential fields should be excluded by default in Mongoose and explicit API projections. Enforce object-level authorization on read, populate, aggregation, search and socket history. Restrict audit, payment identifiers, account status reasons and report evidence.
- Keep only required Supabase Storage metadata (`publicId` path, `assetId`, version, dimensions, format and protected `secureUrl`); image bytes remain in the private `product-images` bucket. Use cleanup jobs for orphaned uploads. Before physical deletion, verify no active listing, historical order snapshot or retained evidence depends on the path. Never delete arbitrary client-supplied object paths.
- Configure retention for sessions/challenges, operational events, messages, notifications and audit/transaction records according to approved privacy and dispute-resolution requirements. Soft-disable accounts and hide listings where history must be retained; consider authorized anonymization subject to referential integrity. No speculative statutory retention periods. Secure backups and restore verification are part of File 14.

## 8. Implementation and database acceptance criteria

| ID | Required verification |
| --- | --- |
| DB-01 | Duplicate normalized emails are rejected; student/admin enums strict; verification/reset challenges expire and consume once; revoked sessions denied regardless of TTL timing. |
| DB-02 | Draft validation differs from publication; invalid categories, price/condition/images rejected; moderation approval tied to exact revision; material edit removes visibility. |
| DB-03 | Wishlist pair, conversation pair and message retry IDs enforce uniqueness and correct scope; inaccessible data never leaks through lookups. |
| DB-04 | Parallel reserve attempts across distinct buyers yield one claim, one active order, and matching listing pointer; idempotent replay returns original result, altered digest conflicts. |
| DB-05 | Inject transaction failure after each write: no orphan order, listing claim, event, accepted payment or inconsistent state survives rollback. Test lost success response, commit retry and worker restart. |
| DB-06 | Expiry worker and checkout/verification races cannot double-sell; repeated expiry safe; late success after release stored and reviewed without stealing another claim. |
| DB-07 | Duplicate/out-of-order webhook and checkout events deduplicate; mismatched amount/order/currency and invalid signature never confirm. Multiple verified payment attempts cannot become accepted for one order. |
| DB-08 | Offline acknowledgments and handoff are attributed to correct actors, confirmed once, and complete at most one sale; no provider checkout record for OFFLINE. |
| DB-09 | Suspension, moderation and seller edit/withdraw racing with reservation/completion preserve eligibility, exclusivity, and durable history. |
| DB-10 | Outbox/inbox recovery, lease timeout and repeated delivery preserve one notification/business event per deduplication key; message history survives reconnect. |
| DB-11 | Analytics computed from fixture-backed data match counts and avoid mixing TEST and offline totals; protected fields omitted in projections. |
| DB-12 | Fresh environment bootstraps all critical named indexes and seeded taxonomy; integration tests run against a transaction-capable DB; backup/restore retains claims, payments, audit and referential integrity. |

Use real Mongoose models and integration tests rather than mocked database success alone. Inspect query plans against representative seed data. Add schema migration versioning and a repeatable index/seed bootstrap before deployment; destructive schema/index changes require explicit migration and rollback planning. Do not declare database work complete until the invariants are exercised against MongoDB.

## 9. Technical references

These official documentation references support the implementation mechanics; product choices and fields above are specific to CAMPUS CART.

- [MongoDB — Transactions](https://www.mongodb.com/docs/manual/core/transactions/)
- [MongoDB — Partial Indexes](https://www.mongodb.com/docs/manual/core/index-partial/)
- [MongoDB — TTL Indexes](https://www.mongodb.com/docs/manual/core/index-ttl/)
- [Mongoose — Transactions](https://mongoosejs.com/docs/transactions.html)
- [Mongoose — Validation](https://mongoosejs.com/docs/validation.html)
