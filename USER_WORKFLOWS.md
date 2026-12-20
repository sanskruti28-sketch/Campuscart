# CAMPUS CART — User Workflows

**Documentation file:** 06 / 15  
**Audience:** The implementation agent responsible for the complete MERN application  
**Scope:** End-to-end interactions, business rules, user-visible states and workflow acceptance criteria

This document specifies the behavior of CAMPUS CART, the college-exclusive second-hand marketplace for verified TCET students. Implement each journey against real backend services and persistent data, not merely frontend mockups. Screen design belongs in `UI_UX_SPECIFICATION.md`; schemas, endpoint contracts, security mechanisms, provider integration and test implementation belong in their corresponding numbered documents.

## 1. Actors and shared workflow rules

| Actor | Allowed journeys |
| --- | --- |
| Unauthenticated visitor | Register, verify college email, log in and recover account access. |
| Student (verified, active) | Browse, search, wishlist, list items, buy, sell, reserve, manage orders, communicate, report, manage profile and view notifications. |
| Admin (active) | Manage users, review listings and reports, monitor orders and payment exceptions, view analytics and perform audited moderation. |

- Only **student** and **admin** are roles. Buyer and seller describe a student's relationship to a listing or order; the same student can perform both journeys.
- Restrict marketplace data and actions to authorized users, not just hidden navigation. Prevent access to other students' private conversations, orders, profiles or administrative information.
- Prevent a student from purchasing or reserving their own listing. Students cannot moderate their own listings or assign themselves admin privileges.
- Server-persisted state is authoritative. Refreshing a page, using the back button, duplicating a browser tab, losing a socket connection or submitting twice must not duplicate business actions.
- Preserve valid form inputs during recoverable errors, prevent duplicate submission, display clear loading/empty/error states, and provide a safe retry or return path.
- Display prices in INR. The backend validates amounts, ownership, availability, status, role and permissions at every sensitive action.

### MVP decisions to validate against the other handoff files

The brief does not specify every marketplace policy. Use these defaults unless an approved requirement specifies otherwise:

1. Treat each listing as a single second-hand item; only one active reservation or committed order may claim it at a time.
2. Public self-registration creates student accounts only; authorized admins are provisioned separately. Configure approved TCET email domains and aliases rather than guessing them.
3. All newly submitted listings and material changes to approved listings require moderation before publication. Allow drafts.
4. Reserve an item for a configurable duration; persist its expiry on the server and show the countdown to the buyer. Do not hardcode a college-specific deadline.
5. Offline payment is settled directly between students; record acknowledgments, not bank or cash transfers. Online checkout is **Razorpay Test Mode only**, not actual settlement.
6. Use buyer acknowledgment and seller confirmation for handoff completion; disagreements enter an administrative review path. No automatic production refunds, seller payouts or financial settlement.

The state names below are canonical workflow vocabulary for this document; reconcile their exact enum names with `DATABASE_DESIGN.md`, `API_SPECIFICATION.md` and `PAYMENT_INTEGRATION.md` without changing the underlying invariants.

## 2. End-to-end journey map

```mermaid
flowchart TD
    A[Register with college email] --> B[Verify email]
    B --> C[Login as student]
    C --> D[Student dashboard and marketplace]
    D --> E[Seller creates draft]
    E --> F[Submit for moderation]
    F --> G{Admin approves?}
    G -->|No| H[Review feedback and revise]
    H --> F
    G -->|Yes| I[Published active listing]
    D --> J[Search and filter marketplace]
    I --> J
    J --> K[Listing detail]
    K --> L[Wishlist or contact seller]
    K --> M[Request reservation]
    M --> N{Item available?}
    N -->|No| J
    N -->|Yes| O[Reservation and order created]
    O --> P{Payment method}
    P -->|Online| Q[Test checkout and backend verification]
    P -->|Offline| R[Direct payment arrangement]
    Q --> S[Confirmed order]
    R --> S
    S --> T[Arrange safe campus handoff]
    T --> U[Confirm completion]
    U --> V[Order completed and listing sold]
    O --> W[Cancellation or expiry]
    W --> I
    Q --> X[Pending reconciliation or payment exception]
    D --> Y[Report listing user or message]
    Y --> Z[Admin investigates and resolves]
```

Transitions returning a listing to ACTIVE are conditional on its continued moderation approval, seller eligibility and lack of another valid claim. A payment exception never automatically frees a listing without reconciliation.

## 3. Account registration, verification and access (WF-01)

**Entry:** Register screen.

1. Student provides name, college email, password and confirmation, and accepts required terms/privacy notice. Collect only required profile data.
2. Backend normalizes the email, checks an explicitly allowed TCET domain and validates password and duplicate-account rules. Store a password hash, not a password.
3. Create or reuse the pending-verification account safely; send an email containing a limited-life, single-use verification challenge.
4. Student opens the verification link or uses the approved verification mechanism. Backend validates challenge, expiry and account association; marks the email verified.
5. Student logs in with valid credentials. Backend checks verification and account status, issues authentication credentials and returns role-appropriate access.
6. Student lands on the marketplace or dashboard. Admin accounts land on the admin dashboard; they cannot self-register as admins.

**Alternatives:**
- Invalid/disallowed email, duplicate registration, weak password or incomplete form: give safe validation feedback without exposing account existence unnecessarily.
- Wrong, expired or used challenge: show recovery/resend flow; throttle resend and invalidate replaced challenges.
- Unverified account: deny marketplace access; provide verification recovery.
- Invalid credentials, expired session or disabled account: deny protected actions; recover via login or account support as appropriate. Preserve the intended destination only when it is safe and authorized.
- Forgot password: send a time-limited, single-use reset challenge, update password securely, invalidate affected sessions and request fresh login.
- Logout: invalidate applicable session/refresh credentials server-side, clear local authentication state and disconnect protected realtime session. Enforce status changes and revocation for future requests and socket actions.

**Done when:** an eligible student can verify and sign in, and an external, unverified, suspended or unauthorized account cannot access protected functionality even with direct requests.

## 4. Discovery, wishlist and contact (WF-02)

1. Student opens the marketplace. Fetch a paginated list of approved, active, discoverable listings.
2. Student enters search text, changes category/price/condition filters, selects sort order, or clears filters. Reset pagination on query change and keep query state consistent with navigation.
3. Listing cards link to current listing details. The detail screen shows title, images, description, condition, price, category, permitted seller details and actual availability.
4. Student may add/remove a listing from their private wishlist. Save the relationship once and reflect it across browsing and wishlist views.
5. Student can open an in-app conversation about the listing or use a seller-approved WhatsApp/email contact option. External contact does not reserve an item or constitute a payment/order.
6. If interested in purchase, select the reservation/checkout action (disabled for own listings or unavailable items).

**Alternatives:** No listings match: show empty results and reset filters. On network failure, allow retry. If an item becomes unavailable after results loaded, show current status at detail or reservation time. Retain eligible wishlist entries with unavailable indicators, but never allow their purchase; remove inaccessible content from student-visible results.

**Done when:** search/filter/sort/pagination produce correct results; wishlists remain private and survive reload; unavailable or own listings cannot be reserved.

## 5. Seller listing lifecycle (WF-03)

**Entry:** Student dashboard → Sell / Create listing.

1. Student enters required title, category, description, item condition, INR price and photos; may save a draft.
2. Validate fields, price, permitted image types/sizes/count and ownership. Upload images through the configured storage workflow; show progress and recoverable errors.
3. Student previews listing and submits for review. The listing is pending and not purchasable by other students.
4. Admin reviews submitted content. Approval publishes the listing; rejection records a clear reason and notifies the seller.
5. Seller views listing status and moderation feedback in their dashboard. Revise a rejected listing and submit it again.
6. Seller can edit or withdraw an eligible listing they own. Material edits to an approved listing withdraw it from public purchase until reapproved. A change must never silently alter an existing order's item/price snapshot.
7. When an order claims the item, restrict edits, withdrawal and deletion that would affect fulfillment. For cancellation, follow the order workflow rather than deleting the listing.
8. On completed handoff, listing becomes SOLD. Historical listing/order data remains available to authorized participants; students cannot re-enable or erase it to bypass transaction history.

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PENDING_REVIEW: Submit
    PENDING_REVIEW --> ACTIVE: Approve
    PENDING_REVIEW --> REJECTED: Reject
    REJECTED --> PENDING_REVIEW: Revise and resubmit
    ACTIVE --> PENDING_REVIEW: Material edit
    ACTIVE --> RESERVED: Exclusive reservation
    RESERVED --> ACTIVE: Valid release after cancellation or expiry
    RESERVED --> SOLD: Order completed
    DRAFT --> WITHDRAWN: Delete or withdraw
    PENDING_REVIEW --> WITHDRAWN: Withdraw
    REJECTED --> WITHDRAWN: Withdraw
    ACTIVE --> WITHDRAWN: Withdraw
    ACTIVE --> REMOVED: Admin moderation
    PENDING_REVIEW --> REMOVED: Admin moderation
    RESERVED --> REMOVED: Admin hold or removal with order review
```

A RESERVED listing remains unavailable while its order is confirmed or under unresolved review. Withdrawal/removal must preserve relevant history; authorized cleanup of unused images must not delete images referenced by existing transactions.

**Done when:** unpublished listings cannot be purchased; listing ownership is enforced; edits and removals are moderated correctly; concurrent operations cannot bypass reserved/sold states.

## 6. Reservation and order creation (WF-04)

**Entry:** Verified student on another seller's ACTIVE listing.

1. Buyer chooses online test payment or offline payment and reviews item, price, and seller.
2. Backend rechecks buyer/seller eligibility, listing approval and availability. Atomically claim the listing and create its reservation/order record(s), giving one buyer exclusive access.
3. Persist a price/item snapshot, parties, selected method, server-generated expiry and initial order state. Return a reservation reference and the current expiration time.
4. Display remaining time, selected payment method and next action; expose this status in both dashboards. Notify seller of the new reservation.
5. On payment confirmation or offline arrangement confirmation, transition the order to confirmed if valid and preserve the listing's exclusive claim until handoff resolves.
6. If reservation expires or the buyer cancels before commitment, release the claim only after checking pending payment/exception conditions. Reopen the listing only if still eligible. Seller receives cancellation/expiry feedback.

| Situation | Required outcome |
| --- | --- |
| Two buyers attempt reservation together | Exactly one succeeds; the other receives current unavailability. |
| Buyer retries the same action | Return the existing outcome; never create a second active order for the item. |
| Listing changed or removed | Revalidate before reserving; show current details or decline. |
| Price changes | Require buyer to review the new price before order creation. |
| Timer reaches zero in browser | Reload authoritative server state; a client countdown alone cannot release a listing. |
| Expired reservation with payment in flight | Reconcile/hold where needed; never blindly confirm, release or reassign. |

Scheduled expiry processing and reservation requests both enforce expiry safely. An expired reservation may release an eligible listing even if the original buyer never returns. Persist and reconcile state atomically or with an equivalent recoverable concurrency-safe mechanism.

**Done when:** only one valid claim exists per item, price snapshots are immutable, and expired/cancelled claims do not strand otherwise eligible listings or cause double-selling.

## 7. Online payment journey — Razorpay TEST MODE ONLY (WF-05)

**Mandatory:** No real charges, live keys, automatic activation of live payments, assumed split settlements or automatic seller payouts. The checkout, order records, dashboard labels, notifications and admin review must distinguish simulated payments from real financial transactions.

1. Buyer has a valid online reservation and selects Pay in Test Mode.
2. Backend creates or reuses the appropriate Razorpay test order for the server-authoritative amount/currency and ties it to the internal order/payment attempt.
3. Frontend opens test checkout with only the permitted public test key and backend-provided checkout data.
4. Checkout returns a success, failure or dismissal/cancellation signal. Client success is **not** proof of payment; show verification pending while submitting the checkout result to the backend.
5. Backend verifies the payment signature and reconciles provider identifiers, expected order, amount, currency, reservation ownership and payment status. Separately receive and verify webhook signatures; process each relevant event idempotently and reconcile out-of-order delivery. Never fulfill an order solely from client messages.
6. Only after a verified successful test payment and a valid claim: persist payment outcome, confirm order, keep listing reserved, and notify buyer and seller. Show an explicit test-payment confirmation, not a claim that the seller received money.
7. Buyer and seller arrange handoff using the messaging workflow. Payment success alone does not complete the physical order.

```mermaid
sequenceDiagram
    actor B as Buyer
    participant C as CAMPUS CART
    participant R as Razorpay Test Mode
    B->>C: Pay for valid reservation
    C->>R: Create or reuse test order
    R-->>C: Test order reference
    C-->>B: Launch test checkout
    B->>R: Test payment
    R-->>B: Checkout result
    B->>C: Submit result for verification
    R-->>C: Signed webhook (may arrive earlier or later)
    C->>C: Verify, deduplicate, reconcile and enforce claim
    C-->>B: Confirmed, failed, pending or review required
```

| Result | User journey and server behavior |
| --- | --- |
| Verified success, claim is valid | Mark test payment successful and confirm order once. |
| Failed payment attempt | Show reason when safe; allow retry only while reservation is valid and prior attempt is resolved. |
| Checkout dismissed/cancelled | Return buyer to current order state. Treat dismissal as a client signal, not authoritative failure. Allow explicit reservation cancellation when safe. |
| Timeout, disconnected client or delayed callback | Show processing/pending state, reload status and reconcile via trusted backend/provider evidence. |
| Invalid signature or mismatched data | Reject confirmation, record security event, show safe error and escalate when needed. |
| Duplicate callbacks/webhooks | Apply each business transition and notification once; do not create another order. |
| Verified success after expiry/cancellation, or conflicting provider state | Record verified evidence in a payment-review case; do not claim an item already released, assigned or sold. Do not silently mark success as failed or automatically promise a refund. |
| Test provider unavailable | Preserve consistent state; allow safe retry or cancellation after reconciliation. |

A single order may have multiple tracked attempts, but must never have more than one accepted payment outcome. Conflicting additional successes require review. Any future production payments or seller settlements require separate approval and a separately approved marketplace settlement arrangement.

**Done when:** test success/failure/cancellation, replay, duplicate/delayed events and signature failures are exercised end-to-end; the application cannot launch live checkout or claim a seller payout.

## 8. Offline payment and campus handoff (WF-06)

1. The buyer selects Offline Payment during reservation. The app makes clear that no online charge is initiated and payment arrangements occur directly between students.
2. Parties use in-app messaging (or an opted-in external contact) to agree on collection, payment method and a safe campus meeting. Display the expected price saved with the order.
3. Seller acknowledges the arrangement within the valid reservation window; backend confirms the order and maintains the exclusive item claim. If agreement is not reached, cancel or let the reservation expire.
4. At handoff, parties can inspect the item. Buyer records payment made when applicable; seller records payment received. Persist who recorded each action and when. Do not treat self-reported offline status as verified financial receipt or initiate a transfer.
5. Buyer confirms receipt of the item, and seller confirms handoff completion. For online test orders, show that the payment was simulated; use the same handoff confirmations without requiring real payment.
6. Backend completes order only after required acknowledgments and appropriate payment-state checks. Mark listing SOLD and notify both participants.
7. If either party reports non-payment, no-show, damaged/misrepresented item or disputed handoff, keep the relevant status visible and provide an order-related report/review path. Do not let one party independently mark a contested order complete or erase evidence.

**Done when:** an offline order is created and completed without any Razorpay call; offline payment status is tracked independently from handoff; conflicting claims or duplicate confirmations cannot falsely complete the order.

## 9. Dashboards and order management (WF-07)

Student views switch between buying and selling without account/role changes.

- **Buying:** current reservations, checkout retry/process status, confirmed orders, handoff actions, wishlist, conversation links, order history and report actions.
- **Selling:** draft/pending/approved/rejected/withdrawn/sold listings, incoming reservations and orders, agreed handoffs, permitted payment acknowledgment, history and moderation feedback.
- **Order detail:** immutable listing/price snapshot, parties' allowed information, method, reservation expiry where applicable, current order/payment/handoff states, event history and only the actions permitted for the actor.

```mermaid
stateDiagram-v2
    [*] --> RESERVED
    RESERVED --> CONFIRMED: Verified test success or acknowledged offline arrangement
    RESERVED --> EXPIRED: Safe expiry
    RESERVED --> CANCELLED: Safe cancellation
    RESERVED --> REVIEW_REQUIRED: Payment or order conflict
    EXPIRED --> REVIEW_REQUIRED: Late verified payment
    CANCELLED --> REVIEW_REQUIRED: Late verified payment
    CONFIRMED --> COMPLETED: Required handoff and payment acknowledgments
    CONFIRMED --> REVIEW_REQUIRED: Dispute or cancellation request
    REVIEW_REQUIRED --> CONFIRMED: Eligible reviewed resolution
    REVIEW_REQUIRED --> CANCELLED: Reviewed cancellation
    REVIEW_REQUIRED --> COMPLETED: Valid reviewed completion
```

Order state, payment state and listing state are separate; do not conflate checkout failure with order cancellation, payment acknowledgment with handoff, or completed order with actual seller payout. A failed attempt can leave an order RESERVED and retryable. Post-confirmation cancellation is an explicit review workflow that records reason and disposition; cannot automatically release the item while payment/handoff facts conflict. Admin-reviewed resolution must never override exclusivity or erase verified payment evidence.

**Done when:** dashboard status survives refresh, both parties see consistent transitions, unrelated users cannot read/change orders, and every terminal outcome preserves transaction history.

## 10. Realtime conversations, external contact and notifications (WF-08)

1. Student selects Message Seller from a listing or order. Create/reuse a conversation tied to authorized participants and context.
2. Fetch persisted message history with pagination. Join only the authorized private socket channel; do not rely on guessed room IDs.
3. On send, server authenticates sender, validates membership and content, persists message, then broadcasts the saved message and acknowledges receipt. Use stable message IDs to avoid duplicate sends.
4. Recipient receives the message and appropriate unread notification. Mark read via an authorized action; reconnect and reload missed messages from durable history.
5. Restrict contact of blocked/suspended users and handle removed listings without disclosing private data. Provide a report mechanism for abusive messages.
6. WhatsApp/email options are opt-in and displayed only as permitted by privacy settings. Explicitly open external contact; no automatic messaging, contact scraping or sharing private details.
7. Notifications cover verification, moderation outcomes, reservations, order changes, payment status, new messages, report decisions and account actions as relevant. Clicking opens an authorized destination; duplicate events should not create duplicate actionable notices. Unread counts and read states persist.

**Done when:** two test students can exchange persistent realtime messages; reconnect recovers missed data; unauthenticated and unrelated users cannot join rooms; external contact respects consent and does not claim order creation.

## 11. Admin and reporting workflows (WF-09)

### Report submission and resolution

1. Student selects Report on a listing, account, message or order. Select reason, optionally add details/evidence, and submit.
2. Backend validates the report target and reporter access, stores its identifier/context, prevents abuse and confirms submission. Preserve only evidence relevant to review.
3. Admin opens a report queue, filters by status/type, reviews relevant context and recorded history, and decides to dismiss, request clarification, act on a listing/user, or escalate an order exception.
4. Record decision, reason, acting admin and timestamp; notify relevant parties without exposing reporter identity or private evidence unnecessarily.

### Listing and user management

- Admin reviews pending listings and their existing context; approve, reject with reason, or remove inappropriate content. Result updates visibility and notifies seller.
- Admin views users by status and authorized details, suspends or restores accounts with a recorded reason, and cannot obtain passwords or secrets.
- Suspension/removal immediately blocks prohibited new actions. Existing reservations, orders and verified payments require deliberate cancellation or reconciliation as applicable; do not delete history or force an inconsistent release.
- Admins must use role-protected routes/actions. Privileged access, decisions and manual transaction-state changes are audited and constrained to permitted transitions.

### Monitoring and analytics

Admin dashboard presents counts/trends for verified active users, listing moderation, marketplace activity, orders, reservations, reports and test-payment outcomes using real persisted records. Clearly separate test payment totals and offline acknowledgments; neither is platform revenue or actual seller settlement. Filters and date ranges must match metric definitions. Avoid collecting unnecessary private data.

**Done when:** admins can review and act on reports/listings/users and reconcile exceptions; students cannot access admin operations; dashboards use real data, audit entries exist, and moderation does not corrupt linked orders.

## 12. End-to-end acceptance checklist

Run these journeys in a test environment using at least two eligible student accounts, one ineligible account and an authorized admin. Use additional accounts for concurrency and privacy checks. All tests must exercise the real frontend, backend, persisted state and configured test-mode integrations where applicable.

| ID | Scenario | Required observable result |
| --- | --- | --- |
| E2E-01 | Register, verify, log in, logout, recover password | Verified student obtains and loses authorized access correctly; external/unverified users blocked. |
| E2E-02 | Create draft, submit, reject, revise, approve and edit | Listing appears in correct states and search only when eligible; unauthorized edits blocked. |
| E2E-03 | Search, filter, sort, paginate, wishlist and remove | Accurate discovery and persistent private wishlist; stale/unavailable items cannot be bought. |
| E2E-04 | Concurrent reservations, retry, expiry and cancellation | Single exclusive claim; eligible listing safely available after release; no duplicate order. |
| E2E-05 | Valid test checkout and handoff | Verified test payment, one confirmed order, both handoff acknowledgments and listing SOLD. |
| E2E-06 | Failed, dismissed, delayed, duplicated or invalid-signature payment | No false success or duplicate transition; retry/reconciliation/review works and late success cannot steal a reallocated item. |
| E2E-07 | Offline arrangement, direct-payment acknowledgments and handoff | No online-charge API invocation; separate acknowledgment and completion records. |
| E2E-08 | Realtime chat, reconnect, external contact and notifications | Persistent private messages, missed-event recovery, unread state and consent-based contact. |
| E2E-09 | Report, moderate listing, suspend user, review transaction | Audit trail and appropriate notices; access revoked and linked orders handled coherently. |
| E2E-10 | Cross-account access and role escalation attempts | Unauthorized direct API and socket operations are denied; public registration cannot grant admin. |
| E2E-11 | Refresh/click twice/network interruption during critical actions | Durable state recovers; no duplicate reservations, payments, messages or notifications. |
| E2E-12 | Test-mode configuration and analytics | Live payment activation unavailable; simulated totals clearly labeled; admin metrics match database state. |

### Handoff completion condition

Every workflow must have usable screens, protected backend operations, persistence, validation, error handling, status feedback and automated tests. Reconcile workflow state transitions with the API/database/payment documents, and test the integrated application before marking the feature set complete. Do not substitute a UI prototype, hardcoded analytics, fake checkout success, fake moderation actions or non-persistent chat for implementation.
