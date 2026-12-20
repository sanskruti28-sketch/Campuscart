# CAMPUS CART — Admin and Moderation

**Documentation file:** 12 / 15  
**Audience:** The single implementation agent building and testing the complete application  
**Scope:** Admin dashboard, listing moderation, user management, reports, test-payment/order exceptions, analytics and audit

Implement with real authenticated Express routes, Mongoose persistence, guarded domain services and durable outbox. Follow Files 6–11 for business workflows, database/API contracts, security and integrations. Admin is the only privileged role; buyer/seller are relationships of students, not additional roles.

## 1. Authority and policy

- Only separately provisioned ACTIVE admins may access admin routes. Server checks current Session/User, role, object/action scope and legal business state. Frontend route protection is UX, not security.
- Admins review, moderate, restrict/restore student access, investigate reports, reconcile test-payment facts and resolve eligible order exceptions. They cannot impersonate students, view credentials, send messages as others, fabricate payment success, bypass a claim, rewrite transaction history, or initiate live charges, refunds or payouts.
- Admin actions require documented reason where appropriate, File 8 idempotency and expectedVersion/contentRevision guards, and durable audit. No generic status PATCH, arbitrary database-edit console, destructive bulk action or public admin registration/role change.
- Reports are allegations, not automatic verdicts. Never automatically suspend/remove based on number of reports. Review relevant evidence, current eligibility, prior decisions and approved policy; do not expose reporter identity or unnecessarily private evidence.
- Razorpay **TEST MODE ONLY**. Test checkout/accepted payment is simulated, not seller money or marketplace revenue. No payout/split-settlement/live activation.

**Proposed campus policy:** review new listings/material edits, assign one active report reviewer, record reason and proportionate action. Listing/content policy below, actual current student eligibility, retention, staff escalation and appeals need college policy owner approval; this is not a legal determination or confirmed TCET policy. Do not guess campus contacts or approved email domains.

**Explicit contract refinements:** File 8 report claim accepts optional `takeoverReason` for audited reassignment with fresh expectedVersion. Section 6 adds limited admin webhook-inbox endpoints to investigate unmatched provider events that cannot appear in Order queues. No new roles or arbitrary provider/status override. Reconcile these refinements with existing models/API/frontend/tests.

## 2. Admin workspace and permission matrix

Protected admin navigation: dashboard, listing review, students, reports, orders/payment reviews, analytics and audit. Each screen uses real API data, authorized detail/projections, status/search/date filters as applicable, bounded pagination, loading/empty/error/conflict states and explicit confirmation for consequential actions. No static demo analytics or fake approvals.

| Resource/action | Student | Admin |
| --- | --- | --- |
| Marketplace/listing detail | Eligible visible/owned context | Privileged review context |
| Create/edit/upload/withdraw listing | Own eligible listing only | Cannot edit content as seller |
| Approve/reject/remove | Never | Exact current revision/state, reason and audit |
| Report submission/history | Legitimate target; own safe outcome | Queue, scoped evidence, assignment and decision |
| Suspend/restore student | Never | Valid account status and eligibility, audit/revocation |
| Orders/payment | Own buyer/seller actions | Authorized monitoring and guarded review/reconcile |
| Messages | Actual participants | Minimal relevant evidence via reported case; no unrestricted chat browsing |
| Analytics/audit | Never | Authorized, redacted views |
| Admin provisioning/role changes | Never | Not in ordinary admin API/UI; separate restricted operations |

Create initial admin via File 9 approved operational bootstrap, no hardcoded password/default account. Admins cannot suspend other admins using student management routes. Before actual campus-wide deployment, enforce approved MFA/admin access-control arrangement (test access alone isn't production readiness). Recheck admin permissions on every request, including retries and report media. Do not return full Mongoose models to UI.

## 3. Listing moderation

### 3.1 Proposed review policy

| Area | Checks / reason examples |
| --- | --- |
| Completeness | Meaningful title, category, condition, description, valid positive INR price, required images |
| Accuracy | Reasonably consistent image/description/condition; no false price, misleading claims, counterfeit claims or deceptive promotion |
| Campus-appropriate items | Legitimate second-hand goods suitable for approved campus policy; no stolen, illegal/prohibited goods, dangerous or regulated items barred by approved rules |
| Academic integrity | No sale of credentials, restricted exam material or cheating/impersonation offers under institution policy |
| Privacy/safety | No nonconsensual personal data/images, harassment, abusive content, dangerous instructions, deceptive external links |
| Spam | Duplicate/spam listings, unauthorized commercial promotion, or moderation/claim bypass |

Image technical validation is separate (File 11). Valid bytes do not mean appropriate content. Do not assert legal violation based on guesses; ask authorized campus policy owner for ambiguous cases. Automated checks may assist prioritization, not permanently punish without reasoned human review.

### 3.2 Review process

```mermaid
flowchart TD
    A[Student submits exact current revision] --> B[Pending review queue]
    B --> C[Admin inspects content and seller eligibility]
    C --> D{Passes approved policy and validation?}
    D -->|Yes| E[Approve revision with guarded update]
    D -->|No| F[Reject with actionable reason]
    F --> G[Student revises and resubmits]
    G --> B
    E --> H[ACTIVE listing]
    H --> I[Material edit clears approval]
    I --> B
    H --> J[Admin removal for established issue]
    J --> K[Hide and retain history]
    K --> L{Linked active order?}
    L -->|Yes| M[Order review and reconciliation]
    L -->|No| N[Unavailable to new buyers]
```

1. Admin opens PENDING_REVIEW queue; prioritize oldest submitted, filter category/seller/status/search with deterministic pagination. Display exact contentRevision/version, current title/details/price/images through authorized media, seller eligibility and prior moderation feedback.
2. Approval requires current ACTIVE admin, eligible seller/category, complete valid content, PENDING_REVIEW status, exact expectedVersion and contentRevision, no current claim or soldOrderId. Set approvedRevision=current revision, reviewedAt/publishedAt, status ACTIVE. Transaction writes ListingReview, audit and seller outbox.
3. Rejection requires actionable bounded reason: what is wrong and how to correct if permitted. Set REJECTED and record decision for current revision; seller can edit/resubmit. Admin cannot rewrite another student's listing to approve it.
4. Material edits of ACTIVE/pending listing change content revision and need fresh review. If seller edited/withdrew, status changed, another moderator acted or seller became ineligible, stale decision fails with VERSION_CONFLICT/INVALID_STATE; reload, never last-write-wins.
5. Removal hides listing (REMOVED), records reason/audit, preserves transaction/order snapshots, evidence and sold history. If reserved, keep exact active claim until File 10 reconciliation/review, prohibit new purchase or uncontrolled release. If already sold, preserve soldOrderId and completed Order. No ordinary physical deletion, automatic republishing or silent override of active claim. Cleanup only per authenticated asset/history rules.

### 3.3 Listing APIs (File 8, /api/v1 prefix)

| Route | Guard / outcome |
| --- | --- |
| GET /admin/listings; GET /admin/listings/:listingId | Filtered queue/detail with current moderation/claim context |
| GET /admin/listings/:listingId/reviews | Paginated revision-specific decision history |
| POST /admin/listings/:listingId/approve | K, R, contentRevision; eligible exact pending revision -> ACTIVE |
| POST /admin/listings/:listingId/reject | K, R, contentRevision, reason; pending -> REJECTED |
| POST /admin/listings/:listingId/remove | K, R, reason; eligible -> REMOVED; preserve claim/sale |

K = Idempotency-Key; R = expectedVersion. Suggested policy codes INCOMPLETE / MISLEADING_CONTENT / PROHIBITED_ITEM / SPAM / PRIVACY_OR_SAFETY / ACADEMIC_INTEGRITY / OTHER plus safe reason. If structured code is used, add optional reasonCode to ListingReview and validate; retain original reason/history. Seller notification excludes reporter identity and private evidence.

## 4. Student account management

Admin directory uses File 8 GET /admin/users (q, role, status, cursor, limit) and detail. Show permitted name/email/status/verification dates, reason when relevant and safe related listing/order counts. Never expose hash, token/session digest, private chat or bulk contact export.

### Suspension

- Inspect documented policy issue, eligibility concern or serious account security risk. Require reasonCode and bounded reason, show impact on current orders. Do not punish automatically based on report count. Use approved campus policy.
- POST /admin/users/:userId/suspend with K, reasonCode/reason. Confirm active admin and target student, legal status transition, conditional check against current status/eligibilityVersion; duplicate identical operation safely replays. No privilege change.
- Transaction sets SUSPENDED, status reason/time, increments authVersion and eligibilityVersion, revokes applicable sessions, records audit/outbox. Immediately deny future protected access/new actions and disconnect affected sockets according to File 9/11.
- Marketplace visibility checks current seller eligibility: hide ineligible listings immediately, without editing sold state. Worker identifies affected active claims/confirmed orders; invoke File 10 close/reconciliation/review. Safe uncommitted cancellation may proceed under guards; contested/uncertain/committed payment retains necessary claim. Do not delete orders, blindly release, or mark items sold.
- Notify affected student via approved secure status channel (if protected inbox inaccessible, approved security email), safe reason/support/appeal details. Notify related parties of order availability/review changes without disclosing confidential suspension rationale.

### Restoration and appeals

POST /admin/users/:userId/restore with K, reason. Review prior issue and approved resolution; restore ACTIVE only for currently eligible verified student. Unverified/ineligible suspended account cannot be assigned ACTIVE or have emailVerifiedAt forged; require proper recovery/verification. Guard concurrent status/security changes, increment relevant versions, audit and require fresh login. Old sessions do not return. Never automatically restore removed/withdrawn/rejected/sold listings, old reservations or unresolved orders. Previously approved unclaimed listing may appear only if current visibility rules allow.

Formal appeal channels, timed suspension and data/account deletion policy depend on approved college rules. MVP documents reviewer rationale and legitimate reconsideration/restoration; do not invent a campus grievance office or separate role. Deactivation/history retention is restricted lifecycle policy, not destructive delete-all admin button. Initial admins remain separately provisioned.

## 5. Reports and evidence

### 5.1 Student report validation

File 8 POST /reports: K, targetType, targetId, reasonCode, optional bounded description (OTHER requires details). Actor must legitimately access target: visible/owned listing, eligible seller/participant context for USER, participant's MESSAGE, or own ORDER. Reject arbitrary guessed private IDs. Capture only necessary restricted record references or minimal evidence snapshot to preserve relevant facts across later edits/removal. No arbitrary evidence URLs, raw credentials, whole conversation or financial details.

| Reason code | Valid target examples |
| --- | --- |
| MISLEADING_LISTING / PROHIBITED_ITEM | LISTING |
| SPAM | LISTING / MESSAGE / USER in legitimate context |
| HARASSMENT | MESSAGE / USER / LISTING content |
| FRAUD_SUSPECTED | Appropriate authorized listing/user/message/order |
| ORDER_DISPUTE | Authorized ORDER |
| OTHER | Authorized target with description |

Rate-limit report spam; retry key+digest prevents duplicate case for same submission. Distinct reports remain distinct; no complaint count-based punishment, no reporter identity revealed to accused. Confirmation means submitted case, not finding of fault. Report reason/type and evidence are server validated.

### 5.2 Admin case lifecycle

```mermaid
stateDiagram-v2
    [*] --> OPEN: Student report
    OPEN --> IN_REVIEW: Admin claims
    IN_REVIEW --> IN_REVIEW: Inspect or audited reassignment
    IN_REVIEW --> RESOLVED: Reasoned decision
    IN_REVIEW --> DISMISSED: Documented dismissal
    RESOLVED --> [*]
    DISMISSED --> [*]
```

1. Queue filters status/type/assignedAdminId; oldest unresolved with contextual priority for serious safety or order/payment risk. For serious issue beyond app moderation, refer to approved campus safety/support procedure; do not promise emergency response or invent contact.
2. Claim OPEN with expectedVersion; atomically assign current reviewer, status IN_REVIEW and audit. Only assigned current reviewer decides in normal workflow. Explicit reassignment when prior reviewer cannot continue: another ACTIVE admin calls claim with takeoverReason and expectedVersion (contract refinement), audit old/new assignee and reason. Repeated same assignee claim no-op. Competing stale decision fails.
3. Inspect minimal relevant context: current and reported listing revision/images, involved permitted user status, specific reported message/evidence, actual order events and trusted payment facts. Restricted evidence-view audit when sensitive. Do not expose unrelated chats, full student profile or reporter details in ordinary user output.
4. Determine dismissal (not established, insufficient evidence, duplicate with linked reviewed case) or appropriate action/resolution. Suggested resolution codes NO_VIOLATION, DUPLICATE_CASE, GUIDANCE, LISTING_REMOVED, USER_SUSPENDED, MESSAGE_REMOVED, ORDER_REVIEW_RESOLVED, OTHER. Require documented reason/notes. Dismissal is not proof of malicious reporting.
5. Use real dedicated listing/user/order action endpoints (not report JSON generic mutation) and validate actual linkedActionRefs/audit/event records belong to target. If action fails, report remains reviewable. Durable linkage lets reviewer retry resolution after a successful separate domain action without repeating it. Resolve/dismiss + case audit + notices atomic; cannot mark fabricated action as complete.
6. Notify reporter safe outcome and affected user only relevant policy feedback, protect sensitive reason/evidence/reporter identity. Preserve terminal decisions. New concerns create new linked report; no overwrite of prior decision. Review related reports individually with safe action reuse; independent evidence retained.

### 5.3 Message removal

POST /admin/reports/:reportId/remove-message applies only to assigned authorized reviewer and MESSAGE target, version, reason and K. Derive target from report, never arbitrary message ID. Transaction sets Message REMOVED, retains authorized restricted evidence, updates report version and audit/outbox. Ordinary chat/history renders redacted placeholder, keeps sequence and correct unread counts (File 11). Invalidate conversation/client history; no removed body in message preview or notification. Removal alone does not suspend user; separately reason and audit any user action. No unrestricted conversation browsing.

### 5.4 Report endpoint rules

| Route | Guard / result |
| --- | --- |
| GET /admin/reports; GET /admin/reports/:reportId | Scoped queue/detail/relevant evidence; File 11 privileged media |
| POST /admin/reports/:reportId/claim | K,R; optional takeoverReason, assignment audit |
| POST /admin/reports/:reportId/remove-message | K,R; assigned reviewer; matched message, reason |
| POST /admin/reports/:reportId/resolve | K,R; valid resolutionCode/notes and linked actual action refs |
| POST /admin/reports/:reportId/dismiss | K,R; reason |

Student submissions do not automatically change listing/user/order availability. Order-specific request-review follows Files 6–8/10 state rules; a legitimate disputed order is held for controlled review, not automatically cancelled. Reporter sees own safe case status only.

## 6. Orders and test-payment exception management

### 6.1 Queue and facts

Use GET /admin/orders with status, paymentMethod, paymentStatus, pagination and GET /admin/orders/:id and /events. REVIEW_REQUIRED / TEST_REVIEW_REQUIRED backlogs with reason, immutable item and amount snapshot, actual parties/current eligibility, exact claim and listing pointer, reservation expiry/close intent, trusted test attempts/provider mappings, offline acknowledgment/handoff events and case history. Safe redacted identifiers/context only; no raw webhook, secrets, signatures or card/bank data.

Triggers: listing removal/account suspension affecting order, no-show/disputed handoff, post-confirm cancellation, unresolved checkout creation/expiry, late capture, mismatched amount/currency/ID, additional captured attempt, refund observation or delayed/unmatched webhook. Claim remains while unresolved where required; no arbitrary force-release or fake payment. Show legitimate state/actions from service permissions.

```mermaid
flowchart TD
    A[Order exception] --> B[Persist review and retain facts]
    B --> C[Inspect exact claim and linked history]
    C --> D{Online test method?}
    D -->|Yes| E[Fetch and reconcile trusted provider facts]
    D -->|No| F[Review separate offline and handoff acknowledgments]
    E --> G{Valid facts and claim support resolution?}
    F --> G
    G -->|Yes| H[Guard eligible confirmation or completion]
    G -->|No or uncertain| I[Continue hold or document safe non-fulfillment]
    H --> J[Transaction audit and notification]
    I --> J
```

### 6.2 Guarded review actions

| File 8 action | Preconditions / outcome |
| --- | --- |
| POST /admin/orders/:id/reconcile | ONLINE_TEST, reason, K. 202 durable trusted provider fetch + File 10 processor. Not a manual status update. |
| RETURN_TO_CONFIRMED | REVIEW_REQUIRED, same retained exclusive claim, current eligible item/parties, matching trusted captured test payment (or valid offline arrangement). Document buyer agreement for post-expiry review. Atomically accept captured attempt if eligible, not already accepted; no re-claim after release. |
| CANCEL_ORDER | Reviewed safe release/non-fulfillment, resolve uncertain in-flight state before freeing claim; only release own exact claim. Preserve prior expiry/capture/history and require current visibility before ACTIVE. No actual refund/payout promised. |
| COMPLETE_ORDER | Reviewed exception with same exclusive claim, appropriate verified test/offline acknowledged payment and both recorded handoff confirmations. Call normal completion service, never fabricate acknowledgment; one completed sale only. |

Resolution uses POST /admin/orders/:id/resolve-review, expectedVersion, decision, reason and K. Re-read real current state/claims and evidence; enforce File 7 uniqueness and File 10 acceptance, closure and lease guards, audit/outbox atomically. If facts unresolved or inconsistent, continue review with clear next step. No mark-paid, forced sold, automatic payout, arbitrary status setter or reassignment.

Late captured test payment after release: retain verified observed attempt without acceptedForOrder, do not take another buyer's claim. Resolve without fulfillment; preserve facts, no refund promise. Completed order later receiving refund/conflict evidence retains COMPLETED and soldOrderId, update payment-review status and investigate linked report/trusted reconciliation. Record documented disposition in events/report without rewriting physical history. An actual accepted test capture never signifies real money.

### 6.3 Inbox exception API refinement

Unmatched verified webhook may not have an Order via which to review. Add these narrowly scoped ACTIVE admin endpoints (File 8 envelopes):

| Route | Input / output |
| --- | --- |
| GET /admin/payment-events | state?, eventType?, cursor?, limit?; paginated test inbox summaries |
| GET /admin/payment-events/:eventId | Event type/key, safe restricted references, state/received/processed, attempts and diagnostic code; never raw body/secret |
| POST /admin/payment-events/:eventId/reconcile | K, reason; 202 durable retry of verified unresolved/retryable event |

Use original verified normalized evidence and authenticated test provider lookup. No raw webhook injection, forced ID/price/mode override, arbitrary order linking or creation from untrusted event. Preserve unmapped evidence and alert authorized operators if unresolved. Surface operational dead letters, uncertain provider creation and review holds for authorized investigation, not an anonymous debug screen.

## 7. Dashboard analytics and metric definitions

Use File 8 GET /admin/dashboard with current snapshot and period metrics. Filter UTC ISO from (inclusive)/to (exclusive), validated IANA timezone (default Asia/Kolkata) for daily bucket labels. Proposed default last 30 local calendar days including partial current day, max 366-day range. Snapshot reflects now rather than selected interval. Compute actual persisted aggregate results, zero buckets for known enums and dates; display units and date/time range. Use indexed queries, bounded drilldown, redacted responses.

| Metric | Definition |
| --- | --- |
| Active verified student count | Snapshot role=student, status ACTIVE, emailVerifiedAt present and current eligibility |
| Listings/orders/reports by status | Snapshot counts of all relevant stored records grouped by exact enum incl drafts/history where applicable |
| New verified students | First verified student emailVerifiedAt in period, regardless of later status |
| New listings | Listing createdAt in period, includes drafts; label "Listings created" not published |
| New orders | Internal Order createdAt in period; one per reservation, both methods |
| Completed orders | Unique completion event/completedAt in period, not payment success |
| Expired reservations | Unique final safe EXPIRED event in period, not clock expired with pending review |
| New reports | Report createdAt in period |
| Accepted simulated test payment count/amount | Distinct internal order's first accepted test-payment event in period; sum matching immutable amountMinor INR, once per order |
| Failed test attempts | Distinct provider attempt first trusted failed observation in period; retain observed failure even if later authorized |
| Test review count | Deduped entries into payment review in interval, label "review events"; separate current review backlog |
| Offline acknowledged count | Orders first attaining both required direct-payment statements in period; not verified transfer |

File 8 daily fields date, newListings, newOrders, completedOrders, newReports, testAcceptedCount, testAcceptedAmountMinor, offlineAcknowledgedCount use same definitions. Snapshot/status and period drilldowns use consistent filters/time. INR formatting from integer paise. Accepted test metrics are historical simulated acceptance volume, retain historical evidence after review; not current balance, revenue, seller settlement, profit or real money. Offline acknowledgments are unverified direct-payment records; never combine amounts into revenue. Display explicit loading/error/retry rather than fabricate zero when query fails. No private raw chat/evidence in analytics or student-contact export. Sensitive exports require separate approval/controls.

## 8. Audit and notifications

AuditLog append-only through normal application operations. Record actorType/actorId, targetType/id, action, reasonCode and bounded sanitized reason, before/after status or revision, correlationId, timestamp and appropriate related case/action refs (extend optional restricted fields as necessary in File 7, not separate mutable truth). Never store password, raw token, signature, webhook secret, unrestricted provider data, private message body or unrelated contact data. Store evidence separately in restricted report context.

- Audit listing reviews/removals, report claim/reassignment/decision, sensitive evidence access, message moderation, account status, admin test reconciliation/review and privileged security/provisioning actions. Write each actual mutation + audit + outbox atomically; if durable audit unavailable, fail mutation. Denied attempts log safe security events, not successful decision records.
- GET /admin/audit-logs via File 8 role-protected safe filters/pagination. No edit/delete audit endpoints. Restrict DB/backup operator access; not a claim of tamper-proof storage against all infrastructure administrators. Retention and authorized anonymization under approved policy.
- Committed transitions generate durable targeted notifications, per-recipient stable dedupe. Seller moderation feedback actionable; reporter outcome safe; affected parties order/payment current facts. Do not reveal reporter identity, private reason or test success as actual money. Revoked account notices via approved security channel. Delivery failure retries/outbox dead letter, does not silently reverse committed business state.
- Use File 9 auth/security, File 11 protected evidence media, File 10 trusted test payment. Version/role/state checks at time of command/retry; no unguarded updates, hidden bulk actions, direct role fields or unverified user IDs. Apply safe File 8 HTTP errors and conflict reload UX.

## 9. Admin acceptance tests

Use real UI/API/models with active admin, two eligible students, unrelated and restricted/unverified student, and revoked admin. All actions use persisted data and actual tests; provider test environment only.

| ID | Required passing scenario |
| --- | --- |
| ADM-01 | Student/unauthenticated/revoked admin routes denied, no role escalation or privileged data leak |
| ADM-02 | Review valid exact pending revision; reject, revise/resubmit; visibility, reason, history and notification correct |
| ADM-03 | Concurrent reviewers/seller edit or withdraw causes guarded stale conflict, no approval of wrong revision |
| ADM-04 | Remove active/reserved/sold listing; hide, preserve claim/snapshot/completion, safe order review |
| ADM-05 | Suspend student with active sessions/listings/orders; revoke/disconnect, no new purchases, related transactions reconciled |
| ADM-06 | Restore eligible student only; no fake verification, old session, withdrawn/sold listing or privileged peer change |
| ADM-07 | Valid report and unauthorized guessed target; idempotent retry, confidential evidence, no auto punishment |
| ADM-08 | Claim/reassign/resolution races; current reviewer/version, real linked action, reason and safe notices |
| ADM-09 | Remove specific reported message; redacted history, same sequence, correct unread, restricted evidence only |
| ADM-10 | Test-payment mismatch, duplicate/delayed capture, uncertain expiry; trusted reconciliation, no fake mark-paid/live refund/payout or stolen claim |
| ADM-11 | Valid reviewed retained-claim completion or documented safe non-fulfillment; required payment/handoff facts preserved |
| ADM-12 | Unmatched verified webhook review and durable retry; no arbitrary order mapping or fake new order |
| ADM-13 | Fixture-backed analytics with timezone/date/empty buckets and varying statuses; exact counts, simulated totals clearly separated |
| ADM-14 | Duplicate admin submit, transaction failure, delivery retry; one valid decision, atomic audit, deduped notifications |
| ADM-15 | Unauthorized report evidence/media/audit access denied; no private body/secrets in normal projections, no edit/delete logs |

**Completion condition:** real secure dashboard, listing/user/report management, reviewed order/test-payment exceptions, actual analytics, immutable business history, audit and end-to-end tests. No mocked status toggle, hardcoded metrics or fabricated test success. Confirm campus moderation/eligibility policy and admin security gate before real campus-wide deployment.

## 10. Cross-file handoff

- File 5: admin navigation, detail/queue layout, accessible controls and confirmation/conflict/error states.
- Files 6–8: reconcile state/permission invariants, report reassignment and unmatched webhook endpoints.
- File 9: protected provisioning, revocation, least-privilege access and deployment security gate.
- Files 10–11: test-only provider reconciliation, protected media, notifications and durable event recovery.
- Files 13–15: exercise ADM tests, deployment/monitoring and milestone gates; do not claim production readiness with incomplete policy/provider/security prerequisites.
