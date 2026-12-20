# CAMPUS CART — Payment Integration

**Documentation file:** 10 / 15  
**Integration:** Razorpay Standard Web Checkout, Node.js/Express backend, React frontend  
**Payment environment:** TEST MODE ONLY  
**Audience:** The single implementation agent responsible for the complete application

Implement a functioning Razorpay **test** integration and a separate offline acknowledgment workflow. Follow Files 6–9 for order lifecycle, MongoDB constraints, API contracts and authentication/security. This document defines the payment-specific provider protocol, authoritative state changes, reconciliation, failure handling and test requirements.

## 1. Scope and non-negotiable requirements

| Online test payment | Offline payment |
| --- | --- |
| Simulated Razorpay checkout using test key ID and secret only | Students agree payment directly during campus handoff |
| Requires backend signature verification, trusted payment fetch, webhook verification and idempotent reconciliation | No Razorpay order, payment attempt or charge |
| Captured test payment may confirm a valid reserved order | Seller arrangement acknowledgment confirms reservation; record both parties' separate payment statements |
| No real funds moved, no actual seller balance or payout | App records acknowledgment, not bank transfer or verified receipt |

- No live Razorpay credentials, production payment activation, runtime live/test toggle, automatic student payouts, automatic refunds or split settlements. No wallet, stored card, escrow or platform-held balance.
- A successful simulated payment is **not** a real payment to the seller. Clearly label checkout, confirmation, both dashboards, admin analytics, notifications and test receipts. Do not ask students to send real money because test checkout succeeded.
- Seller settlement in a future production marketplace requires separate approval, merchant/account eligibility, compliance and a marketplace-specific settlement arrangement (for example a separately approved product supporting linked seller accounts). Ordinary checkout is not automatically a multi-seller payout mechanism.
- Do not mark an order completed on payment success. Fulfillment requires appropriate payment state and both physical handoff confirmations per Files 6–7.
- Treat each listing as a single unit. The internal Order document embeds its reservation; no separate reservation entity and no duplicate provider-order creation for the same internal checkout.

### Explicit implementation choices and refinements

1. Use standard browser handler-based Razorpay Checkout with test dashboard automatic capture configured where supported. **Only captured, non-refunded, fully matching test payment evidence is eligible for confirmation**. Authorized/uncaptured payment stays processing; no application manual-capture endpoint.
2. Use a single provider order per ONLINE_TEST internal order, non-partial payment only, and stable merchant receipt. Distinct payment attempts may exist against it. Never rely on create-order idempotency without verified provider semantics.
3. For ONLINE_TEST, validate provider-supported amount range before reserve/checkout. Current INR Orders API minimum is 100 paise (₹1); the approved test account's configured maximum must also be enforced. Lower positive listing prices may use offline method only. Keep exact INR price; never round/change the agreed amount to fit provider limits.
4. Add optional `reservation.closeRequestedAt`, `reservation.closeReason` (CANCEL / EXPIRE / MODERATION), and `reservation.checkoutOfferedAt` to File 7 Order. These are internal guarded timestamps/intent for expiry cancellation and checkout-in-flight reconciliation (see §8); not new public roles or generic mutable status fields. Add checkout fencing metadata `leaseToken?` to PaymentCheckout and store last trusted refund observation (amountRefundedMinor?, refundStatus?) on PaymentAttempt for reconciliation.
5. MVP default reservation duration 15 minutes, configurable (not a confirmed college policy). Short grace period for pending checkout reconciliation (initial 60 seconds after last permitted checkout activity; see §8) is separate from reservation expiry: it cannot authorize new checkout beyond expiry or silently extend buyer's reservation.

These are implementation defaults to reconcile with Files 6–9, not authorizations for live finance. Actual provider test account configuration and account limits must be verified by the implementation agent.

## 2. Provider setup and test-mode enforcement

### 2.1 Environment contract

Backend-only settings (placeholder names, no real secrets):

```dotenv
PAYMENT_MODE=TEST
RAZORPAY_TEST_KEY_ID=
RAZORPAY_TEST_KEY_SECRET=
RAZORPAY_TEST_WEBHOOK_SECRET=
RAZORPAY_TEST_ACCOUNT_ID=
ONLINE_TEST_MIN_AMOUNT_MINOR=100
ONLINE_TEST_MAX_AMOUNT_MINOR=
RESERVATION_TTL_SECONDS=900
PAYMENT_RECONCILIATION_GRACE_SECONDS=60
PAYMENT_PROVIDER_TIMEOUT_MS=8000
PAYMENT_WORKER_POLL_MS=5000
```

- Generate test keys in the intended Razorpay test dashboard. The key ID must have the test prefix `rzp_test_`, but prefix alone does not prove all configuration is correct: verify matching secret, test account, webhook and capture behavior in a controlled test account. Refuse missing, placeholder, invalid or live-mode configuration. If payments are configured but unavailable, fail payment readiness and show unavailable state, not fake success or fallback to live.
- Never use a generic environment auto-selector that changes provider mode with NODE_ENV/deployment target. Server adapter and DB validators only accept TEST. An environment with production hosting still uses test credentials and test webhook URL. Do not implement live routes, settings or alternate adapters containing real-payment logic.
- Return only necessary public test checkout key to buyer. Do not put key secret, webhook secret, credentials, payment signatures, raw provider responses, or personal/card/bank data in Vite env, frontend bundle, logs, Postman exports or Git.
- Webhook secret is distinct from API key secret. Prefer independently configured secret per test environment. Verify expected account identity where present, and reconcile mappings using authenticated test-account API requests; do not trust a supposed "mode" field in provider body as proof. Separate deployment DBs, receipts and webhook URLs.
- Configure provider timeout, bounded exponential backoff with jitter, and a test-account-approved capture configuration. Do not treat a timeout as negative proof.

### 2.2 Razorpay dashboard and endpoint checklist

1. Select Test Mode and obtain test credentials from authorized dashboard; configure Standard Web Checkout.
2. Verify test capture settings so test authorization proceeds to capture where applicable; if automatic capture is not available/configured correctly, keep payment processing or review, fix test account configuration, and rerun tests. Do not add live/manual capture logic.
3. Configure HTTPS webhook `https://<approved-test-host>/api/v1/webhooks/razorpay` on the test dashboard and set strong webhook secret. Subscribe to `payment.authorized`, `payment.captured`, `payment.failed` and `order.paid`. If the account supports refund status notifications, subscribe for detecting provider-side changes only; app still has no refund initiator.
4. Use an approved publicly reachable controlled staging endpoint for actual provider deliveries. Local development uses deliberately signed synthetic fixtures with isolated secrets; localhost or unapproved public interceptor/tunnel is not a substitute for end-to-end test delivery. Confirm current provider endpoint/network restrictions and use TLS. Never route webhook to arbitrary third party.
5. Check API and webhook credentials are test-specific; test successful, failed, delayed and duplicate events. Inspect provider dashboard test evidence and compare application state.
6. Keep sandbox and live settings separate; do not generate or introduce live credentials as part of setup.

## 3. Payment module boundaries and API contract

Suggested modules in existing modular monolith (no microservice split):

| Module | Responsibility |
| --- | --- |
| Order service | Exclusive claim, price snapshot, permission/state checks, expiry/cancellation/completion |
| Payment service | Checkout orchestration, signature checks, trusted observations and guarded payment acceptance |
| Razorpay test adapter | One configured backend client; create/fetch order, list order payments, fetch payment, signature utilities; normalized results only |
| Webhook controller + inbox worker | Raw-byte auth, durable minimal event, event retry/reconciliation |
| Reconciliation/expiry worker | Recover uncertain creation, check outstanding attempts, process close intent and orphan/late observations |
| Outbox/notification worker | Post-commit participant updates, notifications and admin exception alerts |

Use File 8 routes, request validation, error envelopes, Bearer auth for student/authorized admin routes, and idempotency keys per operation:

| API | Permission / purpose |
| --- | --- |
| POST /api/v1/orders | Verified student, not seller; atomically reserve item with method, expected price/revision |
| POST /api/v1/orders/:id/payment/checkout | Buyer only; creates/reuses valid test checkout (200 READY or 202 PROCESSING) |
| POST /api/v1/orders/:id/payment/verify | Buyer only; signed checkout result, immediate reconciliation or 202 |
| POST /api/v1/orders/:id/payment/dismissed | Buyer only; record client dismissal/failure signal, return current authoritative state |
| GET /api/v1/orders/:id/payment | Buyer/seller only; minimized current payment/checkout status and eligible retry |
| POST /api/v1/webhooks/razorpay | Separate Provider signature authorization; no user JWT |
| POST /api/v1/orders/:id/cancel | Buyer request; safe cancellation or pending/review response |
| POST /api/v1/orders/:id/offline/* | Specific authorized buyer/seller per File 8; no provider integration |
| POST /api/v1/admin/orders/:id/reconcile | Admin, reason and idempotency; 202 durable review/reconciliation, not status override |
| POST /api/v1/admin/orders/:id/resolve-review | Admin, expectedVersion and reason; eligible guarded outcome, no refund/payout |

Provider integration operations are limited to the following documented resource base `https://api.razorpay.com/v1` authenticated by the backend test adapter (official SDK or equivalent configured client). Never expose direct provider access via a client URL or arbitrary proxy:

- POST /orders — create one provider test order.
- GET /orders/:providerOrderId — fetch provider order.
- GET /orders?receipt=<merchantReference> — search receipt for uncertain creation; paginate and verify exact reference.
- GET /orders/:providerOrderId/payments — fetch attempts for that order.
- GET /payments/:providerPaymentId — fetch individual payment.

## 4. Internal data, money and state mapping

Use File 7 collections and indexes: orders, payment_checkouts, payment_attempts, payment_webhook_events, order_events, idempotency_records, audit_logs and outbox_events. Maintain unique providerOrderId and providerPaymentId mappings, one checkout per Order, one accepted attempt per Order, one active claim and at most one completed sale per listing. Store actual observations, not an imagined provider ledger or seller balance.

| Concept | Authoritative field / rule |
| --- | --- |
| Internal order ID | Order._id; listing claim points to it |
| Amount/currency | Order.amountMinor + INR immutable from listing snapshot; safe integer paise |
| Provider order ID | PaymentCheckout.providerOrderId, mapped once using trusted response |
| Receipt/reference | PaymentCheckout.merchantReference, server-generated unique ASCII <=40 chars, e.g. `cc_t_<24-char internal ID>`; distinct environment context if shared test account |
| Provider payment ID | PaymentAttempt.providerPaymentId, unique when known; never substitute browser receipt or order ID |
| Event ID | provider/mode/eventKey unique; namespaced event ID or fallback digest |
| Accepted attempt | Order.acceptedPaymentAttemptId equals exactly one acceptedForOrder attempt; preserve evidence after review |
| Checkout state | CREATING / READY / UNCERTAIN / FAILED / CLOSED |
| Reservation expiry | Authoritative Order.reservation.expiresAt; no TTL deletion or client clock authority |
| Offline acknowledgment | Order.offline actor-specific timestamps; no PaymentCheckout or provider attempt |

Example: price ₹350.00 => amountMinor=35000. Parse user-entered decimal INR exactly; never use unreliable floating point arithmetic to decide capture/verification. Minimum online INR amount is 100 paise; configure actual account maximum and validate before reserving for that method. No partial payment, fee adjustment or change of amount/currency after reservation.

### 4.1 Payment state versus business state

| Trusted observation | PaymentAttempt.status | Order.paymentStatus (ONLINE_TEST) |
| --- | --- | --- |
| Awaiting checkout, no attempt | No provider attempt | TEST_PENDING |
| Created/authorized/processing, unavailable or uncertain provider result | PENDING (or checkout UNCERTAIN without provider payment) | TEST_PROCESSING |
| Verified terminal failed attempt, no other unresolved/successful attempt | FAILED | TEST_FAILED; retry only if eligible |
| Matching captured test payment, zero refunded amount, accepted under live reservation | SUCCEEDED, acceptedForOrder=true | TEST_SUCCEEDED |
| Matching capture too late, conflicting extra success, mapping/amount/refund or state discrepancy | SUCCEEDED for trustworthy matching captured evidence but not accepted; otherwise REVIEW_REQUIRED with observed facts | TEST_REVIEW_REQUIRED for unresolved conflict |
| Unverified client failure/dismissal | Do not trust as provider transition | Preserve existing state or show processing while reconciling |

Provider states are **not** marketplace enums. Provider order states created/attempted/paid and provider payment states such as created/authorized/captured/failed/refunded are separate. A provider order marked paid may stay paid after a refund; fetch and check individual payment fields and refund facts. Authorized is not captured, and failure may be followed by late authorization. Never overwrite trusted capture evidence with an older authorized/failed snapshot. Use current verified provider evidence plus monotonic business constraints. If contradictory/newer information indicates refund or dispute, preserve old accepted/capture evidence and open review; do not pretend capture never occurred.

Order can transition RESERVED -> CONFIRMED only on accepted captured test payment, or offline-confirmed arrangement. It becomes COMPLETED only after handoff conditions. Cancel/expire/review must preserve payment evidence and exclusive claim rules.

```mermaid
stateDiagram-v2
    [*] --> TEST_PENDING
    TEST_PENDING --> TEST_PROCESSING: Start checkout
    TEST_PROCESSING --> TEST_FAILED: Verified failed and no unresolved attempt
    TEST_FAILED --> TEST_PROCESSING: Eligible retry on same provider order
    TEST_FAILED --> TEST_SUCCEEDED: Trusted late status while claim still valid
    TEST_PROCESSING --> TEST_SUCCEEDED: Capture accepted by backend
    TEST_PROCESSING --> TEST_REVIEW_REQUIRED: Unknown or conflicting state
    TEST_FAILED --> TEST_REVIEW_REQUIRED: Late success after expiry or conflict
    TEST_SUCCEEDED --> TEST_REVIEW_REQUIRED: Refund/conflicting later evidence
    TEST_REVIEW_REQUIRED --> TEST_SUCCEEDED: Eligible reviewed acceptance
```

Diagram is a payment summary, not a permission to reopen cancelled/sold listings. A reviewed acceptance requires valid exclusive claim and other File 7–8 guards.

## 5. Online checkout and order creation

```mermaid
sequenceDiagram
    actor B as Buyer
    participant UI as React
    participant S as Order and payment services
    participant DB as MongoDB
    participant R as Razorpay TEST
    B->>UI: Review item and choose online test
    UI->>S: Reserve listing + reviewed revision and price
    S->>DB: Atomic order/claim/expiry
    S-->>UI: RESERVED
    UI->>S: POST payment/checkout + retry key
    S->>DB: Claim durable creation operation
    S->>R: Create test order with stable receipt
    R-->>S: Provider order ID or uncertain response
    S->>DB: Validate and durably save mapping
    S-->>UI: READY options or PROCESSING
    UI->>R: Standard Test Checkout
    R-->>UI: Handler success/failure/dismiss signal
    UI->>S: Submit permitted result
    R-->>S: Signed webhook (asynchronous)
    S->>R: Trusted payment and order fetch
    S->>DB: Reconcile and conditionally accept once
    S-->>UI: Authoritative order/payment status
```

### 5.1 Reserve and start checkout

1. Buyer selects ONLINE_TEST on another seller's ACTIVE listing, reviews price and content revision. Order service validates verified active buyer/seller, current listing approval, amount range, item availability and immutable snapshot. Atomically claim listing and create Order with RESERVED, TEST_PENDING, holdsClaim=true and expiry. Handle simultaneous buyers with File 7 transaction/index invariants.
2. Buyer POSTs checkout with stable idempotency key. Recheck actor, order method/status, unexpired claim, eligibility, absence of closeRequestedAt or accepted payment, matching listing claim and unresolved processing. If already confirmed, return authoritative state rather than start new checkout.
3. In transaction, create/reuse unique PaymentCheckout. Persist stable receipt, expected amount/currency, operationId, state CREATING and fenced leaseToken/leaseUntil. Concurrent checkout requests must observe same operation; no duplicate provider request. Update order version/TEST_PROCESSING. Commit before external call.
4. Adapter creates test provider order using server-calculated values. Example request (placeholders only):

```json
{
  "amount": 35000,
  "currency": "INR",
  "receipt": "cc_t_65a000000000000000000005",
  "partial_payment": false
}
```

   Include no private email, card, campus identity, raw JWT or unrelated notes in provider request. If minimal provider correlation note is needed use non-sensitive opaque reference. Use current official SDK version and request contract; confirm provider response ID, receipt, amount, currency and expected order mapping. Persist mapping under operation/lease fence, whether or not browser still awaits it.

5. Revalidate order/claim/expiry/close intent before returning READY. Record `reservation.checkoutOfferedAt` server timestamp in guarded transaction whenever returning eligible checkout parameters. If creation succeeded but claim expired/closed, do not offer checkout; persist mapping and reconcile/review. Return 202 PROCESSING if operation pending/uncertain.
6. If READY and still eligible, repeated requests may reuse exactly that provider order. No second provider order simply because checkout dismissed or a payment failed; reconcile all attempts before permitting another attempt. Provider paid/authorized or unresolved activity blocks retry; do not guess from local failure.

### 5.2 Recover uncertain provider order creation

A MongoDB transaction cannot cover Razorpay HTTP request. A timeout, ambiguous 5xx, crash after provider accepted or lease expiry might mean provider created an order.

- Mark local checkout UNCERTAIN using guarded write; don't discard receipt/op ID. Reconciler claims lease with new fence, queries provider test account by exact receipt (paginate as needed), checks amount/currency and correlation, stores unique mapping once. Ignore stale completion's attempts to overwrite the active lease; preserve verified observations for reconciling same receipt.
- If exactly one valid matching order found, adopt it, only open checkout if order still eligible. If multiple/mismatch, place review; never pick arbitrary.
- If lookup returns none or provider unavailable, absence at one instant does not prove order creation did not occur. Retry read with bounded backoff. Do not repeat ambiguous create blindly or make a new random receipt. Only retry an operation after trusted definitive no-create outcome and reconciliation, using same receipt and guarded ownership; otherwise maintain UNCERTAIN/review for authorized operational resolution. A provider validation rejection known not to create an order may become FAILED, but still verify prior uncertainty before retrying.
- If no creation evidence can safely be established, show payment unavailable/review and keep reservation consistent rather than invent successful checkout. Escalate with receipt/operation ID and sanitized diagnostic history; explicit admin review may close an unresolved test case without fulfillment after documented evidence, never allow reassignment-and-confirm of late capture.

### 5.3 React checkout

Use provider's documented Standard Checkout script `https://checkout.razorpay.com/v1/checkout.js`, approved CSP and lazy-load error handling. Render one instance per active attempt; prevent duplicate open/simultaneous clicks in UI. Open only following user gesture, check response mode TEST and key test prefix. Backend readiness is mandatory; frontend check is defense in depth.

Illustrative option mapping (use current API wrapper, idempotency keys and callbacks from File 8; this is not full production integration):

```js
// data is the authenticated server response READY projection.
const opts = {
  key: data.checkout.key,
  order_id: data.checkout.order_id,
  amount: data.checkout.amount,
  currency: data.checkout.currency,
  name: data.checkout.name,
  description: "Simulated campus marketplace payment",
  handler: async (result) => {
    await verifyOnBackend({
      razorpay_order_id: result.razorpay_order_id,
      razorpay_payment_id: result.razorpay_payment_id,
      razorpay_signature: result.razorpay_signature,
    });
    await refreshAuthoritativeOrder();
  },
  modal: {
    ondismiss: async () => {
      await recordClientSignal("DISMISSED");
      await refreshAuthoritativeOrder();
    }
  }
};
const checkout = new window.Razorpay(opts);
checkout.on("payment.failed", async () => {
  await recordClientSignal("CLIENT_FAILURE");
  await refreshAuthoritativeOrder();
});
checkout.open();
```

Construct actual options from explicit allowlisted fields; do not forward arbitrary server/client object to checkout. Do not collect card/CVV/OTP/UPI details in Campus Cart; use provider-hosted test fields, synthetic test values only. Avoid sending optional prefill personal data unless approved. Never send app auth tokens to provider scripts/API. A handler failure, tab close or callback loss does not imply payment failed. Handle asynchronous errors, reload authoritative state, display processing until resolved; prevent retry while pending. Stop polling when terminal or review/after bounded duration; continue server reconciliation even after browser leaves.

## 6. Checkout signature verification and authoritative confirmation

Backend buyer-only route POST /orders/:id/payment/verify accepts exactly:

```json
{
  "razorpay_order_id": "order_PLACEHOLDER",
  "razorpay_payment_id": "pay_PLACEHOLDER",
  "razorpay_signature": "HEX_SIGNATURE_PLACEHOLDER"
}
```

Validate formats/lengths, ownership and stored checkout mapping. Compare incoming razorpay_order_id to server-stored providerOrderId; use the **stored ID** in signature calculation. Never let incoming amount/currency/order/payment ID override mapping.

Official algorithm: HMAC-SHA256 using test API key secret and message `storedProviderOrderId + "|" + razorpay_payment_id`. Decode validated 64-character hex to bytes, constant-time compare same lengths. Use maintained SDK or Node crypto with explicit validation (example helper):

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verifyHmacHex(secret, message, supplied) {
  if (typeof supplied !== "string" || !/^[0-9a-fA-F]{64}$/.test(supplied)) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(message).digest();
  const actual = Buffer.from(supplied, "hex");
  return actual.length === expected.length && timingSafeEqual(expected, actual);
}

// After schema, auth, ownership and mapping checks:
const valid = verifyHmacHex(
  razorpayTestKeySecret,
  storedProviderOrderId + "|" + request.razorpay_payment_id,
  request.razorpay_signature
);
```

Reject invalid signature (400 INVALID_PAYMENT_SIGNATURE) or mismatched order mapping; safe log/audit metadata, no accepted payment mutation. Signature validation authenticates returned identifiers but does not prove capture, amount, eligibility or fulfillment.

After valid signature, fetch payment with ID and associated order via trusted test API. Verify:

- Provider payment ID matches signed identifier; payment's order_id equals checkout providerOrderId. Authenticated provider order receipt matches local merchant reference and fields.
- Payment and order amount match immutable amountMinor exactly; currency INR; no partial payment; provider expected amount_paid equals full amount and amount_due=0 for accepted capture.
- Payment status captured and captured flag consistent, not refunded (amount_refunded=0 and no contradictory refund status); provider order paid. If status details lag/inconsistency, stay processing or review; never infer capture from signed IDs or order paid alone.
- Test account mapping/credentials verified. Order is ONLINE_TEST; buyer/seller active eligible; listing still owns exact Order claim, approval and sold rules hold; Order RESERVED and no cancellation/expiry close intent; server time before expiresAt. Only accept one attempt.
- If trusted evidence does not yet satisfy capture, record pending/failed or review and schedule reconciler. Return 202/authoritative order status; for accepted capture return OrderDetail confirmed, test payment label. Never create a new order on verify.

All provider fetches happen outside MongoDB transaction. Apply normalized observations inside guarded transaction with version/session checks; never place external API calls in retryable transaction. Persist only allowlisted identifiers/status/amounts, verification source and timestamps. Do not store raw signatures or arbitrary personal info from fetched provider entity. Duplicate checkout verify returns existing logical result, rechecks authorization, and never re-accepts payment or repeats notification.

## 7. Webhooks, durable inbox and reconciliation

### 7.1 Ingress and signature

Webhook is server-to-server and distinct from browser handler/verification. Mount route before global JSON parser on Express. Use raw bytes, size/content limits and reject unsupported content encoding rather than accidentally verifying re-serialized or decompressed content that differs from signed bytes. Example structure:

```js
app.post(
  "/api/v1/webhooks/razorpay",
  express.raw({ type: "application/json", limit: "256kb", inflate: false }),
  webhookController
);
// general JSON middleware mounted after this route
app.use(express.json({ limit: "256kb" }));
```

The webhook controller:

1. Require valid content type/body/size, read one valid `X-Razorpay-Signature` header; verify HMAC-SHA256 of **unmodified raw request body** using the distinct configured test webhook secret (helper from §6 with Buffer input). Do not parse JSON or reconstruct bytes before signature check. Reject invalid signature; do not store as trusted inbox or mutate order. Log only redacted diagnostic code/trace ID.
2. After signature passes, parse bounded JSON, validate allowlisted schema and expected test account context. Do not assume same payload structure implies test mode; endpoint/secret/test SDK and verified mappings establish context. Reject malformed payload safely.
3. Read provider's `x-razorpay-event-id` header when valid, namespace as `id:<provider event>`; fallback `sha256:<raw body digest>` when absent. Header alone is not trust proof; use validated signed body. Unique index provider+mode+eventKey; store payloadDigest, relevant identifiers, eventType and minimal normalized data. Distinct event IDs can concern same payment; business idempotency required separately.
4. Attempt durable insert. Existing same key + digest means acknowledged duplicate; return 2xx without repeating transition. Same key with different digest is integrity/security review, never overwrite original; preserve separate redacted audit and alert, respond safe conflict/non-success. Different fallback digest may be processed as separate event but domain constraints prevent duplicate acceptance.
5. Return 200/202 only after durable acceptance (or confirmed identical existing record). On DB/unavailable persistence, return 503 so provider can retry. Do not wait for slow provider fetch on ingress. Never acknowledge unpersisted work as successfully received.

Maintain old webhook secret for bounded approved rotation retry window only if required by provider's retry behavior; use a configured keyring and audit rotation. Never select a secret using untrusted header value alone; no live keys in keyring.

### 7.2 Event processing

| Event | Worker behavior |
| --- | --- |
| payment.authorized | Record observation, fetch current payment/order. Authorized alone pending, not successful; if fetched capture now valid, apply same acceptance service. |
| payment.captured | Fetch authoritative data, validate IDs/amount/currency/refund/claim and accept exactly once or review. |
| payment.failed | Fetch current attempt/order; record failed if confirmed and no newer conflicting status. Do not fail another accepted attempt or cancel order blindly. |
| order.paid | Fetch order and associated attempts, find matching captured non-refunded payment; reconcile once; do not trust event type alone. |
| Supported refund/change event | Reconcile existing payment and preserve capture/accepted history; flag test review when refunded/conflict; no refund call. |
| Unknown/unneeded verified event | Record ignored/no-op processing outcome; no state mutation; alert if unexpected relevant event requires parser review. |

Inbox worker claims RECEIVED/RETRYABLE due rows via guarded leaseToken/leaseUntil, increases attemptCount and fetches needed provider facts. If event arrives before local provider ID mapping (e.g. creation in progress), retain and reconcile by trusted receipt/mapping; never create a marketplace Order from event payload. Unknown provider mapping, mismatch or retry exhaustion gets REVIEW_REQUIRED after bounded retries; keep evidence and admin visibility. A worker crash or stale lease can be retried safely.

Normalize current provider evidence and process transaction using the same service for checkout callback, webhook and polling/reconciliation:

1. Re-read and guard Order, checkout, attempt, user eligibility and listing claim/version. Verify observation belongs to this expected mapping. Upsert attempt keyed by providerPaymentId; never merge distinct provider payments.
2. Preserve stronger verified financial evidence and timestamps. Out-of-order authorized/failed event cannot downgrade accepted capture. If different captured payment already accepted or newly observed capture is after release/expiry/close request, record actual attempt facts (not accepted), flag review.
3. Only when all acceptance requirements hold and claim valid, set attempt SUCCEEDED/acceptedForOrder, set Order.acceptedPaymentAttemptId, paymentStatus TEST_SUCCEEDED, status CONFIRMED, confirmedAt/reservation.confirmedAt; leave listing RESERVED/claim in place. If already accepted identical payment, no-op.
4. Append order event with stable domain event key, redacted audit/outbox notification and inbox processed state together. Database partial unique accepted-payment and claim indexes backstop racing workers.
5. Commit before emitting realtime/notifications. Retry transient DB errors, read existing result on duplicate constraints, don't send duplicate business success because provider delivered multiple event types. Delivery at least once; business effect idempotent.

```mermaid
flowchart TD
    H[Raw webhook] --> V{Valid test signature?}
    V -->|No| X[Reject and redact audit]
    V -->|Yes| I[Persist verified inbox with dedupe key]
    I --> A[Acknowledge durable event]
    I --> W[Worker lease and trusted provider fetch]
    W --> C{Mapping and captured facts match?}
    C -->|Pending or failed| P[Preserve or update attempt and retry as appropriate]
    C -->|Mismatch or refund| R[Review with retained facts]
    C -->|Yes| S{Valid owned unexpired claim and no prior other acceptance?}
    S -->|Yes| T[Atomic accept payment and confirm order]
    S -->|No| R
    T --> O[Committed outbox notifications]
    P --> O
    R --> O
```

## 8. Reservation expiry, cancellation, retry and race handling

Server expiry is not provider-side cancellation. Do not assume a previously issued provider order or open checkout can be invalidated by setting local status. Provider may later authorize/capture previously initiated attempts; late success must not steal another buyer's item.

### 8.1 Close protocol

Use durable close intent on Order to arbitrate with checkout issuance/verification; both actions write guarded order state, not separate unchecked resources.

1. On explicit valid cancellation before confirmation, moderator-related closure/review, or expiry (server now >= reservation.expiresAt), set reservation.closeRequestedAt and closeReason in guarded transaction (do not reset on retries). Stop issuing checkout parameters and reject new attempts. If Order already confirmed, use review workflow, not ordinary expiry release.
2. OFFLINE or ONLINE_TEST with no checkout ever created and no pending creation: if still RESERVED and uncontested, finalize safe cancellation/expiry and release atomically.
3. For created/ready or uncertain checkout, worker checks provider order plus all attempts, resolves pending creation and signed inbox observations. If captured, authorized/created-but-unresolved, inconsistent, refund-related or otherwise uncertain, hold claim and mark/reconcile review as appropriate. Do not free listing simply because timer ended or user clicked close.
4. For known resolved failure/no attempt and no pending trusted evidence, wait configured reconciliation grace after last checkout offer/close intent (use later timestamp) when checkout parameters were issued, re-fetch latest status and verify no unresolved activity; this bounds risk but cannot eliminate provider-late-payment possibility. Buyer sees expiry/cancellation processing, may not start another checkout. If reconciliation fails or unresolved provider status persists, enter REVIEW_REQUIRED, retain existing claim and surface admin exception; no infinite hidden wait.
5. Final safe release transaction checks current Order version/status, holdsClaim=true, no accepted payment, close intent and reconciled checkout facts; mark Checkout CLOSED (local only), Order CANCELLED or EXPIRED, set releasedAt/terminal timestamp and holdsClaim=false. Clear listing.claimOrderId only if exact Order ID. Return to ACTIVE only when still eligible and unsold; otherwise remain appropriately unavailable/moderated. Persist order event and notices.
6. If verified capture arrives after close intent/expiry/release (even if provider attempt began earlier), retain all evidence and route to TEST_REVIEW_REQUIRED. Never automatically confirm or reopen an already released/assigned/sold listing. If item is still exclusively held by same Order under review, admin may apply an eligible reviewed resolution with trusted capture, current eligibility and explicit buyer agreement. MVP has no re-claim endpoint after release. If claim gone, resolve without fulfillment and retain observed test result, never assign another buyer's transaction.

### 8.2 Decision table

| Situation | Buyer UI | Backend result |
| --- | --- | --- |
| User closes checkout | Checkout dismissed; show current status | Record client event; recheck provider, retry only if valid/no outstanding attempt |
| Trusted failed attempt, claim valid | Failure and retry if offered | TEST_FAILED; same provider order reused only after all prior activity reconciled |
| No webhook / network outage | Processing, not success or failure | Durable pending reconciliation; retry provider reads with backoff |
| Checkout expires but captured pending or authorized | Processing/review, no new checkout | Retain same claim while unresolved; inspect trusted state and review |
| Expired no attempt/known resolved failed | Expiring then expired | Close protocol safely release; listing eligible for other buyer |
| Capture after listing released/reallocated | Test payment review required | Store observed capture without acceptedForOrder, preserve new buyer's claim |
| Multiple callbacks and duplicate events | One confirmation | Unique accepted attempt, no-op processing and deduped notification |
| Capture then refund/change observed | Review notice; no promised refund | Keep old capture/acceptance evidence, show review-required summary, block uncompleted handoff when disputed |
| Admin resolves reviewed cancellation | Resolved cancellation, test outcome explained | Guard legal claim handling, retain facts/audit; no actual refund/payout issued |

Never treat signed webhook arrival order, browser timer, provider order creation, checkout close or a single failed payment attempt as proof the order should be released or completed. When close and confirmation race, shared version/guarded transaction ensures one legitimate ordering: confirmation committed before close prevents ordinary expiry; close committed first prevents automatic acceptance and goes to review. If external capture races after last trusted fetch but release commits first, late reconciliation is the safety fallback.

## 9. Offline payment and handoff

No external payment API calls for OFFLINE, including cancellation or retry. Buyer reserves listing (status RESERVED, paymentStatus OFFLINE_PENDING) and parties arrange collection/payment directly. Campus Cart does not initiate transfers or verify financial receipt.

1. Seller confirms arrangement through File 8 endpoint before reservation expires; server changes Order to CONFIRMED with same exclusive claim. If not agreed, expire/cancel safely.
2. Buyer reports payment made via buyer-authorized endpoint; seller acknowledges payment received via seller-authorized endpoint. Timestamps server-assigned, independent, idempotently recorded. OFFLINE_BUYER_REPORTED when buyer reports and seller not yet acknowledged; OFFLINE_ACKNOWLEDGED only after both required statements. If seller acknowledges first, preserve independent statement without falsely reporting buyer acknowledgment.
3. If disputed/no-show/nonpayment, report/review sets OFFLINE_DISPUTED and prevents uncontrolled completion/release. Admin decision requires reason; never record fake verified external transfer or erase statements.
4. For both methods, buyer confirms receipt and seller confirms handoff via actor-specific endpoints. Complete only with CONFIRMED/eligible reviewed status, required accepted test success (online) or OFFLINE_ACKNOWLEDGED (offline), valid exclusive claim and both handoff acknowledgments. Transaction marks Order COMPLETED, listing SOLD (or retained moderated-hidden state with soldOrderId), releases active claim and records event/notice. No payment success alone completes order.

```mermaid
flowchart TD
    A[Offline reservation] --> B{Seller confirms arrangement in time?}
    B -->|No| C[Safe cancellation or expiry]
    B -->|Yes| D[Order confirmed; claim retained]
    D --> E[Buyer payment statement]
    D --> F[Seller receipt statement]
    E --> G{Both payment acknowledgments?}
    F --> G
    G -->|Yes| H[Buyer and seller confirm handoff]
    G -->|Dispute| R[Admin review]
    H --> I[Atomic completion and SOLD]
```

Physical handoff in the online test workflow is a simulated payment scenario, not a real transfer to seller; provide clear pilot instructions. Campus users who need real payment arrangements should use the explicit OFFLINE workflow, not rely on test checkout evidence.

## 10. Buyer/seller/admin UX and operations

- Order detail shows saved price, payment method, expiry/processing deadline, separate payment status/order status, available actions computed by backend, and test banner: **"TEST PAYMENT — no real money will be charged or sent to the seller."**
- Test checkout button disabled when pending creation/verification, expired, close in progress, unavailable, dispute or own listing. Refresh button/status poll obtains current server truth. Success: "Test payment verified — order confirmed; no real funds transferred." Failure: "Test payment unsuccessful" only when trusted failure; dismissal: "Checkout closed — checking status." Review: "Payment status needs review; do not pay again while unresolved."
- Offline checkout label: "Arrange payment directly with the seller. CAMPUS CART records acknowledgments only." Show separate buyer and seller statements, not a real card/bank receipt or simulated payout.
- Buyer/seller notifications include reservation, confirmed test/offline arrangement, failed attempt where useful, expiry/cancel, review and completion. Use committed outbox/dedupe keys and private recipient routes. Seller must not infer bank settlement from TEST_SUCCEEDED.
- Admin payment queue: uncertain checkout creation, delayed unmatched event, conflicting/late capture, unresolved expiry/cancel, refund-related observations, mismatched amount/currency, verification/inbox errors and stale leases. Show internal reference, safely redacted provider IDs, expected/observed amount, TEST mode, claim owner/status, event timeline, evidence timestamp and retry status. Restrict raw data/credentials and privileged actions.
- Admin reconciliation triggers trusted provider read + standard guarded processor, never generic status edit. Document reason, actor/time and evidence/result. Do not permit manual mark-paid without verified facts, forced completion or reassignment. Review outcomes can close without fulfillment or accept only valid retained claim with trusted facts (and authorized parties/acknowledgments). No financial refund promises.
- Analytics: count accepted test payments once per internal order; label simulated volume, period and INR. Count failed provider attempts separately, show unresolved review backlog, offline acknowledgment count and completed sales. Never classify test volume or offline self-reported amount as actual platform revenue or settlement.
- Monitor creation timeout/UNCERTAIN count, webhook invalid signature rate, inbox lag/retries/dead-letter, expiry review hold duration, reconciliation exceptions, provider test outage and inconsistent claim mapping. Alert authorized operations, keep sanitized correlation IDs and approved retention. Periodically reconcile pending/open and recently closed test orders for late attempts; webhook remains primary, use provider reads when missed/delayed or before safe release. Configure polling bounds and provider rate limits, recover crashed worker leases; no unbounded every-browser-poll provider call.

## 11. Test plan — mandatory integrated coverage

Unit tests use isolated synthetic secrets and fixtures for HMAC/validation, normalized observation, amount parsing, transition decisions and idempotency. Integration tests use transaction-capable MongoDB and controlled provider adapter/test account; avoid mocking checkout success as proof of complete application. Actual end-to-end test checkout and webhook delivery must be demonstrated in the approved test environment using provider's documented current test values; never enter real card, bank, OTP or UPI information. Use provider's test-card mock success/failure page or documented test UPI scenarios if enabled; never use a real payment address. Record redacted order/attempt/event identifiers and expected/actual state.

| ID | Scenario | Required result |
| --- | --- | --- |
| PAY-01 | Missing/live/wrong test config, test-only startup | Checkout unavailable/fail readiness; no live request, secret or toggle reachable |
| PAY-02 | Valid eligible reservation and create checkout | Amount in paise from snapshot; two concurrent requests map one provider order and receipt |
| PAY-03 | Timeout or crash after provider create before local save | Durable UNCERTAIN recovered by receipt; no duplicate ambiguous create or wrong ID adoption |
| PAY-04 | Actual successful test checkout | Valid signature plus captured matching provider facts -> one accepted attempt, confirmed order, retained item claim |
| PAY-05 | Authorized only, delayed capture, missing handler/tab close | Pending until trusted capture; webhook/reconciler can confirm independently; no fake success |
| PAY-06 | Invalid/malformed signature, tampered submitted provider order | Reject verification; no accepted test payment/state mutation |
| PAY-07 | Mismatched payment ID/order/receipt/amount/currency, partial or refunded state | Never accept; preserve facts and review |
| PAY-08 | Actual test provider failed attempt, retry allowed | TEST_FAILED based on trusted facts; valid retry reuses provider order, no new internal order |
| PAY-09 | Checkout modal dismissal/client failure | Record event only; no forced failure or cancellation; authoritative reload/reconcile |
| PAY-10 | Real test signed webhook, tampered raw body, incorrect secret | Legitimate event durable and processed; invalid rejected; raw-body fixture verifies original bytes |
| PAY-11 | Webhook replay and distinct event types for same attempt | Same event no-op; distinct event reconciled without duplicate acceptance/order/event/notification |
| PAY-12 | Out-of-order capture/authorized/failure events and lost webhook | No regression of capture; trusted fetch/reconciliation restores authoritative state |
| PAY-13 | Two verified candidate attempts/concurrent verification workers | At most one accepted attempt; extra conflicting success retained for review |
| PAY-14 | Webhook persistence failure, processing crash, lease expiry | No false acknowledged receipt; retry recovers; transaction/outbox business effect once |
| PAY-15 | Cancel/expire before provider order, ready no attempt, terminal failed attempt | Safe close/release only after checks; no deletion; eligible listing available |
| PAY-16 | Pending/uncertain checkout expiry or cancellation | Stop new checkout; hold until reconciliation or visible review; no double sale |
| PAY-17 | Close intent vs captured verification race; late success after release/new reservation | Guarded ordering; late payment never takes new buyer claim; review/evidence persisted |
| PAY-18 | Offline arrangement, buyer/seller acknowledgment, both handoff confirmations | No provider API call/checkout; correct independent statuses, order completed/listing sold once |
| PAY-19 | Unauthorized buyer/seller/admin actions; contested handoff | 403/404/409 as appropriate; no arbitrary confirmation, actor spoof, payout/refund or state overwrite |
| PAY-20 | Live-key scan, front-end labels, admin analytics and notification retries | Explicit test labels, no actual settlement claims, simulated totals deduped, no secrets/card data leaked |

**Completion gate:** all provider, backend, persistence, frontend, reconciliation and failure tests above pass. Document actual test dashboard evidence and unresolved limitations. Missing real test credentials/provider configuration is a blocker to claiming an integrated checkout works; do not replace with fake success. Live payments and seller settlements remain outside approved scope.

## 12. Future settlement boundary

A separate proposal is necessary before any live money movement: approved marketplace business/merchant arrangement; verified seller onboarding/linked-account eligibility, consent, settlement and refund responsibilities; dispute, compliance, accounting, reconciliation, access and security policy; separately approved provider product/configuration; sandbox validation and human approval. This document does not authorize enabling live configuration, creating transfers or holding seller funds. Do not build live activation as a toggle or use ordinary merchant checkout as an assumed automatic split-settlement service.

## 13. Official technical references

Use these current official contracts when implementing provider-specific requests and tests. Project state machine, claim and safety rules above are Campus Cart-specific.

- [Razorpay Standard Web Checkout — Integration Steps](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/)
- [Razorpay — Create an Order](https://razorpay.com/docs/api/orders/create/)
- [Razorpay — Fetch All Orders](https://razorpay.com/docs/api/orders/fetch-all/)
- [Razorpay — Fetch Payments for an Order](https://razorpay.com/docs/api/orders/fetch-payments/)
- [Razorpay — Fetch a Payment With ID](https://razorpay.com/docs/api/payments/fetch-with-id/)
- [Razorpay — Orders and states](https://razorpay.com/docs/payments/orders)
- [Razorpay — Test Card Details](https://razorpay.com/docs/payments/payments/test-card-details)
- [Razorpay — Test UPI Details](https://razorpay.com/docs/payments/payments/test-upi-details)
- [Razorpay — Payment Capture Settings](https://razorpay.com/docs/payments/payments/capture-settings/)
- [Razorpay — About Webhooks](https://razorpay.com/docs/webhooks)
- [Razorpay — Validate and Test Webhooks](https://razorpay.com/docs/webhooks/validate-test/)
- [Razorpay — Route (future separately approved marketplace option only)](https://razorpay.com/docs/payments/route/)
